// Cliente mínimo da API da Daily (sala de vídeo da MeMude).
// A chave fica no cofre do banco e só o servidor lê (get_daily_api_key).
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import { ErroHttp } from './fase1-http.ts';

const API = 'https://api.daily.co/v1';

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
    throw new ErroHttp(502, 'O serviço de vídeo não respondeu. Tente de novo em instantes.');
  }
  return (texto ? JSON.parse(texto) : {}) as T;
}

export type SalaDaily = { name: string; url: string };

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

/** Quem está na sala agora. */
export async function presencaAgora(chave: string, sala: string): Promise<{ userId: string | null; joinTime: string }[]> {
  const r = await daily<Record<string, { userId: string | null; joinTime: string }[]>>(chave, '/presence');
  return r[sala] ?? [];
}
