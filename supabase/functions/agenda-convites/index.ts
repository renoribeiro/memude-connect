// MeMude — convite de agenda de cada visita para os convidados fixos da equipe (fase1_config.agenda_convidados).
// Chamado pelo banco (gatilho em visitas, x-internal-secret) com { visita_id }. O banco decide se é convite novo,
// atualização ou cancelamento (agenda_convite_preparar); aqui só se monta o convite e se envia o e-mail pelo Resend
// (SMTP com o convite embutido, que entra sozinho no Google Agenda; se falhar, API com o .ics anexo).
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
  // Igual às mensagens: "Local" com número já é o endereço do encontro (ex.: decorado em outra rua)
  if (/\d/.test(limpar(c.ponto_encontro))) return limpar(c.ponto_encontro);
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

// ===== E-mail no formato de convite (iMIP) =====
// O Gmail só põe o evento na agenda quando o convite vem DENTRO do e-mail (parte text/calendar do
// multipart/alternative), como o Google Agenda e o Outlook mandam. A API do Resend só aceita o .ics como
// anexo (vira "arquivo para abrir"), então o envio é por SMTP do próprio Resend, montando o e-mail inteiro.
const b64Linhas = (s: string) => b64(s).replace(/.{76}/g, '$&\r\n');

/** Assunto com acentos: palavras codificadas de até ~45 bytes, sem quebrar caractere no meio. */
function assunto(s: string): string {
  const enc = new TextEncoder();
  const partes: string[] = [];
  let atual = '';
  for (const ch of s) {
    if (enc.encode(atual + ch).length > 45) { partes.push(atual); atual = ''; }
    atual += ch;
  }
  if (atual) partes.push(atual);
  return partes.map((p) => `=?UTF-8?B?${b64(p)}?=`).join('\r\n ');
}

function emailConvite(c: Convite, titulo: string): string {
  const id = `${c.visita_id}-${c.sequencia}-${Date.now()}`;
  const mix = `mix-${id}`;
  const alt = `alt-${id}`;
  const cal = ics(c);
  const texto = corpo(c).replace(/<br\s*\/?>/g, '\n').replace(/<\/p>/g, '\n').replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\n{3,}/g, '\n\n').trim();
  return [
    `From: ${REMETENTE}`,
    `To: ${c.convidados.join(', ')}`,
    `Subject: ${assunto(titulo)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <convite-${id}@memude.com.br>`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${mix}"`,
    '',
    `--${mix}`,
    `Content-Type: multipart/alternative; boundary="${alt}"`,
    '',
    `--${alt}`,
    'Content-Type: text/plain; charset="utf-8"',
    'Content-Transfer-Encoding: base64',
    '',
    b64Linhas(texto),
    `--${alt}`,
    'Content-Type: text/html; charset="utf-8"',
    'Content-Transfer-Encoding: base64',
    '',
    b64Linhas(corpo(c)),
    `--${alt}`,
    `Content-Type: text/calendar; charset="utf-8"; method=${c.metodo}`,
    'Content-Transfer-Encoding: base64',
    '',
    b64Linhas(cal),
    `--${alt}--`,
    '',
    `--${mix}`,
    `Content-Type: application/ics; name="${c.metodo === 'CANCEL' ? 'cancelamento' : 'convite'}.ics"`,
    `Content-Disposition: attachment; filename="${c.metodo === 'CANCEL' ? 'cancelamento' : 'convite'}.ics"`,
    'Content-Transfer-Encoding: base64',
    '',
    b64Linhas(cal),
    `--${mix}--`,
    '',
  ].join('\r\n');
}

/** Cliente SMTP mínimo (TLS direto na 465; as portas 25 e 587 são bloqueadas nas Edge Functions). */
async function enviarSmtp(chave: string, para: string[], mensagem: string): Promise<void> {
  const conn = await Deno.connectTls({ hostname: 'smtp.resend.com', port: 465 });
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  let buf = '';
  const ler = async (): Promise<string> => {
    for (;;) {
      const linhas = buf.split('\r\n');
      for (let i = 0; i < linhas.length - 1; i++) {
        if (/^\d{3} /.test(linhas[i])) {
          buf = linhas.slice(i + 1).join('\r\n');
          return linhas[i];
        }
      }
      const b = new Uint8Array(8192);
      const n = await conn.read(b);
      if (n === null) throw new Error('SMTP fechou a conexão');
      buf += dec.decode(b.subarray(0, n));
    }
  };
  const escrever = async (s: string) => {
    const bytes = enc.encode(s);
    let feito = 0;
    while (feito < bytes.length) feito += await conn.write(bytes.subarray(feito));
  };
  const passo = async (linha: string | null, esperado: string) => {
    if (linha !== null) await escrever(`${linha}\r\n`);
    const r = await ler();
    if (!r.startsWith(esperado)) throw new Error(`SMTP ${linha?.split(' ')[0] ?? 'conexão'}: ${r.slice(0, 200)}`);
  };
  const tempo = setTimeout(() => { try { conn.close(); } catch { /* já fechada */ } }, 25_000);
  try {
    await passo(null, '220');
    await passo('EHLO memude.com.br', '250');
    await passo('AUTH LOGIN', '334');
    await passo(btoa('resend'), '334');
    await passo(btoa(chave), '235');
    await passo(`MAIL FROM:<${REMETENTE_EMAIL}>`, '250');
    for (const e of para) await passo(`RCPT TO:<${e}>`, '250');
    await passo('DATA', '354');
    // Linhas que começam com "." ganham outro ponto (regra do SMTP)
    await passo(`${mensagem.replace(/\r\n\./g, '\r\n..')}\r\n.`, '250');
    await escrever('QUIT\r\n');
  } finally {
    clearTimeout(tempo);
    try { conn.close(); } catch { /* já fechada */ }
  }
}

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
      // 1º: convite de verdade (entra sozinho no Google Agenda). Se o SMTP falhar, cai no envio antigo (anexo).
      try {
        await enviarSmtp(k, c.convidados, emailConvite(c, `${prefixo}: ${titulo(c)} · ${quando(c)}`));
        return await concluir(servico, c, null);
      } catch (e) {
        console.error('agenda-convites smtp', c.visita_id, (e as Error).message);
      }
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

    return await concluir(servico, c, erro, 'anexo');
  } catch (err) {
    return responderErro(req, err);
  }

  async function concluir(servico: Awaited<ReturnType<typeof autorizar>>["servico"], c: Convite, erro: string | null, via = 'convite'): Promise<Response> {
    await servico.rpc('agenda_convite_concluir', { p_visita: c.visita_id, p_sequencia: c.sequencia, p_erro: erro });
    if (erro) console.error('agenda-convites', c.visita_id, erro);
    return json(req, { ok: !erro, enviado: !erro, via, metodo: c.metodo, sequencia: c.sequencia }, erro ? 502 : 200);
  }
});
