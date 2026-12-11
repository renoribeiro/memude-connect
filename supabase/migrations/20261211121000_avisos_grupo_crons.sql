-- 11/12/2026: horários dos avisos do grupo (Fortaleza = UTC-3).
-- 9h: negociações paradas · 10h: visitas a remarcar (segunda a sexta) · segunda 11h: visitas do mês x meta.
do $do$
declare
  j record;
  corpo text := $c$
    select net.http_post(
      url := 'https://oxybasvtphosdmlmrfnb.supabase.co/functions/v1/relatorios-automaticos',
      headers := jsonb_build_object('Content-Type', 'application/json',
        'x-internal-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'internal_function_secret')),
      body := '{"aviso":"%s","acao":"enviar"}'::jsonb,
      timeout_milliseconds := 60000);
  $c$;
begin
  for j in select * from (values ('aviso-leads-parados', '0 12 * * 1-5', 'parados'),
                                 ('aviso-remarcar-visitas', '0 13 * * 1-5', 'remarcar'),
                                 ('aviso-meta-visitas', '0 14 * * 1', 'meta')) v(nome, quando, aviso) loop
    perform cron.unschedule(j.nome) where exists (select 1 from cron.job where jobname = j.nome);
    perform cron.schedule(j.nome, j.quando, format(corpo, j.aviso));
  end loop;
end $do$;
