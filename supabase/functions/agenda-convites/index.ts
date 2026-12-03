// MeMude — convite de agenda de cada visita para os convidados fixos da equipe (fase1_config.agenda_convidados).
// Chamado pelo banco (gatilho em visitas, x-internal-secret) com { visita_id }. O banco decide se é convite novo,
// atualização ou cancelamento (agenda_convite_preparar); aqui só se monta o .ics e se envia o e-mail pelo Resend.
import { autorizar, json, lerJson, preflight, responderErro } from '../_shared/fase1-http.ts';

interface Convite {
  visita_id: string;
  metodo: 'REQUEST' | 'CANCEL';
  sequencia: number;
  convidados: string[];
  inicio: string;
  minutos: number;
  aguardando_corretor: boolean;
  online: boolean;
  cliente: string | null;
  telefone: string | null;
  empreendimento: string | null;
  endereco: string | null;
  ponto_encontro: string | null;
  corretor: string | null;
  perfil: string | null;
  link: string;
}

const REMETENTE_EMAIL = 'agenda@memude.com.br';
const REMETENTE = `MeMude Agenda <${REMETENTE_EMAIL}>`;
const FUSO = 'America/Fortaleza';

// Nomes do site chegam com entidades HTML (ex.: "Beach &#038; Home").
const limpar = (s: string | null | undefined) =>
  (s ?? '').replace(/&#0*38;|&amp;/g, '&').replace(/&#0*39;|&#8217;/g, '’').replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();
const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const utc = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const html = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Linhas do iCal têm no máximo 75 bytes; o resto continua na linha seguinte começando com espaço.
function dobrar(linha: string): string {
  const enc = new TextEncoder();
  if (enc.encode(linha).length <= 75) return linha;
  const partes: string[] = [];
  let atual = '';
  let tam = 0;
  for (const ch of linha) {
    const n = enc.encode(ch).length;
    if (tam + n > (partes.length ? 74 : 75)) { partes.push(atual); atual = ''; tam = 0; }
    atual += ch;
    tam += n;
  }
  partes.push(atual);
  return partes.join('\r\n ');
}

function titulo(c: Convite): string {
  const cliente = limpar(c.cliente).split(' ')[0] || 'Cliente';
  return ['Visita', cliente, limpar(c.empreendimento) || null, c.corretor ? limpar(c.corretor) : 'aguardando corretor']
    .filter(Boolean).join(' · ');
}

function local(c: Convite): string {
  if (c.online) return 'Online (videochamada na Sala MeMude)';
  return [limpar(c.ponto_encontro), limpar(c.endereco)].filter(Boolean).join(' — ') || limpar(c.empreendimento);
}

function descricao(c: Convite): string {
  return [
    `Cliente: ${limpar(c.cliente) || '—'}${c.telefone ? ` · ${c.telefone}` : ''}`,
    c.empreendimento ? `Empreendimento: ${limpar(c.empreendimento)}` : null,
    `Corretor: ${c.corretor ? limpar(c.corretor) : 'aguardando corretor'}`,
    c.ponto_encontro ? `Ponto de encontro: ${limpar(c.ponto_encontro)}` : null,
    c.perfil ? `\nPerfil do cliente (SDR):\n${c.perfil.trim()}` : null,
    `\nAbrir no Connect: ${c.link}`,
  ].filter(Boolean).join('\n');
}

function ics(c: Convite): string {
  const ini = new Date(c.inicio);
  const fim = new Date(ini.getTime() + (c.minutos || 60) * 60_000);
  const l = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//MeMude//Convites de visita//PT-BR', 'CALSCALE:GREGORIAN', `METHOD:${c.metodo}`,
    'BEGIN:VEVENT',
    `UID:convite-visita-${c.visita_id}@memude.com.br`,
    `SEQUENCE:${c.sequencia}`,
    `DTSTAMP:${utc(new Date())}`,
    `DTSTART:${utc(ini)}`,
    `DTEND:${utc(fim)}`,
    `SUMMARY:${esc(titulo(c))}`,
    `LOCATION:${esc(local(c))}`,
    `DESCRIPTION:${esc(descricao(c))}`,
    `URL:${c.link}`,
    `ORGANIZER;CN=MeMude Agenda:mailto:${REMETENTE_EMAIL}`,
    ...c.convidados.map((e) => `ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=FALSE:mailto:${e}`),
    `STATUS:${c.metodo === 'CANCEL' ? 'CANCELLED' : 'CONFIRMED'}`,
    'TRANSP:OPAQUE',
    'END:VEVENT', 'END:VCALENDAR',
  ];
  return l.map(dobrar).join('\r\n') + '\r\n';
}

