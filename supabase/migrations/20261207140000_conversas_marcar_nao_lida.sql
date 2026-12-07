-- Conversas: "Marcar como não lida" (por pessoa, como no WhatsApp).
-- A leitura de cada pessoa já fica em conversa_leituras (conversa_id, user_id, lida_em). Agora ela também guarda
-- marcada_nao_lida: a conversa aparece como não lida só para quem marcou, até essa pessoa abrir a conversa de novo
-- (conversa_marcar_lida, chamada ao abrir, desliga a marca). Ninguém mais da equipe é afetado.

alter table public.conversa_leituras add column if not exists marcada_nao_lida boolean not null default false;

-- Abrir a conversa (ou "Marcar como lida") marca como lida agora e tira a marca manual de não lida
create or replace function public.conversa_marcar_lida(p_conversa uuid)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare u uuid := private.conv_exigir_ver(p_conversa);
begin
  insert into public.conversa_leituras (conversa_id, user_id, lida_em, marcada_nao_lida) values (p_conversa, u, now(), false)
  on conflict (conversa_id, user_id) do update set lida_em = excluded.lida_em, marcada_nao_lida = false;
end $function$;

-- "Marcar como não lida": só liga a marca; a contagem real de mensagens não lidas continua a mesma.
-- Sem leitura anterior, grava lida_em = -infinity (equivale a "nunca abriu", como antes da linha existir).
create or replace function public.conversa_marcar_nao_lida(p_conversa uuid)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare u uuid := private.conv_exigir_ver(p_conversa);
begin
  insert into public.conversa_leituras (conversa_id, user_id, lida_em, marcada_nao_lida) values (p_conversa, u, '-infinity'::timestamptz, true)
  on conflict (conversa_id, user_id) do update set marcada_nao_lida = true;
end $function$;

revoke all on function public.conversa_marcar_lida(uuid) from public, anon;
revoke all on function public.conversa_marcar_nao_lida(uuid) from public, anon;
grant execute on function public.conversa_marcar_lida(uuid), public.conversa_marcar_nao_lida(uuid) to authenticated, service_role;
