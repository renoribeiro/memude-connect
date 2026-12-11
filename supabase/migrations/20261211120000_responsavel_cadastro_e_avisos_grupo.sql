-- 11/12/2026
-- (1) Quem cadastra o lead é o responsável por ele (Lucas Moura passa a atender leads).
-- (2) Avisos automáticos no grupo do WhatsApp (o mesmo do resumo diário):
--     · 9h: negociações paradas há 7+ dias em Visita Realizada, Documentação ou Doc Aprovada (repete a cada 7 dias;
--       uma nota nova ou a mudança de etapa zera a contagem);
--     · 10h: visitas para remarcar;
--     · segunda 11h: visitas do mês x meta (50 por mês, 2,5 por dia útil).

-- ===== Configuração =====
alter table public.fase1_config
  add column if not exists meta_visitas_mes integer not null default 50 check (meta_visitas_mes between 1 and 1000),
  add column if not exists visitas_por_dia_util numeric(5,2) not null default 2.5 check (visitas_por_dia_util > 0),
  add column if not exists dias_lead_parado integer not null default 7 check (dias_lead_parado between 1 and 60);

-- Lucas Moura passa a atender leads: entra na lista de responsáveis
update public.fase1_config
   set responsaveis = array_append(responsaveis, '4c070d6d-4d74-45a7-8bb4-8e873695b349'::uuid)
 where id and not ('4c070d6d-4d74-45a7-8bb4-8e873695b349'::uuid = any(coalesce(responsaveis, '{}')));

-- ===== (1) Responsável = quem cadastrou =====
create or replace function private.lead_responsavel_quem_cadastrou()
returns trigger language plpgsql security definer set search_path to '' as $function$
declare u uuid;
begin
  if new.created_by is not null then
    select p.user_id into u from public.profiles p where p.id = new.created_by;
    if u is not null and exists (select 1 from public.user_roles r where r.user_id = u and r.role in ('admin', 'sdr', 'closer')) then
      new.responsavel_id := u;
    end if;
  end if;
  return new;
end $function$;

drop trigger if exists leads_responsavel_quem_cadastrou on public.leads;
create trigger leads_responsavel_quem_cadastrou before insert on public.leads
  for each row execute function private.lead_responsavel_quem_cadastrou();

-- Leads já cadastrados por alguém da equipe e ainda sem responsável
update public.leads l set responsavel_id = p.user_id, updated_at = now()
  from public.profiles p
 where p.id = l.created_by and l.responsavel_id is null and l.deleted_at is null
   and exists (select 1 from public.user_roles r where r.user_id = p.user_id and r.role in ('admin', 'sdr', 'closer'));

-- ===== (2) Avisos do grupo =====
create table if not exists public.crm_avisos_parado (
  id bigint generated always as identity primary key,
  crm_lead_id uuid not null references public.crm_leads(id) on delete cascade,
  stage_id uuid not null,
  enviado_em timestamptz not null default now()
);
create index if not exists crm_avisos_parado_card on public.crm_avisos_parado (crm_lead_id, stage_id, enviado_em desc);
alter table public.crm_avisos_parado enable row level security;
revoke all on table public.crm_avisos_parado from public, anon, authenticated;
grant all on table public.crm_avisos_parado to service_role;

create table if not exists public.avisos_grupo_envios (
  id bigint generated always as identity primary key,
  aviso text not null check (aviso in ('parados', 'remarcar', 'meta')),
  referencia date not null,
  status text not null default 'enviado' check (status in ('enviado', 'erro', 'vazio')),
  itens integer not null default 0,
  erro text,
  criado_em timestamptz not null default now()
);
create unique index if not exists avisos_grupo_envios_unico on public.avisos_grupo_envios (aviso, referencia) where status in ('enviado', 'vazio');
alter table public.avisos_grupo_envios enable row level security;
revoke all on table public.avisos_grupo_envios from public, anon, authenticated;
grant all on table public.avisos_grupo_envios to service_role;
grant select on table public.avisos_grupo_envios to authenticated;
drop policy if exists avisos_grupo_envios_ler on public.avisos_grupo_envios;
create policy avisos_grupo_envios_ler on public.avisos_grupo_envios for select to authenticated using ((select private.is_comercial()));

