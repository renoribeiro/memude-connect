-- Roleta de visitas (rating do corretor), pedido do Ramon em 03/12/2026:
-- * mantém a aderência ao perfil como critério principal;
-- * novo critério "Construtoras": quanto mais construtoras o corretor já atendeu, mais aderente;
-- * "Nota do cliente" passa a vir das avaliações 0–5 que o cliente dá no link /avaliar (sem avaliação = 5);
-- * novo critério "Menos visitas": quem recebeu menos visitas nos últimos 30 dias sobe (democratiza a roleta);
-- * alerta ao corretor a cada 7 visitas realizadas sem venda.
-- O chamado automático continua como está (botão liga/desliga nos Ajustes).

-- 1) Pesos -------------------------------------------------------------------------------------------------
alter table public.fase1_config drop constraint if exists fase1_config_pesos_check;
do $$
declare c text;
begin
  for c in select conname from pg_constraint
           where conrelid = 'public.fase1_config'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%pesos%'
  loop
    execute format('alter table public.fase1_config drop constraint %I', c);
  end loop;
end $$;

update public.fase1_config
   set pesos = '{"aderencia":30,"conversao":25,"nota":15,"construtoras":10,"aceite":10,"equilibrio":10}'::jsonb
 where id;
alter table public.fase1_config
  alter column pesos set default '{"aderencia":30,"conversao":25,"nota":15,"construtoras":10,"aceite":10,"equilibrio":10}'::jsonb;

alter table public.fase1_config add constraint fase1_config_pesos_check check (
  coalesce((pesos ->> 'conversao')::numeric, 0)
  + coalesce((pesos ->> 'aderencia')::numeric, 0)
  + coalesce((pesos ->> 'aceite')::numeric, 0)
  + coalesce((pesos ->> 'nota')::numeric, 0)
  + coalesce((pesos ->> 'construtoras')::numeric, 0)
  + coalesce((pesos ->> 'equilibrio')::numeric, 0) = 100
  and coalesce((pesos ->> 'conversao')::numeric, 0) >= 0
  and coalesce((pesos ->> 'aderencia')::numeric, 0) >= 0
  and coalesce((pesos ->> 'aceite')::numeric, 0) >= 0
  and coalesce((pesos ->> 'nota')::numeric, 0) >= 0
  and coalesce((pesos ->> 'construtoras')::numeric, 0) >= 0
  and coalesce((pesos ->> 'equilibrio')::numeric, 0) >= 0
);

-- 2) Rating ------------------------------------------------------------------------------------------------
-- Mesmas colunas de antes (quem usa: corretores_sugeridos, corretores_ranking, chamado_escolher e o cron de métricas).
create or replace function private.f1_rating(p_empreendimento uuid default null::uuid)
returns table(corretor_id uuid, nome text, whatsapp text, score numeric, conversao numeric, aderencia numeric, aceite numeric,
              nota numeric, realizadas integer, vendas integer, motivo text, detalhe jsonb)
language plpgsql stable security definer set search_path to '' as $function$
declare
  cfg public.fase1_config;
  w_conv numeric; w_ader numeric; w_ace numeric; w_nota numeric; w_cons numeric; w_equi numeric;
  v_emp_nome text; v_construtora uuid; v_construtora_nome text;
  v_bairro uuid; v_bairro_nome text; v_vmin numeric; v_vmax numeric;
