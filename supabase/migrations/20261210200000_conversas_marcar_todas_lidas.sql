-- 10/12/2026: "Marcar todas como lidas" na lista de Conversas.
-- Só muda a leitura de quem está logado no Connect (igual ao "Marcar como lida" de uma conversa):
-- não manda confirmação de leitura (✓✓ azul) para nenhum cliente no WhatsApp.
create or replace function public.conversas_marcar_todas_lidas(p_numero uuid default null)
returns integer language plpgsql security definer set search_path to '' as $function$
declare u uuid := auth.uid(); equipe boolean := private.is_comercial(); n integer;
begin
  if u is null then raise exception 'Faça login' using errcode = '42501'; end if;
  with alvo as (
    select c.id from public.conversas c
    left join public.conversa_leituras r on r.conversa_id = c.id and r.user_id = u
    where (equipe or c.dono_id = u)
      and not c.arquivada
      and (p_numero is null or c.numero_id = p_numero)
      and (coalesce(r.marcada_nao_lida, false) or exists (
        select 1 from public.mensagens m where m.conversa_id = c.id and m.direcao = 'entrada'
          and m.criado_em > coalesce(r.lida_em, '-infinity'::timestamptz)))
  ), feito as (
    insert into public.conversa_leituras (conversa_id, user_id, lida_em, marcada_nao_lida)
    select id, u, now(), false from alvo
    on conflict (conversa_id, user_id) do update set lida_em = excluded.lida_em, marcada_nao_lida = false
    returning 1
  )
  select count(*)::int into n from feito;
  return n;
end $function$;

revoke all on function public.conversas_marcar_todas_lidas(uuid) from public, anon;
grant execute on function public.conversas_marcar_todas_lidas(uuid) to authenticated;