-- Negociações paradas: card no funil principal em Visita Realizada, Documentação ou Doc Aprovada, sem mudar de etapa
-- nem receber nota há N dias. Depois de um aviso, o próximo só sai N dias depois (ou a contagem zera com nota/etapa nova).
create or replace function public.aviso_leads_parados()
returns jsonb language sql stable security definer set search_path to '' as $function$
  with cfg as (select coalesce(c.dias_lead_parado, 7) dias from public.fase1_config c where c.id),
  hoje as (select (now() at time zone 'America/Fortaleza')::date d),
  cards as (
    select c.id, c.lead_id, c.stage_id, s.nome etapa, coalesce(c.moved_at, c.created_at) entrou,
      (select max(e.criado_em) from public.lead_eventos e where e.lead_id = c.lead_id and e.tipo = 'nota') nota
    from public.crm_leads c
    join public.crm_stages s on s.id = c.stage_id
    join public.crm_pipelines p on p.id = c.pipeline_id
    where p.is_default and c.archived_at is null and c.completed_at is null
      and s.nome in ('Visita Realizada', 'Documentação', 'Doc Aprovada')),
  ref as (
    select k.*, greatest(k.entrou, coalesce(k.nota, k.entrou)) atividade from cards k),
  alvo as (
    select r.*, (select max(a.enviado_em) from public.crm_avisos_parado a
                  where a.crm_lead_id = r.id and a.stage_id = r.stage_id and a.enviado_em > r.atividade) aviso
    from ref r)
  select coalesce(jsonb_agg(jsonb_build_object(
      'crm_lead_id', a.id, 'stage_id', a.stage_id, 'etapa', a.etapa, 'cliente', l.nome,
      'parado_desde', (a.atividade at time zone 'America/Fortaleza')::date,
      'dias', (select d from hoje) - (a.atividade at time zone 'America/Fortaleza')::date,
      'ultima_nota', (a.nota at time zone 'America/Fortaleza')::date,
      'data_visita', v.data_visita, 'empreendimento', v.empreendimento, 'corretor', v.corretor,
      'responsavel', (select btrim(p.first_name) from public.profiles p where p.user_id = l.responsavel_id),
      'avisos_anteriores', (select count(*) from public.crm_avisos_parado x where x.crm_lead_id = a.id and x.stage_id = a.stage_id and x.enviado_em > a.atividade))
    order by (a.atividade) asc), '[]'::jsonb)
  from alvo a
  join public.leads l on l.id = a.lead_id and l.deleted_at is null
  left join lateral (
    select vv.data_visita, e.nome empreendimento,
      nullif(btrim(concat_ws(' ', pr.first_name, pr.last_name)), '') corretor
    from public.visitas vv
    left join public.empreendimentos e on e.id = vv.empreendimento_id
    left join public.corretores co on co.id = vv.corretor_id
    left join public.profiles pr on pr.id = co.profile_id
    where vv.lead_id = a.lead_id and vv.deleted_at is null and vv.status = 'realizada'
    order by vv.data_visita desc, vv.horario_visita desc limit 1) v on true
  where (greatest(a.atividade, coalesce(a.aviso, a.atividade)) at time zone 'America/Fortaleza')::date + (select dias from cfg)
        <= (select d from hoje)
$function$;

create or replace function public.aviso_leads_parados_registrar(p_cards uuid[])
returns integer language sql security definer set search_path to '' as $function$
  with ins as (
    insert into public.crm_avisos_parado (crm_lead_id, stage_id)
    select c.id, c.stage_id from public.crm_leads c where c.id = any(p_cards)
    returning 1)
  select count(*)::int from ins
$function$;