begin
  select * into cfg from public.fase1_config where id;
  w_conv := coalesce((cfg.pesos->>'conversao')::numeric, 0);
  w_ader := coalesce((cfg.pesos->>'aderencia')::numeric, 0);
  w_ace  := coalesce((cfg.pesos->>'aceite')::numeric, 0);
  w_nota := coalesce((cfg.pesos->>'nota')::numeric, 0);
  w_cons := coalesce((cfg.pesos->>'construtoras')::numeric, 0);
  w_equi := coalesce((cfg.pesos->>'equilibrio')::numeric, 0);

  if p_empreendimento is not null then
    select e.nome, e.construtora_id, co.nome, e.bairro_id, b.nome, e.valor_min, e.valor_max
      into v_emp_nome, v_construtora, v_construtora_nome, v_bairro, v_bairro_nome, v_vmin, v_vmax
    from public.empreendimentos e
    left join public.construtoras co on co.id = e.construtora_id
    left join public.bairros b on b.id = e.bairro_id
    where e.id = p_empreendimento;
  end if;

  return query
  with realizadas as (
    select v.corretor_id as cid, v.empreendimento_id as eid, v.lead_id as lid
    from public.visitas v
    left join public.visit_cycles cy on cy.visita_id = v.id
    where v.deleted_at is null and v.corretor_id is not null
      and (v.status = 'realizada' or cy.outcome = 'held')
  ),
  vendas_ok as (
    select s.corretor_id as cid, s.empreendimento_id as eid, s.valor_imovel, s.lead_id as lid
    from public.vendas s
    where s.corretor_id is not null and coalesce(s.status::text, '') not in ('cancelada','cancelado')
  ),
  convertidas as (
    select distinct s.cid, s.lid from vendas_ok s
    where exists (select 1 from realizadas r where r.cid = s.cid and r.lid = s.lid)
  ),
  respostas as (
    select x.corretor_id as cid, (x.resposta = 'aceitou') as aceitou
    from public.visita_convites x where x.resposta in ('aceitou','recusou')
    union all
    select m.corretor_id, (m.status = 'accepted')
    from public.visit_match_attempts m where m.status in ('accepted','declined')
  ),
  -- Avaliação que o próprio cliente deu (0 a 5) no link enviado depois da visita.
  avaliacoes as (
    select a.corretor_id as cid, a.nota from public.visita_avaliacoes a
    where a.respondida_em is not null and a.nota is not null and a.corretor_id is not null
  ),
  -- Construtoras que o corretor já atendeu de fato (visitas realizadas e vendas). O cadastro do perfil
  -- (corretor_construtoras) marca todas para todo mundo, então só conta na aderência, como antes.
  construtoras_atendidas as (
    select r.cid, e.construtora_id as kid from realizadas r join public.empreendimentos e on e.id = r.eid where e.construtora_id is not null
    union
    select s.cid, e.construtora_id from vendas_ok s join public.empreendimentos e on e.id = s.eid where e.construtora_id is not null
  ),
  -- Visitas recebidas nos últimos 30 dias (e as já marcadas para frente), para equilibrar a roleta.
  recentes as (
    select v.corretor_id as cid, count(*)::int as n
    from public.visitas v
    where v.deleted_at is null and v.corretor_id is not null
      and v.status not in ('cancelada', 'reagendada', 'aguardando_corretor')
      and v.data_visita between current_date - 30 and current_date + 30
    group by v.corretor_id
  ),
  glob as (
    select
      (select case when count(*) > 0 then least((select count(*) from convertidas)::numeric / count(*), 1) end from realizadas) as conv,
      (select avg(case when aceitou then 1.0 else 0.0 end) from respostas) as ace
  ),
  base0 as (
    select c.id,
      btrim(coalesce(p.first_name,'') || ' ' || coalesce(p.last_name,'')) as nome,
      c.whatsapp,
      (select count(*) from realizadas r where r.cid = c.id)::int as n_real,
      (select count(*) from vendas_ok s where s.cid = c.id)::int as n_vendas,
      (select count(*) from convertidas s where s.cid = c.id)::int as n_conv,
      (select count(*) from respostas x where x.cid = c.id and x.aceitou)::int as n_ace,
      (select count(*) from respostas x where x.cid = c.id and not x.aceitou)::int as n_rec,
      (select avg(a.nota) from avaliacoes a where a.cid = c.id) as media_nota,
      (select count(*) from avaliacoes a where a.cid = c.id)::int as n_aval,
      (select count(distinct k.kid) from construtoras_atendidas k where k.cid = c.id)::int as n_cons,
      coalesce((select rc.n from recentes rc where rc.cid = c.id), 0) as n_recentes,
      (select count(*) from vendas_ok s where s.cid = c.id and s.eid = p_empreendimento)::int as vendas_emp,
      (select count(*) from realizadas r where r.cid = c.id and r.eid = p_empreendimento)::int as real_emp,
      (v_construtora is not null and (
        exists (select 1 from construtoras_atendidas k where k.cid = c.id and k.kid = v_construtora)
        or exists (select 1 from public.corretor_construtoras cc where cc.corretor_id = c.id and cc.construtora_id = v_construtora)))
        as mesma_construtora,
      (v_bairro is not null and exists (select 1 from public.corretor_bairros cb where cb.corretor_id = c.id and cb.bairro_id = v_bairro)) as mesmo_bairro,
      ((v_vmin is not null or v_vmax is not null) and (
        exists (select 1 from vendas_ok s where s.cid = c.id and s.valor_imovel
                between coalesce(v_vmin, v_vmax) * 0.85 and coalesce(v_vmax, v_vmin) * 1.15)
        or exists (select 1 from realizadas r join public.empreendimentos e on e.id = r.eid where r.cid = c.id
                   and e.valor_min <= coalesce(v_vmax, v_vmin) * 1.15 and e.valor_max >= coalesce(v_vmin, v_vmax) * 0.85)
      )) as mesma_faixa
    from public.corretores c
    join public.profiles p on p.id = c.profile_id
    where c.deleted_at is null and c.status = 'ativo' and c.sugerir_em_visitas
  ),
  base as (
    select b.*, max(b.n_cons) over () as max_cons, max(b.n_recentes) over () as max_recentes from base0 b
  ),
  crit as (
    select b.*,
      (b.n_real >= greatest(cfg.min_visitas_historico, 1)) as historico_proprio,
      case when b.n_real >= greatest(cfg.min_visitas_historico, 1)
        then least(b.n_conv::numeric / b.n_real, 1) * 100 else g.conv * 100 end as v_conv,
      case when b.n_real >= greatest(cfg.min_visitas_historico, 1)
        then case when b.n_ace + b.n_rec > 0 then b.n_ace * 100.0 / (b.n_ace + b.n_rec) end
        else g.ace * 100 end as v_ace,
      -- Sem avaliação do cliente ainda: nota máxima (5).
      coalesce(b.media_nota, 5) / 5 * 100 as v_nota,
      case when b.max_cons > 0 then b.n_cons * 100.0 / b.max_cons end as v_cons,
      case when b.max_recentes > 0 then (b.max_recentes - b.n_recentes) * 100.0 / b.max_recentes else 100 end as v_equi,
      case when p_empreendimento is null then null
        when b.vendas_emp > 0 or b.real_emp > 0 then 100
        when b.mesma_construtora then 70
        when b.mesmo_bairro or b.mesma_faixa then 40
        else 0 end::numeric as v_ader
    from base b cross join glob g
  ),
  pesos as (
    select c.*,
      (case when c.v_conv is not null then w_conv else 0 end
       + case when c.v_ader is not null then w_ader else 0 end
       + case when c.v_ace is not null then w_ace else 0 end
       + case when c.v_nota is not null then w_nota else 0 end
       + case when c.v_cons is not null then w_cons else 0 end
       + case when c.v_equi is not null then w_equi else 0 end) as w_total
    from crit c
  )
  select p.id, p.nome, p.whatsapp,
    round(case when p.w_total > 0 then
      (coalesce(w_conv * p.v_conv, 0) + coalesce(w_ader * p.v_ader, 0) + coalesce(w_ace * p.v_ace, 0)
       + coalesce(w_nota * p.v_nota, 0) + coalesce(w_cons * p.v_cons, 0) + coalesce(w_equi * p.v_equi, 0)) / p.w_total end, 1),
    round(p.v_conv, 1), round(p.v_ader, 1), round(p.v_ace, 1), round(p.v_nota, 1),
    p.n_real, p.n_vendas,
    coalesce(nullif(array_to_string(array_remove(array[
      case when p_empreendimento is null then null
        when p.vendas_emp > 0 then format('%s %s no %s', p.vendas_emp, case when p.vendas_emp = 1 then 'venda' else 'vendas' end, v_emp_nome)
        when p.real_emp > 0 then format('%s %s no %s', p.real_emp, case when p.real_emp = 1 then 'visita realizada' else 'visitas realizadas' end, v_emp_nome)
        when p.mesma_construtora then format('Atua com a %s', coalesce(v_construtora_nome, 'mesma construtora'))
        when p.mesmo_bairro then format('Atende o bairro %s', coalesce(v_bairro_nome, 'do empreendimento'))
        when p.mesma_faixa then 'Já atuou nessa faixa de preço'
      end,
      case when p.n_cons > 0 then format('%s %s', p.n_cons, case when p.n_cons = 1 then 'construtora atendida' else 'construtoras atendidas' end) end,
      case when p.historico_proprio and p.n_conv > 0
        then format('Conversão %s%% (%s de %s visitas)', private.f1_num(p.v_conv), p.n_conv, p.n_real) end,
      case when p.historico_proprio and p.v_ace is not null
        then format('Aceita %s%% dos convites', private.f1_num(p.v_ace)) end,
      case when p.n_aval > 0 then format('Nota dos clientes %s/5', private.f1_num(p.media_nota, 1)) end,
      format('%s %s em 30 dias', p.n_recentes, case when p.n_recentes = 1 then 'visita' else 'visitas' end),
      case when not p.historico_proprio and p.n_vendas > 0
        then format('%s %s no total', p.n_vendas, case when p.n_vendas = 1 then 'venda' else 'vendas' end) end,
      case when not p.historico_proprio
        then 'Pouco histórico: conversão e aceite pela média geral' end
    ], null), ' · '), ''), 'Sem histórico ainda'),
    jsonb_build_object(
      'conversao', round(p.v_conv, 1), 'aderencia', round(p.v_ader, 1),
      'aceite', round(p.v_ace, 1), 'nota', round(p.v_nota, 1),
      'construtoras', round(p.v_cons, 1), 'equilibrio', round(p.v_equi, 1),
      'realizadas', p.n_real, 'vendas', p.n_vendas, 'aceites', p.n_ace, 'recusas', p.n_rec,
      'avaliacoes', p.n_aval, 'construtoras_atendidas', p.n_cons, 'visitas_30d', p.n_recentes,
      'historico_proprio', p.historico_proprio,
      'pesos_efetivos', jsonb_build_object(
        'conversao', case when p.v_conv is null or p.w_total = 0 then 0 else round(w_conv * 100 / p.w_total, 1) end,
        'aderencia', case when p.v_ader is null or p.w_total = 0 then 0 else round(w_ader * 100 / p.w_total, 1) end,
        'aceite', case when p.v_ace is null or p.w_total = 0 then 0 else round(w_ace * 100 / p.w_total, 1) end,
        'nota', case when p.v_nota is null or p.w_total = 0 then 0 else round(w_nota * 100 / p.w_total, 1) end,
        'construtoras', case when p.v_cons is null or p.w_total = 0 then 0 else round(w_cons * 100 / p.w_total, 1) end,
        'equilibrio', case when p.v_equi is null or p.w_total = 0 then 0 else round(w_equi * 100 / p.w_total, 1) end)
    )
  from pesos p;
