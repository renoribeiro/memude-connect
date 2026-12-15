// Relatórios automáticos (substitui os fluxos "Daily Report" e "Report Semanal" do n8n).
// Ações: enviar (cron/admin, idempotente por dia e canal) · previa · teste · diagnostico · enviar_dia (WhatsApp de um dia passado).
// O WhatsApp do diário é o "Resumo do dia" do próprio Connect (leads do dia + visitas agendadas no dia),
// enviado pelo chip do MeMude Conversas escolhido em conv_numero_id (ou, sem ele, pela instância antiga da Evolution).
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import { autorizar, ErroHttp, json, lerJson, preflight, responderErro } from '../_shared/fase1-http.ts';
import { evolution } from '../_shared/conversas.ts';
import { dadosDaPlanilha, dadosDoCore, diaISO, resumoDoDia } from './dados.ts';
import { boletimDiario, relatorioSemanal, resumoDiarioWhatsapp } from './modelos.ts';
import { AVISOS, textoMeta, textoParados, textoRemarcar, type Aviso, type Meta, type Parado, type Remarcar } from './avisos.ts';

type Acao = 'enviar' | 'previa' | 'teste' | 'diagnostico' | 'enviar_dia';
interface Corpo { relatorio?: string; acao?: Acao; canal?: 'email' | 'whatsapp'; dia?: string; aviso?: Aviso | 'chips' | 'visita_grupo' }
interface Config {
  id: 'diario' | 'semanal'; ativo: boolean; dias_semana: number[]; destinatarios: string[];
  enviar_email: boolean; enviar_whatsapp: boolean; whatsapp_destino: string | null; evolution_instance_id: string | null;
  conv_numero_id: string | null; meta_visitas_dia: number; fonte_dados: 'planilha' | 'core'; remetente: string;
}
type Relatorio = ReturnType<typeof boletimDiario> | ReturnType<typeof relatorioSemanal>;

const FUSO = 'America/Fortaleza';
const curto = (e: unknown) => String((e as Error)?.message ?? e).slice(0, 500);

function diaDaSemana(): number {
  const nome = new Intl.DateTimeFormat('en-US', { timeZone: FUSO, weekday: 'short' }).format(new Date());
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(nome);
}

async function montar(db: SupabaseClient, cfg: Config): Promise<Relatorio & { fonte: string }> {
  let dados;
  if (cfg.fonte_dados === 'core') {
    dados = await dadosDoCore(db, diaISO(cfg.id === 'semanal' ? -6 : -1), diaISO(cfg.id === 'semanal' ? 0 : 7));
  } else {
    const { data, error } = await db.from('visit_automation_config').select('spreadsheet_id').eq('id', true).single();
    if (error || !data?.spreadsheet_id) throw new ErroHttp(400, 'Planilha não configurada');
    dados = await dadosDaPlanilha(data.spreadsheet_id);
  }
  const r = cfg.id === 'diario' ? boletimDiario(dados.leads, dados.visitas, cfg.meta_visitas_dia) : relatorioSemanal(dados.leads, dados.visitas);
  // WhatsApp do diário: resumo objetivo do dia, sempre do Connect (o e-mail continua com o boletim completo)
  if (cfg.id === 'diario') r.whatsapp = resumoDiarioWhatsapp(await resumoDoDia(db, diaISO(0)));
  return { ...r, fonte: cfg.fonte_dados };
}

/** Chave do Resend: a do cofre (salva em Configurações › Integrações) vale mais que a variável de ambiente antiga. */
async function chaveResend(db: SupabaseClient): Promise<string | null> {
  const { data } = await db.rpc('get_resend_api_key');
  return (data as string | null) || Deno.env.get('RESEND_API_KEY') || null;
}

