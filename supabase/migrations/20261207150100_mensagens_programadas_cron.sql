-- MeMude Conversas — envio das mensagens programadas.
-- O pg_cron olha a fila a cada minuto, mas só chama a Edge Function conversas-programadas quando há mensagem vencida
-- (ou uma que ficou "enviando" por mais de 10 minutos e precisa voltar para a fila). No resto do tempo, custo zero.
do $do$
begin
  perform cron.unschedule('conversas-programadas') where exists (select 1 from cron.job where jobname = 'conversas-programadas');
  perform cron.schedule('conversas-programadas', '* * * * *', $cron$
    select net.http_post(
      url := 'https://oxybasvtphosdmlmrfnb.supabase.co/functions/v1/conversas-programadas',
      headers := jsonb_build_object('Content-Type', 'application/json',
        'x-internal-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'internal_function_secret')),
      body := '{}'::jsonb, timeout_milliseconds := 60000)
    where exists (select 1 from public.mensagens_programadas where status = 'agendada' and tentar_em <= now())
       or exists (select 1 from public.mensagens_programadas where status = 'enviando' and reivindicada_em < now() - interval '10 minutes');
  $cron$);
end $do$;