end $function$;

-- 3) Alerta de baixa performance -----------------------------------------------------------------------------
-- A cada 7 visitas realizadas desde a última venda, o corretor recebe um aviso no app (sino + notificação).
create table if not exists public.corretor_alertas_desempenho (
  corretor_id uuid not null references public.corretores(id) on delete cascade,
  desde date not null,           -- data da última venda (ou início) que abriu a sequência
  marco integer not null,        -- 7, 14, 21...
  criado_em timestamptz not null default now(),
  primary key (corretor_id, desde, marco)
);
alter table public.corretor_alertas_desempenho enable row level security;
revoke all on table public.corretor_alertas_desempenho from anon, authenticated;

create or replace function private.corretor_alerta_desempenho(p_corretor uuid)
returns void language plpgsql security definer set search_path to '' as $$
declare
  ultima date;
  n integer;
  m integer;
  uid uuid;
begin
  if p_corretor is null then return; end if;
  select max(coalesce(s.data_venda, s.created_at::date)) into ultima
    from public.vendas s
   where s.corretor_id = p_corretor and coalesce(s.status::text, '') not in ('cancelada', 'cancelado');
  select count(*) into n
    from public.visitas v
   where v.corretor_id = p_corretor and v.deleted_at is null and v.status = 'realizada'
     and (ultima is null or v.data_visita > ultima);
  if n < 7 or n % 7 <> 0 then return; end if;
  m := n;
  insert into public.corretor_alertas_desempenho (corretor_id, desde, marco)
  values (p_corretor, coalesce(ultima, date '2000-01-01'), m)
  on conflict do nothing;
  if not found then return; end if;
  select p.user_id into uid from public.corretores c join public.profiles p on p.id = c.profile_id where c.id = p_corretor;
  perform private.notificar(array[uid], 'system_alert',
    'Atenção: ' || m || ' visitas realizadas sem venda',
    'Você fez ' || m || ' visitas desde a ' || case when ultima is null then 'sua primeira visita' else 'última venda' end
      || ' e nenhuma virou venda. Fale com o closer para revisar o atendimento e o follow-up desses clientes.',
    null, null, jsonb_build_object('tipo', 'baixa_performance', 'corretor_id', p_corretor, 'marco', m), '/app', true);
