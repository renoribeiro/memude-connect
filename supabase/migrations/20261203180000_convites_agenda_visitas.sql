-- Convites de agenda das visitas: toda visita marcada no Connect gera um convite (.ics por e-mail) para os
-- convidados fixos da equipe (Lucas e Ramon), que cai no Google Agenda deles. Mudou data, hora, corretor ou local:
-- o mesmo evento é atualizado. Cancelou, remarcou ou apagou: o evento é cancelado.
-- A lista fica em fase1_config.agenda_convidados.

alter table public.fase1_config
  add column if not exists agenda_convidados text[] not null
    default array['lucasmoura.realestate@gmail.com', 'ramontoso11@gmail.com'];

create table if not exists public.visita_agenda_convites (
  visita_id uuid primary key references public.visitas(id) on delete cascade,
  sequencia integer not null default 0,
  metodo text check (metodo in ('REQUEST', 'CANCEL')),
  assinatura text,
  convidados text[],
  enviado_em timestamptz,
  erro text,
  atualizado_em timestamptz not null default now()
);
alter table public.visita_agenda_convites enable row level security;
revoke all on table public.visita_agenda_convites from anon, authenticated;

-- Decide o que mandar (convite novo, atualização, cancelamento ou nada) e reserva a vez, com a linha travada.
create or replace function public.agenda_convite_preparar(p_visita uuid)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  cfg public.fase1_config;
  v record;
  reg public.visita_agenda_convites;
  ativo boolean;
  inicio timestamptz;
  v_ass text;
  v_convidados text[];
  v_metodo text;
  v_seq integer;
begin
  if (select auth.role()) <> 'service_role' then
    raise exception 'Acesso restrito ao servidor' using errcode = '42501';
  end if;
  select * into cfg from public.fase1_config where id;
  select array_agg(distinct lower(btrim(e))) into v_convidados
    from unnest(coalesce(cfg.agenda_convidados, '{}')) e where btrim(e) ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$';
  if coalesce(cardinality(v_convidados), 0) = 0 then return null; end if;

  select vi.id, vi.data_visita, vi.horario_visita, vi.status, vi.deleted_at, vi.online, vi.local_nome, vi.meeting_address,
         vi.customer_profile, vi.corretor_id,
         l.nome cliente, coalesce(nullif(l.telefone_exibicao, ''), l.telefone) telefone,
         e.nome empreendimento, e.endereco,
         -- Enquanto espera o aceite, o corretor gravado na visita é só o convidado da vez: não entra no convite.
         case when vi.status <> 'aguardando_corretor' then nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), '') end corretor
    into v
    from public.visitas vi
    left join public.leads l on l.id = vi.lead_id
    left join public.empreendimentos e on e.id = vi.empreendimento_id
    left join public.corretores co on co.id = vi.corretor_id
    left join public.profiles p on p.id = co.profile_id
   where vi.id = p_visita;
  if not found or v.data_visita is null or v.horario_visita is null then return null; end if;

  inicio := private.f1_inicio(v.data_visita, v.horario_visita);
  ativo := v.deleted_at is null and v.status in ('aguardando_corretor', 'agendada', 'confirmada', 'realizada', 'no_show');

  insert into public.visita_agenda_convites (visita_id) values (p_visita) on conflict (visita_id) do nothing;
  select * into reg from public.visita_agenda_convites where visita_id = p_visita for update;

  if not ativo then
    -- Só cancela o que já foi convidado (um convite que falhou também é cancelado: não faz mal).
    if reg.metodo is distinct from 'REQUEST' then return null; end if;
    v_metodo := 'CANCEL';
    v_ass := 'cancelada';
  else
    if inicio < now() then return null; end if;            -- nada de convite para visita que já passou
    v_ass := md5(concat_ws('|', inicio, v.corretor, v.cliente, v.empreendimento,
                         v.local_nome, v.meeting_address, v.online, array_to_string(v_convidados, ',')));
    if reg.metodo = 'REQUEST' and reg.assinatura = v_ass then return null; end if;
    v_metodo := 'REQUEST';
  end if;

  v_seq := case when reg.metodo is null then 0 else reg.sequencia + 1 end;
  update public.visita_agenda_convites c
     set sequencia = v_seq, metodo = v_metodo, assinatura = v_ass, convidados = v_convidados,
         enviado_em = null, erro = null, atualizado_em = now()
   where c.visita_id = p_visita;

  return jsonb_build_object(
    'visita_id', v.id,
    'metodo', v_metodo,
    'sequencia', v_seq,
    'convidados', to_jsonb(v_convidados),
    'inicio', inicio,
    'minutos', 60,
    'aguardando_corretor', v.status = 'aguardando_corretor',
    'online', coalesce(v.online, false),
    'cliente', v.cliente,
    'telefone', v.telefone,
    'empreendimento', v.empreendimento,
    'endereco', coalesce(nullif(v.meeting_address, ''), nullif(v.endereco, '')),
    'ponto_encontro', nullif(v.local_nome, ''),
    'corretor', v.corretor,
    'perfil', left(nullif(btrim(v.customer_profile), ''), 600),
    'link', 'https://core.memudecore.com.br/hoje?visita=' || v.id
  );
end $$;

-- Resultado do envio. Se falhou, a próxima mudança na visita tenta de novo.
create or replace function public.agenda_convite_concluir(p_visita uuid, p_sequencia integer, p_erro text)
returns void language plpgsql security definer set search_path to '' as $$
begin
  if (select auth.role()) <> 'service_role' then
    raise exception 'Acesso restrito ao servidor' using errcode = '42501';
  end if;
  update public.visita_agenda_convites
     set enviado_em = case when p_erro is null then now() end,
         erro = left(p_erro, 500),
         assinatura = case when p_erro is null then assinatura end,
         metodo = case when p_erro is not null and metodo = 'CANCEL' then 'REQUEST' else metodo end,
         atualizado_em = now()
   where visita_id = p_visita and sequencia = p_sequencia;
end $$;

revoke all on function public.agenda_convite_preparar(uuid) from public, anon, authenticated;
revoke all on function public.agenda_convite_concluir(uuid, integer, text) from public, anon, authenticated;
grant execute on function public.agenda_convite_preparar(uuid) to service_role;
grant execute on function public.agenda_convite_concluir(uuid, integer, text) to service_role;

-- Gatilho: só chama a função quando muda algo que aparece no convite.
create or replace function private.agenda_convite_disparar()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if tg_op = 'UPDATE' and (old.data_visita, old.horario_visita, old.status, old.corretor_id, old.empreendimento_id, old.lead_id,
                           old.local_nome, old.meeting_address, old.online, old.deleted_at)
     is not distinct from (new.data_visita, new.horario_visita, new.status, new.corretor_id, new.empreendimento_id, new.lead_id,
                           new.local_nome, new.meeting_address, new.online, new.deleted_at) then
    return new;
  end if;
  if new.data_visita is null or new.data_visita < current_date - 1 then return new; end if;
  perform net.http_post(
    url := 'https://oxybasvtphosdmlmrfnb.supabase.co/functions/v1/agenda-convites',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-internal-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'internal_function_secret')),
    body := jsonb_build_object('visita_id', new.id),
    timeout_milliseconds := 15000);
  return new;
exception when others then
  raise warning 'convite de agenda não enviado: %', sqlerrm;
  return new;
end $$;

drop trigger if exists visitas_agenda_convite on public.visitas;
create trigger visitas_agenda_convite
  after insert or update on public.visitas
  for each row execute function private.agenda_convite_disparar();
