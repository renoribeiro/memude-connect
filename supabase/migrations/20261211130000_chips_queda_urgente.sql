-- 11/12/2026: queda de chip do WhatsApp (Evolution) vira aviso URGENTE.
-- · Um chip caiu: o outro manda a mensagem URGENTE no grupo do resumo diário (e avisa quando voltar).
-- · Os dois caíram: notificação URGENTE para toda a equipe (sino + faixa vermelha nas telas).
-- A checagem roda a cada 5 min (relatorios-automaticos, aviso "chips"); a queda só conta na 2ª checagem seguida.

create table if not exists public.chip_quedas (
  id bigint generated always as identity primary key,
  numero_id uuid not null references public.conv_numeros(id) on delete cascade,
  caiu_em timestamptz not null default now(),
  confirmada_em timestamptz,
  avisado_grupo_em timestamptz,
  avisado_tela_em timestamptz,
  voltou_em timestamptz,
  aviso_volta_em timestamptz
);
create unique index if not exists chip_quedas_aberta on public.chip_quedas (numero_id) where voltou_em is null;
alter table public.chip_quedas enable row level security;
revoke all on table public.chip_quedas from public, anon, authenticated;
grant all on table public.chip_quedas to service_role;
grant select on table public.chip_quedas to authenticated;
drop policy if exists chip_quedas_ler on public.chip_quedas;
create policy chip_quedas_ler on public.chip_quedas for select to authenticated using ((select private.is_comercial()));

-- Notificação URGENTE para toda a equipe comercial (uma por queda dupla)
create or replace function public.chips_notificar_urgente(p_titulo text, p_mensagem text)
returns integer language sql security definer set search_path to '' as $function$
  with ins as (
    insert into public.notifications (user_id, type, title, message, metadata)
    select distinct r.user_id, 'system_alert'::public.notification_type, p_titulo, p_mensagem,
      jsonb_build_object('urgente', true, 'url', '/conversas?aba=numeros', 'origem', 'chips')
    from public.user_roles r where r.role in ('admin', 'sdr', 'closer')
    returning 1)
  select count(*)::int from ins
$function$;
revoke all on function public.chips_notificar_urgente(text, text) from public, anon, authenticated;
grant execute on function public.chips_notificar_urgente(text, text) to service_role;

-- Checagem dos chips a cada 5 minutos
select cron.unschedule('chips-verificar') where exists (select 1 from cron.job where jobname = 'chips-verificar');
select cron.schedule('chips-verificar', '*/5 * * * *', $c$
  select net.http_post(
    url := 'https://oxybasvtphosdmlmrfnb.supabase.co/functions/v1/relatorios-automaticos',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-internal-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'internal_function_secret')),
    body := '{"aviso":"chips","acao":"enviar"}'::jsonb,
    timeout_milliseconds := 60000);
$c$);