end $$;

create or replace function private.visitas_alerta_desempenho()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if new.status = 'realizada' and new.deleted_at is null and new.corretor_id is not null
     and (tg_op = 'INSERT' or old.status is distinct from 'realizada') then
    perform private.corretor_alerta_desempenho(new.corretor_id);
  end if;
  return new;
exception when others then
  raise warning 'alerta de desempenho: %', sqlerrm;
  return new;
end $$;

drop trigger if exists visitas_alerta_desempenho on public.visitas;
create trigger visitas_alerta_desempenho
  after insert or update of status on public.visitas
  for each row execute function private.visitas_alerta_desempenho();

-- Quem já está numa sequência de 7, 14... hoje não recebe aviso retroativo: o marco atual fica registrado.
insert into public.corretor_alertas_desempenho (corretor_id, desde, marco)
select c.id, coalesce(u.ultima, date '2000-01-01'), (r.n / 7) * 7
from public.corretores c
cross join lateral (
  select max(coalesce(s.data_venda, s.created_at::date)) ultima from public.vendas s
   where s.corretor_id = c.id and coalesce(s.status::text, '') not in ('cancelada', 'cancelado')) u
cross join lateral (
  select count(*)::int n from public.visitas v
   where v.corretor_id = c.id and v.deleted_at is null and v.status = 'realizada'
     and (u.ultima is null or v.data_visita > u.ultima)) r
where r.n >= 7
on conflict do nothing;
