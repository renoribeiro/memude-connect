-- Aviso de meta de visitas: diário (segunda a sexta, 16:50) e comparando com os 3 meses anteriores no mesmo ponto do mês
-- (mesmo número de dias úteis). Substitui o envio de segunda às 11h. 
create or replace function public.aviso_meta_visitas()
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  tz constant text := 'America/Fortaleza';
  hoje date := (now() at time zone tz)::date;
  ini date := date_trunc('month', hoje)::date;
  fim date := (date_trunc('month', hoje) + interval '1 month - 1 day')::date;
  k int;
  meta int; ritmo numeric;
  hist jsonb := '[]'::jsonb;
  m_ini date; m_fim date; m_ate date;
  mi int;
  origens jsonb;
  media_restante numeric := 0;
begin
  select coalesce(c.meta_visitas_mes, 50), coalesce(c.visitas_por_dia_util, 2.5) into meta, ritmo from public.fase1_config c where c.id;
  -- Dias úteis do mês até hoje, contando hoje (o aviso sai no fim do dia)
  select count(*) into k from generate_series(ini, hoje, interval '1 day') g where extract(isodow from g) < 6;

  for mi in 1..3 loop
    m_ini := (ini - make_interval(months => mi))::date;
    m_fim := (m_ini + interval '1 month - 1 day')::date;
    select coalesce(max(g)::date, m_ini) into m_ate from (
      select g from generate_series(m_ini, m_fim, interval '1 day') g where extract(isodow from g) < 6 order by g limit greatest(k, 1)) x;
    hist := hist || jsonb_build_object(
      'mes', m_ini,
      'realizadas_ponto', (select count(*) from public.visitas v where v.deleted_at is null and v.status = 'realizada' and v.data_visita between m_ini and m_ate),
      'visitas_ponto', (select count(*) from public.visitas v where v.deleted_at is null and v.status not in ('cancelada', 'reagendada') and v.data_visita between m_ini and m_ate),
      'realizadas_mes', (select count(*) from public.visitas v where v.deleted_at is null and v.status = 'realizada' and v.data_visita between m_ini and m_fim));
    media_restante := media_restante + (select count(*) from public.visitas v where v.deleted_at is null
      and v.status not in ('cancelada', 'reagendada') and v.data_visita > m_ate and v.data_visita <= m_fim) / 3.0;
  end loop;

  -- Visitas por origem do lead: este mês até hoje x média dos 3 meses no mesmo ponto
  with pontos as (
    select ini p_ini, hoje p_ate, 0 i
    union all
    select (ini - make_interval(months => n))::date,
      (select coalesce(max(g)::date, (ini - make_interval(months => n))::date) from (
        select g from generate_series((ini - make_interval(months => n))::date, ((ini - make_interval(months => n)) + interval '1 month - 1 day')::date, interval '1 day') g
        where extract(isodow from g) < 6 order by g limit greatest(k, 1)) x), n
    from generate_series(1, 3) n),
  v as (
    select p.i, coalesce(nullif(btrim(l.fonte), ''), 'Sem origem') origem
    from pontos p join public.visitas vv on vv.data_visita between p.p_ini and p.p_ate and vv.deleted_at is null
      and vv.status not in ('cancelada', 'reagendada')
    left join public.leads l on l.id = vv.lead_id)
  select coalesce(jsonb_agg(jsonb_build_object('origem', origem, 'atual', atual, 'media', round(media, 1)) order by media - atual desc), '[]'::jsonb)
    into origens
  from (select origem, count(*) filter (where i = 0) atual, count(*) filter (where i > 0) / 3.0 media from v group by origem) s;

  return jsonb_build_object(
    'mes', ini, 'hoje', hoje, 'meta', meta, 'ritmo', ritmo,
    'dias_uteis', (select count(*) from generate_series(ini, fim, interval '1 day') g where extract(isodow from g) < 6),
    'dias_uteis_passados', k,
    'dias_uteis_restantes', (select count(*) from generate_series(hoje + 1, fim, interval '1 day') g where extract(isodow from g) < 6),
    'visitas', (select count(*) from public.visitas v where v.deleted_at is null and v.status not in ('cancelada', 'reagendada') and v.data_visita between ini and fim),
    'realizadas', (select count(*) from public.visitas v where v.deleted_at is null and v.status = 'realizada' and v.data_visita between ini and fim),
    'nao_compareceram', (select count(*) from public.visitas v where v.deleted_at is null and v.status = 'no_show' and v.data_visita between ini and fim),
    'a_realizar', (select count(*) from public.visitas v where v.deleted_at is null and v.status in ('aguardando_corretor', 'agendada', 'confirmada') and v.data_visita between ini and fim),
    'agenda_restante', (select count(*) from public.visitas v where v.deleted_at is null and v.status in ('aguardando_corretor', 'agendada', 'confirmada') and v.data_visita > hoje and v.data_visita <= fim),
    'media_restante', round(media_restante, 1),
    'historico', hist,
    'origens', origens);
end $$;

-- Segunda a sexta, 16:50 de Fortaleza (19:50 UTC); o envio de segunda 11h deixa de existir
select cron.alter_job((select jobid from cron.job where jobname = 'aviso-meta-visitas'), schedule := '50 19 * * 1-5');

-- O envio de hoje (15/12) foi disparado à mão logo depois de publicar a função; daqui em diante vale só o horário acima.
