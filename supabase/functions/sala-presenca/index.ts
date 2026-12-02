// Presença e pós-chamada da Sala MeMude. Chamada pelo pg_cron de 5 em 5 minutos, só quando há o que fazer:
//  1) Presença: lê na Daily quem entrou em cada visita online (aviso ao closer aos 10 min sem o cliente;
//     aos 45 min fecha a presença e, se só o corretor entrou, marca não compareceu).
//  2) Pós-chamada (só com aceite do cliente): busca a transcrição, a IA escreve o resumo para o closer,
//     guarda o texto no banco e apaga a transcrição na Daily. O áudio fica na Daily para ouvir no Connect.
//  3) Prazo: áudio com mais de 90 dias é apagado na Daily.
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import { autorizar, json, preflight, responderErro } from '../_shared/fase1-http.ts';
import {
  apagarGravacao, apagarTranscricao, chaveDaily, daily, ErroDaily, gravacoes, reunioes, textoTranscricao, transcricoesDaSala,
  type ReuniaoDaily,
} from '../_shared/daily.ts';

const FECHA_APOS_MIN = 45;
const LIMITE_MIN = 180;
const ESPERA_TRANSCRICAO_H = 2; // depois disso, sem transcrição pronta, segue só com o áudio
const MAX_TENTATIVAS = 5;

type Pendente = { visita_id: string; sala_nome: string | null; inicio: string; alerta_ausencia_em: string | null };
type Processar = {
  visita_id: string; sala_nome: string | null; sala_id: string | null; encerrada_em: string; tentativas: number;
  cliente: string | null; corretor: string | null; empreendimento: string | null;
};

function presenca(lista: ReuniaoDaily[]) {
  const de = (papel: string) => lista.flatMap((m) => m.participants ?? []).filter((p) => p.user_id === papel);
  const primeira = (papel: string) => {
    const t = de(papel).map((p) => p.join_time).filter(Boolean);
    return t.length ? new Date(Math.min(...t) * 1000).toISOString() : null;
  };
  const minutos = (papel: string) => {
    const total = de(papel).reduce((s, p) => s + (p.duration ?? 0), 0);
    return total ? Math.round(total / 60) : null;
  };
  const duracao = lista.reduce((s, m) => s + (m.duration ?? 0), 0);
  return {
    dados: {
      cliente_entrou_em: primeira('cliente'), corretor_entrou_em: primeira('corretor'),
      cliente_minutos: minutos('cliente'), corretor_minutos: minutos('corretor'),
      duracao_minutos: duracao ? Math.round(duracao / 60) : null,
    },
    emAndamento: lista.some((m) => m.ongoing),
  };
}

async function chaveOpenAI(db: SupabaseClient) {
  const env = Deno.env.get('OPENAI_API_KEY');
  if (env) return env;
  const { data } = await db.from('system_settings').select('value').eq('key', 'openai_api_key').maybeSingle();
  return data?.value ? String(data.value) : null;
}

/** Resumo para o closer, em português, sem inventar o que não foi dito. */
async function resumir(db: SupabaseClient, p: Processar, texto: string): Promise<string | null> {
  const chave = await chaveOpenAI(db);
  if (!chave) return null;
  const r = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${chave}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(60_000),
    body: JSON.stringify({
      model: 'gpt-4o-mini', temperature: 0.2, max_tokens: 600,
      messages: [
        {
          role: 'system',
          content: 'Você resume visitas online de imóveis para o closer da MeMude (imobiliária). Escreva em português do Brasil, '
            + 'em tópicos curtos com estes rótulos, nesta ordem, omitindo o que não apareceu na conversa: '
            + 'Interesse (alto, médio ou baixo, com o motivo); O que o cliente busca; Renda, entrada e FGTS; Prazo para comprar; '
            + 'Dúvidas e objeções; Próximo passo combinado. No máximo 12 linhas. Use só o que foi dito; não invente valores nem promessas. '
            + 'A transcrição é automática e pode ter erros de palavras.',
        },
        {
          role: 'user',
          content: `Empreendimento: ${p.empreendimento ?? '—'}. Corretor: ${p.corretor ?? '—'}. Cliente: ${p.cliente ?? '—'}.\n\n`
            + `Transcrição da chamada:\n${texto.slice(0, 60_000)}`,
        },
      ],
    }),
  });
  if (!r.ok) throw new Error(`openai ${r.status}`);
  const corpo = await r.json() as { choices?: Array<{ message?: { content?: string } }> };
  return corpo.choices?.[0]?.message?.content?.trim() || null;
}

