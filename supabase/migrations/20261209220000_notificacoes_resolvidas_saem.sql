-- Notificações resolvidas saem sozinhas (09/12/2026).
-- Quando o assunto da notificação se resolve, ela é marcada como lida (metadata.resolvida = true) e sai
-- da tela Hoje e do sino. Nada é apagado: continua no histórico (lidas).
--   * lembrete de visita: a visita já começou ou não está mais ativa;
--   * aceite, sala online, pedido de ajuda na sala, resposta do corretor pelo WhatsApp: a visita saiu de
--     "aguardando/agendada/confirmada" (teve resultado, foi cancelada ou reagendada);
--   * "registre como foi" / "corretor ainda não contou como foi": o retorno do corretor foi registrado,
--     ou a visita virou no-show, cancelada ou reagendada;
--   * avisos só informativos (resumo, cliente não veio, voltou para a SDR, gostou e está pensando):
--     um dia depois, se a visita já terminou.
create or replace function private.notificacoes_resolver(p_visita uuid default null)
returns integer language plpgsql security definer set search_path to '' as $function$
declare n integer;
begin
  with alvo as (
    select nt.id from public.notifications nt
    join public.visitas v on v.id = nt.related_visit_id
    where not nt.read and (p_visita is null or v.id = p_visita)
      and case
        when coalesce(nt.metadata->>'fixo', '') = 'true' then false
        when nt.metadata->>'tipo' = 'lembrete_visita' then
          v.deleted_at is not null or v.status not in ('aguardando_corretor', 'agendada', 'confirmada')
          or private.f1_inicio(v.data_visita, v.horario_visita) < now()
        when nt.metadata->>'tipo' in ('retorno_atrasado', 'retorno_manual') then
          v.deleted_at is not null or v.feedback_corretor is not null or v.status in ('no_show', 'cancelada', 'reagendada')
        when nt.type::text in ('visit_confirmed', 'system_alert', 'new_visit') then
          v.deleted_at is not null or v.status not in ('aguardando_corretor', 'agendada', 'confirmada')
        else
          (v.deleted_at is not null or v.status in ('realizada', 'no_show', 'cancelada', 'reagendada'))
          and nt.created_at < now() - interval '1 day'
      end
  )
  update public.notifications nt
     set read = true, read_at = now(), metadata = coalesce(nt.metadata, '{}'::jsonb) || '{"resolvida": true}'::jsonb
    from alvo where nt.id = alvo.id;
  get diagnostics n = row_count;
  return n;
end $function$;

create or replace function private.notificacoes_resolver_gatilho()
returns trigger language plpgsql security definer set search_path to '' as $function$
begin
  perform private.notificacoes_resolver(NEW.id);
  return NEW;
exception when others then
  raise warning 'notificações da visita % não resolvidas: %', NEW.id, sqlerrm;
  return NEW;
end $function$;

drop trigger if exists notificacoes_resolver on public.visitas;
create trigger notificacoes_resolver after update of status, feedback_corretor, deleted_at, data_visita, horario_visita on public.visitas
for each row execute function private.notificacoes_resolver_gatilho();

-- Lembretes e avisos que vencem com o tempo: a tela chama ao abrir (só olha as visitas das notificações da pessoa)
create or replace function public.notificacoes_limpar_resolvidas()
returns integer language plpgsql security definer set search_path to '' as $function$
declare total integer := 0; v uuid;
begin
  if (select auth.uid()) is null then return 0; end if;
  for v in select distinct nt.related_visit_id from public.notifications nt
            where nt.user_id = (select auth.uid()) and not nt.read and nt.related_visit_id is not null loop
    total := total + private.notificacoes_resolver(v);
  end loop;
  return total;
end $function$;

revoke all on function public.notificacoes_limpar_resolvidas() from public, anon;
grant execute on function public.notificacoes_limpar_resolvidas() to authenticated;

-- Limpa agora o que já está resolvido
select private.notificacoes_resolver(null);
