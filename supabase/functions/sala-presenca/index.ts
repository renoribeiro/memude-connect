// Presença da Sala MeMude: lê na Daily quem entrou em cada visita online e aplica as regras no banco
// (aviso ao closer aos 10 min sem o cliente; aos 45 min fecha a presença e, se só o corretor entrou, marca não compareceu).
// Chamada pelo pg_cron de 5 em 5 minutos, só quando existe visita online em andamento.
import { autorizar, json, preflight, responderErro } from '../_shared/fase1-http.ts';
import { chaveDaily, reunioes, type ReuniaoDaily } from '../_shared/daily.ts';

const FECHA_APOS_MIN = 45;
const LIMITE_MIN = 180;

type Pendente = { visita_id: string; sala_nome: string | null; inicio: string; alerta_ausencia_em: string | null };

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

Deno.serve(async (req) => {
  const pf = preflight(req);
  if (pf) return pf;
  try {
    const { servico } = await autorizar(req, 'interno');
    const { data, error } = await servico.rpc('sala_pendentes');
    if (error) throw error;
    const pendentes = (data ?? []) as Pendente[];
    if (!pendentes.length) return json(req, { ok: true, conferidas: 0 });

    const chave = await chaveDaily(servico);
    const resultados: Record<string, string> = {};
    for (const p of pendentes) {
      try {
        const passou = (Date.now() - new Date(p.inicio).getTime()) / 60_000;
        let dados = {};
        let emAndamento = false;
        if (p.sala_nome) {
          const r = presenca(await reunioes(chave, p.sala_nome));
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
    return json(req, { ok: true, conferidas: pendentes.length, resultados });
  } catch (erro) {
    return responderErro(req, erro);
  }
});