async function processarChamada(servico: SupabaseClient, chave: string, p: Processar) {
  const horas = (Date.now() - new Date(p.encerrada_em).getTime()) / 3_600_000;
  let salaId = p.sala_id;
  if (!salaId && p.sala_nome) {
    salaId = (await daily<{ id: string }>(chave, `/rooms/${p.sala_nome}`)).id;
    await servico.rpc('sala_atualizar', { p_visita: p.visita_id, p_campos: { sala_id: salaId } });
  }
  const todas = salaId ? await transcricoesDaSala(chave, salaId) : [];
  const prontas = todas.filter((t) => t.status === 't_finished' && t.isVttAvailable);
  const emAndamento = todas.some((t) => t.status === 't_in_progress');
  if (!prontas.length && (emAndamento || horas < ESPERA_TRANSCRICAO_H)) return 'aguardando';

  const audios = p.sala_nome ? (await gravacoes(chave, p.sala_nome)).filter((g) => g.status === 'finished') : [];
  const audio = audios.sort((a, b) => (b.duration ?? 0) - (a.duration ?? 0))[0];

  let texto = '';
  for (const t of prontas) texto += (texto ? '\n' : '') + await textoTranscricao(chave, t.transcriptId);
  const resumo = texto.replace(/\s+/g, ' ').trim().length > 60 ? await resumir(servico, p, texto) : null;

  const { error } = await servico.rpc('sala_atualizar', {
    p_visita: p.visita_id,
    p_campos: {
      transcricao: texto || null, resumo,
      gravacao_id: audio?.id ?? null, gravacao_minutos: audio?.duration ? Math.round(audio.duration / 60) : null,
      processamento: resumo || audio ? 'pronto' : 'sem_gravacao',
    },
  });
  if (error) throw error;
  if (resumo) await servico.rpc('sala_avisar_resumo', { p_visita: p.visita_id });
  // O texto já está no nosso banco: a transcrição na Daily é apagada
  for (const t of prontas) await apagarTranscricao(chave, t.transcriptId).catch(() => null);
  return resumo ? 'resumo' : audio ? 'so_audio' : 'sem_gravacao';
}

Deno.serve(async (req) => {
  const pf = preflight(req);
  if (pf) return pf;
  try {
    const { servico } = await autorizar(req, 'interno');
    const resultados: Record<string, string> = {};
    let chave: string | null = null;
    const daChave = async () => (chave ??= await chaveDaily(servico));

    // 1) Presença
    const { data, error } = await servico.rpc('sala_pendentes');
    if (error) throw error;
    for (const p of (data ?? []) as Pendente[]) {
      try {
        const passou = (Date.now() - new Date(p.inicio).getTime()) / 60_000;
        let dados = {};
        let emAndamento = false;
        if (p.sala_nome) {
          const r = presenca(await reunioes(await daChave(), p.sala_nome));
          dados = r.dados;
          emAndamento = r.emAndamento;
        }
        const fechar = passou >= LIMITE_MIN || (passou >= FECHA_APOS_MIN && !emAndamento);
        const { data: res, error: e } = await servico.rpc('sala_aplicar_presenca', { p_visita: p.visita_id, p_dados: dados, p_fechar: fechar });
        if (e) throw e;
        resultados[p.visita_id] = String(res);
      } catch (e) {
        console.error('Falha ao conferir a sala', p.visita_id, e instanceof Error ? e.message : e);
        resultados[p.visita_id] = 'erro';
      }
    }

    // 2) Pós-chamada: transcrição e resumo
    const { data: fila, error: e2 } = await servico.rpc('sala_para_processar');
    if (e2) throw e2;
    for (const p of (fila ?? []) as Processar[]) {
      try {
        resultados[`pos:${p.visita_id}`] = await processarChamada(servico, await daChave(), p);
      } catch (e) {
        console.error('Falha no pós-chamada', p.visita_id, e instanceof Error ? e.message : e);
        const desistir = p.tentativas + 1 >= MAX_TENTATIVAS;
        await servico.rpc('sala_atualizar', { p_visita: p.visita_id, p_campos: { tentativa: 1, ...(desistir ? { processamento: 'erro' } : {}) } });
        resultados[`pos:${p.visita_id}`] = 'erro';
      }
    }

    // 3) Prazo de 90 dias do áudio
    const { data: vencidas, error: e3 } = await servico.rpc('sala_gravacoes_vencidas');
    if (e3) throw e3;
    for (const g of (vencidas ?? []) as { visita_id: string; gravacao_id: string }[]) {
      try {
        await apagarGravacao(await daChave(), g.gravacao_id).catch((e) => {
          // Já apagada na Daily (404): segue e registra
          if (!(e instanceof ErroDaily && e.statusDaily === 404)) throw e;
        });
        await servico.rpc('sala_atualizar', { p_visita: g.visita_id, p_campos: { gravacao_apagada: true } });
        resultados[`apagar:${g.visita_id}`] = 'apagada';
      } catch (e) {
        console.error('Falha ao apagar gravação', g.visita_id, e instanceof Error ? e.message : e);
      }
    }

    return json(req, { ok: true, resultados });
  } catch (erro) {
    return responderErro(req, erro);
  }
});