-- Visitas para remarcar: tarefas de remarcar pendentes + cards em "Reagendando" no funil principal sem tarefa aberta
create or replace function public.aviso_remarcar()
returns jsonb language sql stable security definer set search_path to '' as $function$
  with tarefas as (
    select t.lead_id, l.nome cliente, v.data_visita, v.status, e.nome empreendimento, coalesce(v.tentativas_remarcar, 0) tentativas,
      (select btrim(p.first_name) from public.profiles p where p.user_id = t.dono_id) com, t.vence_em, 'tarefa' origem
    from public.tarefas t
    join public.leads l on l.id = t.lead_id and l.deleted_at is null
    left join public.visitas v on v.id = t.visita_id
    left join public.empreendimentos e on e.id = v.empreendimento_id
    where t.tipo = 'remarcar_no_show' and t.status = 'pendente'),
  crm as (
    select c.lead_id, l.nome cliente, uv.data_visita, uv.status, uv.empreendimento, coalesce(uv.tentativas, 0) tentativas,
      (select btrim(p.first_name) from public.profiles p where p.user_id = l.responsavel_id) com,
      coalesce(c.moved_at, c.created_at) vence_em, 'crm' origem
    from public.crm_leads c
    join public.crm_stages s on s.id = c.stage_id and s.nome = 'Reagendando'
    join public.crm_pipelines pp on pp.id = c.pipeline_id and pp.is_default
    join public.leads l on l.id = c.lead_id and l.deleted_at is null
    left join lateral (
      select vv.data_visita, vv.status, e.nome empreendimento, vv.tentativas_remarcar tentativas from public.visitas vv
      left join public.empreendimentos e on e.id = vv.empreendimento_id
      where vv.lead_id = c.lead_id and vv.deleted_at is null order by vv.data_visita desc, vv.horario_visita desc limit 1) uv on true
    where c.archived_at is null and c.completed_at is null
      and not exists (select 1 from tarefas t where t.lead_id = c.lead_id)
      -- já tem nova visita marcada: não precisa remarcar
      and not exists (select 1 from public.visitas f where f.lead_id = c.lead_id and f.deleted_at is null
                       and f.status in ('aguardando_corretor', 'agendada', 'confirmada')))
  select coalesce(jsonb_agg(to_jsonb(x) order by x.vence_em), '[]'::jsonb) from (select * from tarefas union all select * from crm) x
$function$;

-- Visitas do mês x meta (dias úteis: segunda a sexta; feriados não são descontados)
create or replace function public.aviso_meta_visitas()
returns jsonb language sql stable security definer set search_path to '' as $function$
  with cfg as (select coalesce(c.meta_visitas_mes, 50) meta, coalesce(c.visitas_por_dia_util, 2.5) ritmo from public.fase1_config c where c.id),
  hoje as (select (now() at time zone 'America/Fortaleza')::date d),
  mes as (select date_trunc('month', (select d from hoje))::date ini,
                 (date_trunc('month', (select d from hoje)) + interval '1 month - 1 day')::date fim),
  dias as (select g::date dia from mes, generate_series(mes.ini, mes.fim, interval '1 day') g where extract(isodow from g) < 6),
  v as (select vv.status, vv.data_visita from public.visitas vv, mes
        where vv.deleted_at is null and vv.data_visita between mes.ini and mes.fim and vv.status not in ('cancelada', 'reagendada'))
  select jsonb_build_object(
    'mes', (select ini from mes), 'hoje', (select d from hoje),
    'meta', (select meta from cfg), 'ritmo', (select ritmo from cfg),
    'dias_uteis', (select count(*) from dias),
    'dias_uteis_passados', (select count(*) from dias where dia < (select d from hoje)),
    'dias_uteis_restantes', (select count(*) from dias where dia >= (select d from hoje)),
    'visitas', (select count(*) from v),
    'realizadas', (select count(*) from v where status = 'realizada'),
    'nao_compareceram', (select count(*) from v where status = 'no_show'),
    'a_realizar', (select count(*) from v where status in ('aguardando_corretor', 'agendada', 'confirmada')))
$function$;

revoke all on function public.aviso_leads_parados() from public, anon, authenticated;
revoke all on function public.aviso_leads_parados_registrar(uuid[]) from public, anon, authenticated;
revoke all on function public.aviso_remarcar() from public, anon, authenticated;
revoke all on function public.aviso_meta_visitas() from public, anon, authenticated;
grant execute on function public.aviso_leads_parados() to service_role;
grant execute on function public.aviso_leads_parados_registrar(uuid[]) to service_role;
grant execute on function public.aviso_remarcar() to service_role;
grant execute on function public.aviso_meta_visitas() to service_role;