function quando(c: Convite): string {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: FUSO, weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
  }).format(new Date(c.inicio)).replace(',', '');
}

function corpo(c: Convite): string {
  const cancelada = c.metodo === 'CANCEL';
  const linhas = descricao(c).split('\n').filter((x) => x && !x.startsWith('Abrir no Connect'));
  return `<div style="font-family:Arial,sans-serif;font-size:14px;color:#2a1f3d;line-height:1.5">
<p style="font-size:16px;margin:0 0 8px"><strong>${cancelada ? 'Visita cancelada' : c.sequencia > 0 ? 'Visita atualizada' : 'Nova visita'}</strong> · ${html(quando(c))}</p>
<p style="margin:0 0 4px">${html(titulo(c))}</p>
<p style="margin:0 0 12px;color:#6b5b85">${html(local(c))}</p>
${cancelada ? '' : `<p style="margin:0 0 12px;white-space:pre-line">${html(linhas.join('\n'))}</p>`}
<p style="margin:0"><a href="${c.link}" style="color:#5b2a86">Abrir no Connect</a></p>
<p style="margin:16px 0 0;font-size:12px;color:#8a7ca3">Convite automático do MeMude Connect. O evento já vai para a sua agenda.</p>
</div>`;
}

const b64 = (s: string) => {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
};

Deno.serve(async (req) => {
  const pf = preflight(req);
  if (pf) return pf;
  try {
    const { servico } = await autorizar(req, 'interno');
    const { visita_id } = await lerJson<{ visita_id?: string }>(req);
    if (!visita_id || !/^[0-9a-f-]{36}$/i.test(visita_id)) return json(req, { erro: 'visita_id inválido' }, 400);

    const { data, error } = await servico.rpc('agenda_convite_preparar', { p_visita: visita_id });
    if (error) throw error;
    if (!data) return json(req, { ok: true, enviado: false });
    const c = data as Convite;

    let erro: string | null = null;
    try {
      const { data: chave } = await servico.rpc('get_resend_api_key');
      const k = (chave as string | null) || Deno.env.get('RESEND_API_KEY');
      if (!k) throw new Error('Chave do Resend não configurada');
      const prefixo = c.metodo === 'CANCEL' ? 'Cancelada' : c.sequencia > 0 ? 'Atualizada' : 'Convite';
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${k}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': `convite-${c.visita_id}-${c.sequencia}`,
        },
        body: JSON.stringify({
          from: REMETENTE,
          to: c.convidados,
          subject: `${prefixo}: ${titulo(c)} · ${quando(c)}`,
          html: corpo(c),
          attachments: [{
            filename: c.metodo === 'CANCEL' ? 'cancelamento.ics' : 'convite.ics',
            content: b64(ics(c)),
            content_type: `text/calendar; charset=utf-8; method=${c.metodo}`,
          }],
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (!r.ok) erro = `Resend ${r.status}: ${(await r.text()).slice(0, 300)}`;
    } catch (e) {
      erro = (e as Error).message || 'Falha no envio';
    }

    await servico.rpc('agenda_convite_concluir', { p_visita: c.visita_id, p_sequencia: c.sequencia, p_erro: erro });
    if (erro) console.error('agenda-convites', c.visita_id, erro);
    return json(req, { ok: !erro, enviado: !erro, metodo: c.metodo, sequencia: c.sequencia }, erro ? 502 : 200);
  } catch (err) {
    return responderErro(req, err);
  }
});
