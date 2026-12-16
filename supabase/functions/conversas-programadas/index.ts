// MeMude Conversas — envio das mensagens programadas ("Programar envio" no chat).
// Fila no banco (mensagens_programadas). Quem chama:
//   * pg_cron, com o segredo interno, só quando há mensagem vencida → envia até 10, uma por vez, com ritmo humano;
//   * o navegador de quem programou, no "Enviar agora" / "Tentar de novo": POST { id } com o JWT da pessoa. A permissão
//     é conferida no banco (mensagem_programada_enviar_agora, com o JWT) e só aquela mensagem é enviada.
// Cada mensagem sai como uma mensagem normal de quem programou: mesma assinatura, mesmo registro (conv_mensagem_saida /
// conv_mensagem_resultado) e mesmos limites por número e por pessoa. O telefone do cliente só é lido aqui, no servidor.
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import { autorizar, clienteServico, ErroHttp, json, lerJson, preflight, responderErro } from '../_shared/fase1-http.ts';
import { evo, evolution } from '../_shared/conversas.ts';

interface Item { id: string; mensagem_id: string; instancia: string; telefone: string; texto: string }

const uuidOk = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v);
/** Ritmo humano: "digitando…" proporcional ao tamanho, sem atrasar demais (igual a conversas-enviar). */
const atraso = (texto: string) => Math.min(3500, Math.max(900, 500 + texto.length * 25));

/** Grava o resultado de um envio que já saiu; tenta de novo uma vez se o banco falhar. */
async function registrarEnvio(gravar: () => PromiseLike<{ error: unknown }>): Promise<boolean> {
  for (let i = 0; i < 2; i += 1) {
    const { error } = await gravar();
    if (!error) return true;
    await new Promise((r) => setTimeout(r, 800));
  }
  return false;
}

async function enviarItens(db: SupabaseClient, itens: Item[]) {
  let enviadas = 0;
  const falhas: string[] = [];
  if (!itens.length) return { enviadas, falhas };
  const e = await evolution(db);
  for (const it of itens) {
    let waId: string | undefined;
    try {
      const r = await evo<{ key?: { id?: string } }>(e, `/message/sendText/${it.instancia}`, {
        body: { number: it.telefone.replace(/\D/g, ''), text: it.texto, delay: atraso(it.texto), linkPreview: true },
      });
      waId = r?.key?.id;
      if (!waId) throw new Error('O WhatsApp não confirmou o envio');
    } catch (err) {
      // Tempo esgotado: o banco espera a confirmação do WhatsApp em vez de reenviar (evita mensagem repetida)
      const msg = (err as Error).message || 'Falha no envio';
      falhas.push(msg);
      await db.rpc('mp_resultado', { p_id: it.id, p_wa_id: null, p_erro: msg.slice(0, 300) });
      continue;
    }
    // Saiu: registra como enviada (nunca como erro); se o banco falhar, a recuperação acha o wa_id
    if (!(await registrarEnvio(() => db.rpc('mp_resultado', { p_id: it.id, p_wa_id: waId, p_erro: null })))) {
      console.error('envio sem registro', it.id, waId);
    }
    enviadas += 1;
  }
  return { enviadas, falhas };
}

/** "Enviar agora" / "Tentar de novo" pelo navegador: confere quem é e a permissão (no banco) antes de enviar. */
async function pedidoDoUsuario(req: Request, db: SupabaseClient): Promise<string> {
  if (req.method !== 'POST') throw new ErroHttp(405, 'Método não permitido');
  const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '').trim();
  if (!token) throw new ErroHttp(401, 'Faça login');
  const { data: { user }, error } = await db.auth.getUser(token);
  if (error || !user) throw new ErroHttp(401, 'Sessão expirada. Entre de novo.');
  const b = await lerJson<{ id?: string }>(req, 2048);
  if (!uuidOk(b.id)) throw new ErroHttp(400, 'Mensagem inválida');
  const cliente = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { error: e2 } = await cliente.rpc('mensagem_programada_enviar_agora', { p_id: b.id });
  if (e2) throw e2;
  return b.id;
}

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  try {
    // Cron (segredo interno) ou pessoa logada ("Enviar agora")
    const interno = await autorizar(req, 'interno').catch((err) => {
      if (err instanceof ErroHttp && err.status === 401) return null;
      throw err;
    });
    if (interno) {
      const { data, error } = await interno.servico.rpc('mp_reivindicar', { p_limite: 10, p_id: null });
      if (error) throw error;
      const r = await enviarItens(interno.servico, (data ?? []) as Item[]);
      return json(req, { ok: true, enviadas: r.enviadas, falhas: r.falhas.length });
    }

    const db = clienteServico();
    const id = await pedidoDoUsuario(req, db);
    const { data, error } = await db.rpc('mp_reivindicar', { p_limite: 1, p_id: id });
    if (error) throw error;
    const itens = ((data ?? []) as Item[]).filter((x) => x.id === id);
    const r = await enviarItens(db, itens);
    if (r.enviadas) return json(req, { ok: true, status: 'enviada' });
    // Não saiu agora: diz o motivo (número desconectado, limite por minuto, falha no WhatsApp, acesso perdido)
    const { data: atual } = await db.from('mensagens_programadas').select('status, erro, motivo').eq('id', id).maybeSingle();
    return json(req, {
      ok: false,
      status: atual?.status ?? 'erro',
      erro: atual?.status === 'cancelada' ? atual?.motivo : (atual?.erro ?? r.falhas[0] ?? 'A mensagem não saiu agora. Ela continua programada.'),
    });
  } catch (err) {
    return responderErro(req, err);
  }
});