async function enviarEmail(db: SupabaseClient, cfg: Config, para: string[], assunto: string, html: string, chaveIdempotencia?: string) {
  const chave = await chaveResend(db);
  if (!chave) throw new Error('Chave do Resend não configurada');
  const headers: Record<string, string> = { Authorization: `Bearer ${chave}`, 'Content-Type': 'application/json' };
  if (chaveIdempotencia) headers['Idempotency-Key'] = chaveIdempotencia;
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers, signal: AbortSignal.timeout(20000),
    body: JSON.stringify({ from: cfg.remetente, to: para, subject: assunto, html }),
  });
  const corpo = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Resend ${r.status}: ${corpo?.message ?? 'falha no envio'}`);
  return corpo?.id as string | undefined;
}

async function instancia(db: SupabaseClient, id: string | null) {
  if (!id) throw new Error('Nenhuma instância da Evolution selecionada');
  const { data, error } = await db.from('evolution_instances').select('api_url, api_token, instance_name, is_active').eq('id', id).maybeSingle();
  if (error || !data) throw new Error('Instância da Evolution não encontrada');
  if (!data.is_active) throw new Error('Instância da Evolution desativada');
  return data as { api_url: string; api_token: string; instance_name: string };
}

interface Remetente { url: string; chave: string; instancia: string; rotulo: string }

const telLegivel = (t: unknown) => {
  const tel = String(t ?? '').replace(/\D/g, '').replace(/^55/, '');
  return tel.length >= 10 ? `${tel.slice(0, 2)} ${tel.slice(2, -4)}-${tel.slice(-4)}` : '';
};

/**
 * De onde sai o WhatsApp: o chip do MeMude Conversas configurado (conv_numero_id) ou a instância antiga da Evolution.
 * Se o chip configurado estiver fora do ar, usa outro chip conectado (se um cair, manda do outro).
 */
async function remetente(db: SupabaseClient, cfg: Config): Promise<Remetente> {
  if (cfg.conv_numero_id) {
    let { data: n } = await db.from('conv_numeros').select('nome, instancia, telefone, ativo, status')
      .eq('id', cfg.conv_numero_id).maybeSingle();
    if (!n || !n.ativo || n.status !== 'aberto') {
      const { data: outro } = await db.from('conv_numeros').select('nome, instancia, telefone, ativo, status')
        .eq('ativo', true).eq('status', 'aberto').order('criado_em').limit(1).maybeSingle();
      if (!outro) throw new Error(n ? `O chip ${n.nome} está desconectado e não há outro chip conectado` : 'Nenhum chip do WhatsApp conectado');
      n = outro;
    }
    const e = await evolution(db);
    const tel = String(n.telefone ?? '').replace(/\D/g, '').replace(/^55/, '');
    const legivel = tel.length >= 10 ? `${tel.slice(0, 2)} ${tel.slice(2, -4)}-${tel.slice(-4)}` : '';
    return { url: e.url, chave: e.chave, instancia: n.instancia, rotulo: legivel ? `${n.nome} · ${legivel}` : n.nome };
  }
  const ev = await instancia(db, cfg.evolution_instance_id);
  return { url: ev.api_url.replace(/\/$/, ''), chave: ev.api_token, instancia: ev.instance_name, rotulo: ev.instance_name };
}

/** Erro da Evolution legível (o corpo traz objetos, que viravam "[object Object]"). */
function erroEvolution(status: number, texto: string): string {
  try {
    const c = JSON.parse(texto) as { response?: { message?: unknown } };
    const m = c?.response?.message;
    const lista = (Array.isArray(m) ? m : [m]).map((x) => {
      if (x && typeof x === 'object' && 'exists' in (x as Record<string, unknown>) && !(x as { exists?: boolean }).exists) {
        return 'o destino não existe para este chip (ele precisa participar do grupo)';
      }
      return typeof x === 'string' ? x : JSON.stringify(x);
    });
    if (lista.length) return `WhatsApp ${status}: ${lista.join('; ')}`.slice(0, 300);
  } catch { /* corpo não é JSON */ }
  return `WhatsApp ${status}: ${texto.slice(0, 200)}`;
}

async function enviarWhatsapp(db: SupabaseClient, cfg: Config, texto: string) {
  if (!cfg.whatsapp_destino) throw new Error('Destino do WhatsApp não configurado');
  const ev = await remetente(db, cfg);
  const r = await fetch(`${ev.url}/message/sendText/${encodeURIComponent(ev.instancia)}`, {
    method: 'POST', signal: AbortSignal.timeout(20000),
    headers: { 'Content-Type': 'application/json', apikey: ev.chave },
    body: JSON.stringify({ number: cfg.whatsapp_destino, text: texto }),
  });
  if (!r.ok) throw new Error(erroEvolution(r.status, await r.text()));
}

/** Reserva o envio (índice único) antes de disparar: evita duplicidade se o cron e o botão rodarem juntos. */
async function reservar(db: SupabaseClient, cfg: Config, ref: string, canal: string, destinatarios: string[], assunto: string, userId: string | null) {
  const { data, error } = await db.from('relatorios_envios').insert({
    relatorio: cfg.id, referencia: ref, canal, status: 'enviado', teste: false, destinatarios, assunto, criado_por: userId,
  }).select('id').single();
  if (error?.code === '23505') return null;
  if (error) throw error;
  return data.id as number;
}

async function registrar(db: SupabaseClient, linha: Record<string, unknown>) {
  const { error } = await db.from('relatorios_envios').insert(linha);
  if (error) console.error('Falha ao registrar envio:', error.message);
}

async function enviar(db: SupabaseClient, cfg: Config, userId: string | null) {
  const rel = await montar(db, cfg);
  const resultado: Record<string, string> = {};
  const canais: Array<['email' | 'whatsapp', boolean]> = [['email', cfg.enviar_email], ['whatsapp', cfg.enviar_whatsapp && !!rel.whatsapp]];
  for (const [canal, ligado] of canais) {
    if (!ligado) continue;
    const destinos = canal === 'email' ? cfg.destinatarios : [cfg.whatsapp_destino ?? ''];
    if (canal === 'email' && !destinos.length) { resultado[canal] = 'sem destinatários'; continue; }
    const id = await reservar(db, cfg, rel.referencia, canal, destinos, rel.assunto, userId);
    if (id === null) { resultado[canal] = 'já enviado hoje'; continue; }
    try {
      if (canal === 'email') await enviarEmail(db, cfg, destinos, rel.assunto, rel.html, `relatorio-${cfg.id}-${rel.referencia}-${id}`);
      else await enviarWhatsapp(db, cfg, rel.whatsapp!);
      resultado[canal] = 'enviado';
    } catch (e) {
      await db.from('relatorios_envios').update({ status: 'erro', erro: curto(e) }).eq('id', id);
      resultado[canal] = `erro: ${curto(e)}`;
    }
  }
  return { referencia: rel.referencia, resumo: rel.resumo, canais: resultado };
}

// ===== Avisos do grupo (lead parado, visitas a remarcar, meta do mês) =====
async function montarAviso(db: SupabaseClient, aviso: Aviso): Promise<{ texto: string | null; itens: number; cards: string[] }> {
  if (aviso === 'parados') {
    const [{ data, error }, { data: f1 }] = await Promise.all([
      db.rpc('aviso_leads_parados'),
      db.from('fase1_config').select('dias_lead_parado').eq('id', true).maybeSingle(),
    ]);
    if (error) throw error;
    const itens = (data ?? []) as Parado[];
    return { texto: textoParados(itens, f1?.dias_lead_parado ?? 7), itens: itens.length, cards: itens.map((i) => i.crm_lead_id) };
  }
  if (aviso === 'remarcar') {
    const { data, error } = await db.rpc('aviso_remarcar');
    if (error) throw error;
    const itens = (data ?? []) as Remarcar[];
    return { texto: textoRemarcar(itens), itens: itens.length, cards: [] };
  }
  const { data, error } = await db.rpc('aviso_meta_visitas');
  if (error) throw error;
  return { texto: textoMeta(data as Meta), itens: 1, cards: [] };
}

/** Envia um aviso ao grupo do resumo diário. Uma vez por dia por aviso; lista vazia não manda nada. */
async function tratarAviso(db: SupabaseClient, aviso: Aviso, acao: Acao, interno: boolean) {
  if (!AVISOS.includes(aviso)) throw new ErroHttp(400, 'Aviso inválido');
  const m = await montarAviso(db, aviso);
  if (acao === 'previa') return { aviso, itens: m.itens, whatsapp: m.texto };
  if (acao !== 'enviar') throw new ErroHttp(400, 'Ação inválida para aviso');
  const { data: cfg, error } = await db.from('relatorios_automaticos').select('*').eq('id', 'diario').single();
  if (error || !cfg) throw new ErroHttp(404, 'Grupo do resumo diário não configurado');
  const config = cfg as Config;
  if (interno && (!config.ativo || !config.enviar_whatsapp)) return { aviso, ignorado: 'WhatsApp do resumo diário desligado' };
  const referencia = diaISO(0);
  if (!m.texto) {
    await db.from('avisos_grupo_envios').insert({ aviso, referencia, status: 'vazio', itens: 0 });
    return { aviso, enviado: false, motivo: 'nada a avisar hoje' };
  }
  const { data: reserva, error: eRes } = await db.from('avisos_grupo_envios')
    .insert({ aviso, referencia, status: 'enviado', itens: m.itens }).select('id').single();
  if (eRes?.code === '23505') return { aviso, enviado: false, motivo: 'já enviado hoje' };
  if (eRes) throw eRes;
  try {
    await enviarWhatsapp(db, config, m.texto);
  } catch (e) {
    await db.from('avisos_grupo_envios').update({ status: 'erro', erro: curto(e) }).eq('id', reserva.id);
    throw new ErroHttp(502, curto(e));
  }
  // Lead parado: marca o aviso (o próximo só sai depois de mais N dias sem nota nem mudança de etapa)
  if (aviso === 'parados' && m.cards.length) {
    const { error: eReg } = await db.rpc('aviso_leads_parados_registrar', { p_cards: m.cards });
    if (eReg) console.error('Falha ao registrar aviso de lead parado:', eReg.message);
  }
  return { aviso, enviado: true, itens: m.itens };
}

// ===== Visita agendada no grupo (MSG 4 — grupo; reagendamento: "VISITA REAGENDADA") =====
// O banco enfileira quando a visita fica agendada (gatilho em visitas) e chama esta ação na hora; se o chip estiver fora,
// a checagem dos chips (a cada 5 min) tenta de novo. Sai pelo chip do resumo diário ou, se ele cair, pelo outro.
async function enviarVisitasGrupo(db: SupabaseClient) {
  const { data: fila, error } = await db.rpc('visita_grupo_reivindicar', { p_limite: 10 });
  if (error) throw error;
  const itens = (fila ?? []) as { id: number; texto: string; template: string }[];
  if (!itens.length) return { enviados: 0 };
  const { data: cfg } = await db.from('relatorios_automaticos').select('*').eq('id', 'diario').maybeSingle();
  let enviados = 0;
  const erros: string[] = [];
  for (const it of itens) {
    try {
      if (!cfg?.whatsapp_destino) throw new Error('Grupo do WhatsApp não configurado (Relatórios › Diário)');
      // No grupo, visita online aparece curta (o texto do cliente fala do link da reunião)
      const texto = it.texto.replace(/^Local: online[^\n]*/im, 'Local: Online (videochamada)');
      await enviarWhatsapp(db, cfg as Config, texto);
      await db.rpc('visita_grupo_resultado', { p_id: it.id, p_erro: null });
      enviados += 1;
    } catch (e) {
      erros.push(curto(e));
      await db.rpc('visita_grupo_resultado', { p_id: it.id, p_erro: curto(e) });
    }
  }
  return { enviados, erros };
}

// ===== Queda de chip (URGENTE) =====
// A cada 5 min: consulta cada chip ativo na Evolution. A queda só vale na 2ª checagem seguida (evita alarme falso).
// Um chip fora: o outro manda URGENTE no grupo (e avisa quando voltar). Todos fora: notificação URGENTE para a equipe.
interface Chip { id: string; nome: string; instancia: string; telefone: string | null; status: string }
interface Queda { id: number; numero_id: string; caiu_em: string; confirmada_em: string | null; avisado_grupo_em: string | null; avisado_tela_em: string | null }

const horaFortaleza = (iso: string | Date) => new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO, hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
const nomeChip = (c: Chip) => (telLegivel(c.telefone) ? `*${c.nome}* (${telLegivel(c.telefone)})` : `*${c.nome}*`);

async function verificarChips(db: SupabaseClient) {
  const e = await evolution(db);
  const { data: lista, error } = await db.from('conv_numeros').select('id, nome, instancia, telefone, status').eq('ativo', true).order('criado_em');
  if (error) throw error;
  const chips = (lista ?? []) as Chip[];
  if (!chips.length) return { chips: 0 };
  const estados = await Promise.all(chips.map(async (c) => {
    try {
      const r = await fetch(`${e.url}/instance/connectionState/${encodeURIComponent(c.instancia)}`, { headers: { apikey: e.chave }, signal: AbortSignal.timeout(10000) });
      const j = await r.json().catch(() => ({}));
      return { c, no_ar: r.ok && (j?.instance?.state ?? j?.state) === 'open' };
    } catch {
      return { c, no_ar: false };
    }
  }));
  const { data: abertas } = await db.from('chip_quedas').select('*').is('voltou_em', null);
  const quedaDe = (id: string) => ((abertas ?? []) as Queda[]).find((q) => q.numero_id === id);
  const agora = new Date().toISOString();
  const noAr = estados.filter((x) => x.no_ar).map((x) => x.c);
  const voltaram: { c: Chip; q: Queda }[] = [];
  const confirmadas: { c: Chip; q: Queda }[] = [];

  for (const c of noAr) {
    if (c.status !== 'aberto') await db.rpc('conv_numero_status', { p_instancia: c.instancia, p_status: 'open', p_telefone: null });
    const q = quedaDe(c.id);
    if (q) {
      await db.from('chip_quedas').update({ voltou_em: agora }).eq('id', q.id);
      if (q.avisado_grupo_em || q.avisado_tela_em) voltaram.push({ c, q });
    }
  }
  for (const { c } of estados.filter((x) => !x.no_ar)) {
    const q = quedaDe(c.id);
    if (!q) { await db.from('chip_quedas').insert({ numero_id: c.id, caiu_em: agora }); continue; } // 1ª checagem: espera a próxima
    if (!q.confirmada_em) {
      await db.from('chip_quedas').update({ confirmada_em: agora }).eq('id', q.id);
      // Sincroniza o status (gera também o alerta interno em Conversas → Alertas)
      if (c.status === 'aberto') await db.rpc('conv_numero_status', { p_instancia: c.instancia, p_status: 'close', p_telefone: null });
    }
    confirmadas.push({ c, q });
  }

  const resultado: Record<string, unknown> = { no_ar: noAr.map((c) => c.nome), fora: confirmadas.map((x) => x.c.nome) };
  const { data: cfg } = await db.from('relatorios_automaticos').select('whatsapp_destino, conv_numero_id').eq('id', 'diario').maybeSingle();
  const destino = cfg?.whatsapp_destino as string | null;

  if (noAr.length && destino) {
    // Sai pelo chip do resumo diário, se estiver no ar; senão pelo outro
    const por = noAr.find((c) => c.id === cfg?.conv_numero_id) ?? noAr[0];
    const mandar = async (texto: string) => {
      const r = await fetch(`${e.url}/message/sendText/${encodeURIComponent(por.instancia)}`, {
        method: 'POST', signal: AbortSignal.timeout(20000),
        headers: { 'Content-Type': 'application/json', apikey: e.chave },
        body: JSON.stringify({ number: destino, text: texto }),
      });
      if (!r.ok) throw new Error(erroEvolution(r.status, await r.text()));
    };
    for (const { c, q } of confirmadas.filter((x) => !x.q.avisado_grupo_em)) {
      try {
        await mandar([
          '🚨 *URGENTE · Chip do WhatsApp desconectado*',
          '',
          `O número ${nomeChip(c)} está desconectado desde as ${horaFortaleza(q.caiu_em)}.`,
          '',
          'Enquanto ele estiver fora, as mensagens desse número não são enviadas nem recebidas no Connect.',
          `Os avisos automáticos seguem pelo *${por.nome}*.`,
          '',
          '*Para reconectar:* Conversas → Números → Conectar, e leia o QR code com o celular do chip.',
        ].join('\n'));
        await db.from('chip_quedas').update({ avisado_grupo_em: new Date().toISOString() }).eq('id', q.id);
        resultado[`grupo_${c.nome}`] = 'avisado';
      } catch (err) { resultado[`grupo_${c.nome}`] = `erro: ${curto(err)}`; }
    }
    for (const { c, q } of voltaram) {
      const minutos = Math.round((Date.now() - new Date(q.caiu_em).getTime()) / 60000);
      try {
        await mandar(`✅ *Chip reconectado*\n\nO número ${nomeChip(c)} voltou a funcionar às ${horaFortaleza(agora)} (ficou cerca de ${minutos} min fora).`);
        await db.from('chip_quedas').update({ aviso_volta_em: new Date().toISOString() }).eq('id', q.id);
      } catch (err) { resultado[`volta_${c.nome}`] = `erro: ${curto(err)}`; }
    }
  }

  // Todos fora: ninguém consegue mandar no grupo; notificação URGENTE na tela de toda a equipe (uma vez por queda)
  if (!noAr.length && confirmadas.length === chips.length && confirmadas.some((x) => !x.q.avisado_tela_em)) {
    const desde = horaFortaleza(confirmadas.map((x) => x.q.caiu_em).sort()[0]);
    const nomes = confirmadas.map((x) => x.c.nome).join(' e ');
    const { data: n, error: eN } = await db.rpc('chips_notificar_urgente', {
      p_titulo: chips.length === 1 ? 'URGENTE: o chip do WhatsApp caiu' : 'URGENTE: os dois chips do WhatsApp caíram',
      p_mensagem: `${nomes} ${chips.length === 1 ? 'está desconectado' : 'estão desconectados'} desde as ${desde}. Nenhuma mensagem do Connect está sendo enviada ou recebida. Reconecte em Conversas → Números (ou avise o administrador).`,
    });
    if (eN) throw eN;
    await db.from('chip_quedas').update({ avisado_tela_em: new Date().toISOString() }).in('id', confirmadas.map((x) => x.q.id));
    resultado.notificacoes = n;
  }
  // Reenvia avisos de visita ao grupo que ficaram para trás (chip estava fora)
  if (noAr.length) {
    try { resultado.visitas_grupo = await enviarVisitasGrupo(db); } catch (err) { resultado.visitas_grupo = `erro: ${curto(err)}`; }
  }
  return resultado;
}

async function diagnostico(db: SupabaseClient) {
  const chave = await chaveResend(db);
  const out: Record<string, unknown> = { resend_configurado: !!chave };
  if (chave) {
    const r = await fetch('https://api.resend.com/domains', { headers: { Authorization: `Bearer ${chave}` }, signal: AbortSignal.timeout(10000) });
    const corpo = await r.json().catch(() => ({}));
    out.resend_dominios = r.ok
      ? (corpo?.data ?? []).map((d: { name: string; status: string }) => ({ dominio: d.name, status: d.status }))
      : { erro: corpo?.message ?? `HTTP ${r.status}`, observacao: 'Chave com permissão só de envio não lista domínios' };
  }
  const { data: cfgs } = await db.from('relatorios_automaticos').select('*');
  out.remetentes = (cfgs ?? []).map((c) => ({ relatorio: c.id, remetente: c.remetente }));
  const cfgWhats = ((cfgs ?? []).find((c) => c.id === 'diario') ?? (cfgs ?? [])[0]) as Config | undefined;
  try {
    if (!cfgWhats) throw new Error('Relatório diário não configurado');
    const ev = await remetente(db, cfgWhats);
    const r = await fetch(`${ev.url}/instance/connectionState/${encodeURIComponent(ev.instancia)}`, {
      headers: { apikey: ev.chave }, signal: AbortSignal.timeout(10000),
    });
    const corpo = await r.json().catch(() => ({}));
    out.whatsapp = { instancia: ev.rotulo, estado: corpo?.instance?.state ?? corpo?.state ?? `HTTP ${r.status}` };
  } catch (e) {
    out.whatsapp = { estado: 'indisponivel', erro: curto(e) };
  }
  return out;
}

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  try {
    if (req.method !== 'POST') throw new ErroHttp(405, 'Método não permitido');
    const corpo = await lerJson<Corpo>(req);
    const acao: Acao = corpo.acao ?? 'previa';
    if (!['enviar', 'previa', 'teste', 'diagnostico', 'enviar_dia'].includes(acao)) throw new ErroHttp(400, 'Ação inválida');
    const acesso = await autorizar(req, acao === 'enviar' || acao === 'enviar_dia' ? 'admin-ou-interno' : 'admin');
    const db = acesso.servico;

    if (acao === 'diagnostico') return json(req, await diagnostico(db));
    if (corpo.aviso === 'visita_grupo') {
      if (acao !== 'enviar') throw new ErroHttp(400, 'Ação inválida para o aviso de visita');
      return json(req, await enviarVisitasGrupo(db));
    }
    if (corpo.aviso === 'chips') {
      if (acao !== 'enviar') throw new ErroHttp(400, 'Ação inválida para a checagem dos chips');
      return json(req, await verificarChips(db));
    }
    if (corpo.aviso) return json(req, await tratarAviso(db, corpo.aviso, acao, acesso.interno));

    if (corpo.relatorio !== 'diario' && corpo.relatorio !== 'semanal') throw new ErroHttp(400, 'Relatório inválido');
    const { data: cfg, error } = await db.from('relatorios_automaticos').select('*').eq('id', corpo.relatorio).single();
    if (error || !cfg) throw new ErroHttp(404, 'Relatório não encontrado');
    const config = cfg as Config;

    if (acao === 'previa') {
      const rel = await montar(db, config);
      return json(req, { assunto: rel.assunto, html: rel.html, whatsapp: rel.whatsapp, resumo: rel.resumo, referencia: rel.referencia, fonte: rel.fonte });
    }

    // Resumo do grupo de um dia que já passou (ex.: dias em que o envio falhou). Uma vez por dia; não repete.
    if (acao === 'enviar_dia') {
      if (config.id !== 'diario') throw new ErroHttp(400, 'Só o relatório diário tem resumo por dia');
      const dia = String(corpo.dia ?? '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dia) || dia > diaISO(0) || dia < diaISO(-31)) throw new ErroHttp(400, 'Dia inválido (até 31 dias atrás)');
      const texto = resumoDiarioWhatsapp(await resumoDoDia(db, dia));
      const destinos = [config.whatsapp_destino ?? ''];
      const id = await reservar(db, config, dia, 'whatsapp', destinos, `Resumo do dia ${dia}`, acesso.userId);
      if (id === null) return json(req, { dia, whatsapp: 'já enviado' });
      try {
        await enviarWhatsapp(db, config, texto);
      } catch (e) {
        await db.from('relatorios_envios').update({ status: 'erro', erro: curto(e) }).eq('id', id);
        throw new ErroHttp(502, curto(e));
      }
      return json(req, { dia, whatsapp: 'enviado' });
    }

    if (acao === 'teste') {
      const rel = await montar(db, config);
      const canal = corpo.canal === 'whatsapp' ? 'whatsapp' : 'email';
      let destinos: string[] = [];
      try {
        if (canal === 'email') {
          const { data } = await db.auth.admin.getUserById(acesso.userId!);
          if (!data?.user?.email) throw new Error('Seu usuário não tem e-mail');
          destinos = [data.user.email];
          await enviarEmail(db, config, destinos, `[TESTE] ${rel.assunto}`, rel.html);
        } else {
          if (!rel.whatsapp) throw new Error('Este relatório não tem versão para WhatsApp');
          destinos = [config.whatsapp_destino ?? ''];
          await enviarWhatsapp(db, config, `🧪 *TESTE*\n\n${rel.whatsapp}`);
        }
        await registrar(db, { relatorio: config.id, referencia: rel.referencia, canal, status: 'enviado', teste: true, destinatarios: destinos, assunto: rel.assunto, criado_por: acesso.userId });
        return json(req, { ok: true, canal, destinatarios: destinos });
      } catch (e) {
        await registrar(db, { relatorio: config.id, referencia: rel.referencia, canal, status: 'erro', teste: true, destinatarios: destinos, assunto: rel.assunto, erro: curto(e), criado_por: acesso.userId });
        throw new ErroHttp(502, curto(e));
      }
    }

    // enviar: o cron só dispara nos dias configurados; a checagem abaixo protege contra cron desatualizado.
    if (acesso.interno) {
      if (!config.ativo) return json(req, { ignorado: 'relatório desativado' });
      if (!config.dias_semana.includes(diaDaSemana())) return json(req, { ignorado: 'fora dos dias configurados' });
    }
    return json(req, await enviar(db, config, acesso.userId));
  } catch (e) {
    return responderErro(req, e);
  }
});
