// Cliente mínimo da API da Daily (sala de vídeo da MeMude).
// A chave fica no cofre do banco e só o servidor lê (get_daily_api_key).
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import { ErroHttp } from './fase1-http.ts';

const API = 'https://api.daily.co/v1';

/** Erro devolvido pela Daily (statusDaily = código HTTP da Daily, ex.: 404 quando já foi apagado). */
export class ErroDaily extends ErroHttp {
  constructor(public statusDaily: number) {
    super(502, 'O serviço de vídeo não respondeu. Tente de novo em instantes.');
  }
}

export async function chaveDaily(servico: SupabaseClient): Promise<string> {
  const { data, error } = await servico.rpc('get_daily_api_key');
  if (error || !data) throw new ErroHttp(503, 'A sala de vídeo ainda não foi configurada (chave da Daily).');
  return data as string;
}

export async function daily<T>(chave: string, caminho: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const resposta = await fetch(`${API}${caminho}`, {
    method: init.method ?? 'GET',
    headers: { Authorization: `Bearer ${chave}`, 'Content-Type': 'application/json' },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: AbortSignal.timeout(15_000),
  });
  const texto = await resposta.text();
  if (!resposta.ok) {
    console.error('Daily respondeu', resposta.status, caminho, texto.slice(0, 300));
    throw new ErroDaily(resposta.status);
  }
  return (texto ? JSON.parse(texto) : {}) as T;
}

export type SalaDaily = { id: string; name: string; url: string };

/** Propriedades de gravação: só áudio (com aceite do cliente) e transcrição guardada para o resumo. */
export const PROPRIEDADES_GRAVACAO = { enable_recording: 'cloud-audio-only', enable_transcription_storage: true } as const;

/** Cria a sala da visita (privada: só entra quem tem o convite do servidor). Servidor de vídeo em São Paulo. */
export function criarSala(chave: string, nome: string, abreEm: number, fechaEm: number) {
  return daily<SalaDaily>(chave, '/rooms', {
    method: 'POST',
    body: {
      name: nome,
      privacy: 'private',
      properties: {
        nbf: abreEm,
        exp: fechaEm,
        eject_at_room_exp: true,
        geo: 'sa-east-1',
        max_participants: 6,
        enable_prejoin_ui: true,
        enable_screenshare: true,
        enable_chat: true,
        enable_knocking: false,
        lang: 'pt-BR',
        ...PROPRIEDADES_GRAVACAO,
      },
    },
  });
}

/** Convite individual para entrar na sala (nome que aparece e quem é, para a presença). */
export async function convite(chave: string, sala: string, opcoes: { nome: string; id: string; dono: boolean; expiraEm: number }) {
  const r = await daily<{ token: string }>(chave, '/meeting-tokens', {
    method: 'POST',
    body: {
      properties: {
        room_name: sala,
        user_name: opcoes.nome,
        user_id: opcoes.id,
        is_owner: opcoes.dono,
        exp: opcoes.expiraEm,
        enable_prejoin_ui: true,
        lang: 'pt-BR',
      },
    },
  });
  return r.token;
}

export type ParticipanteReuniao = { user_id: string | null; user_name: string | null; join_time: number; duration: number };
export type ReuniaoDaily = { id: string; room: string; start_time: number; duration: number; ongoing: boolean; participants: ParticipanteReuniao[] };

/** Sessões já ocorridas (ou em andamento) de uma sala, com quem entrou e por quanto tempo. */
export async function reunioes(chave: string, sala: string): Promise<ReuniaoDaily[]> {
  const r = await daily<{ data: ReuniaoDaily[] }>(chave, `/meetings?room=${encodeURIComponent(sala)}&limit=20`);
  return r.data ?? [];
}

// Gravação e transcrição ---------------------------------------------------------------------------------

/** Começa a gravar só o áudio (precisa ter alguém na sala). */
export function iniciarGravacao(chave: string, sala: string) {
  return daily(chave, `/rooms/${sala}/recordings/start`, { method: 'POST', body: { type: 'cloud-audio-only' } });
}

/** Começa a transcrição em português (o texto fica guardado na Daily até buscarmos). */
export function iniciarTranscricao(chave: string, sala: string) {
  return daily(chave, `/rooms/${sala}/transcription/start`, {
    method: 'POST', body: { language: 'pt-BR', model: 'nova-2-general', punctuate: true },
  });
}

export type Gravacao = { id: string; status: string; duration: number | null; start_ts: number };

export async function gravacoes(chave: string, sala: string): Promise<Gravacao[]> {
  const r = await daily<{ data: Gravacao[] }>(chave, `/recordings?room_name=${encodeURIComponent(sala)}&limit=20`);
  return r.data ?? [];
}

/** Link temporário para ouvir/baixar a gravação. */
export async function linkGravacao(chave: string, id: string): Promise<string> {
  const r = await daily<{ download_link?: string; link?: string }>(chave, `/recordings/${id}/access-link`);
  const link = r.download_link ?? r.link;
  if (!link) throw new ErroHttp(502, 'A gravação não está disponível.');
  return link;
}

export function apagarGravacao(chave: string, id: string) {
  return daily(chave, `/recordings/${id}`, { method: 'DELETE' });
}

export type Transcricao = { transcriptId: string; roomId: string; status: string; isVttAvailable: boolean; duration: number | null };

export async function transcricoesDaSala(chave: string, salaId: string): Promise<Transcricao[]> {
  const r = await daily<{ data: Transcricao[] }>(chave, `/transcript?roomId=${encodeURIComponent(salaId)}&limit=50`);
  return (r.data ?? []).filter((t) => t.roomId === salaId);
}

/** Baixa a transcrição (WebVTT) e devolve o texto corrido, com o nome de quem falou. */
export async function textoTranscricao(chave: string, id: string): Promise<string> {
  const r = await daily<{ link?: string; download_link?: string }>(chave, `/transcript/${id}/access-link`);
  const link = r.link ?? r.download_link;
  if (!link) return '';
  const vtt = await (await fetch(link, { signal: AbortSignal.timeout(20_000) })).text();
  return vttParaTexto(vtt);
}

export function vttParaTexto(vtt: string): string {
  const falas: { quem: string; texto: string }[] = [];
  for (const linha of vtt.split(/\r?\n/)) {
    const l = linha.trim();
    if (!l || l === 'WEBVTT' || l.includes('-->') || /^\d+$/.test(l) || l.startsWith('NOTE')) continue;
    const voz = l.match(/^<v\s+([^>]+)>(.*?)(<\/v>)?$/);
    const quem = voz ? voz[1].trim() : '';
    const texto = (voz ? voz[2] : l).replace(/<[^>]+>/g, '').trim();
    if (!texto) continue;
    const ultima = falas[falas.length - 1];
    if (ultima && ultima.quem === quem) ultima.texto += ' ' + texto;
    else falas.push({ quem, texto });
  }
  return falas.map((f) => (f.quem ? `${f.quem}: ${f.texto}` : f.texto)).join('\n');
}

export function apagarTranscricao(chave: string, id: string) {
  return daily(chave, `/transcript/${id}`, { method: 'DELETE' });
}

/** Quem está na sala agora. */
export async function presencaAgora(chave: string, sala: string): Promise<{ userId: string | null; joinTime: string }[]> {
  const r = await daily<Record<string, { userId: string | null; joinTime: string }[]>>(chave, '/presence');
  return r[sala] ?? [];
}
