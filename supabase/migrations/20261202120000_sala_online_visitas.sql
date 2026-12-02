-- Sala MeMude (etapa 1): visita online com sala de vídeo própria (Daily), presença e não compareceu automático.
--
-- * Visita online = o local diz "Online"/"videochamada" (mesma regra dos relatórios). A coluna online é preenchida sozinha.
-- * Cada visita online ganha dois links pessoais: um do cliente e um do corretor (/sala/<código>).
--   A sala na Daily só é criada quando alguém entra pela primeira vez (função sala-visita).
-- * A função sala-presenca (de 5 em 5 minutos, só quando há visita online em andamento) lê na Daily quem entrou e:
--     - 10 min depois do início, se o cliente não entrou: avisa o closer;
--     - 45 min depois do início: fecha a presença. Corretor entrou e cliente não → não compareceu automático.
--       Ninguém entrou → só avisa o closer (não muda a visita).
-- * Mensagens automáticas: em visita online, a linha "Local:" vira "online, por videochamada" + link da sala do cliente.

-- 1) Visita online --------------------------------------------------------------------------------------
alter table public.visitas add column if not exists online boolean not null default false;
comment on column public.visitas.online is 'Visita por videochamada na Sala MeMude (preenchida pelo local).';

create or replace function private.visita_marcar_online()
returns trigger language plpgsql set search_path to '' as $$
begin
  new.online := concat_ws(' ', new.local_nome, new.meeting_address) ~* '(online|videochamada|v[ií]deo ?chamada)';
  return new;
end $$;

drop trigger if exists visita_marcar_online on public.visitas;
create trigger visita_marcar_online before insert or update of local_nome, meeting_address on public.visitas
  for each row execute function private.visita_marcar_online();

-- 2) Sala da visita ------------------------------------------------------------------------------------
create table if not exists public.visita_sala (
  visita_id uuid primary key references public.visitas(id) on delete cascade,
  token_cliente text not null unique default encode(extensions.gen_random_bytes(18), 'hex'),
  token_corretor text not null unique default encode(extensions.gen_random_bytes(18), 'hex'),
  sala_nome text,
  sala_url text,
  sala_criada_em timestamptz,
  cliente_entrou_em timestamptz,
  corretor_entrou_em timestamptz,
  cliente_minutos integer,
  corretor_minutos integer,
  duracao_minutos integer,
  alerta_ausencia_em timestamptz,
  encerrada_em timestamptz,
  resultado_automatico text check (resultado_automatico in ('no_show', 'ninguem_entrou', 'compareceu')),
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
comment on table public.visita_sala is 'Sala de vídeo da visita online: links pessoais, sala na Daily e presença.';

alter table public.visita_sala enable row level security;
drop policy if exists "Equipe comercial vê salas" on public.visita_sala;
create policy "Equipe comercial vê salas" on public.visita_sala
  for select to authenticated using ((select private.is_comercial()));
-- Escrita só pelo servidor. O corretor pega o próprio link pela função visita_sala_links.

create or replace function private.visita_criar_sala()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if new.online and new.deleted_at is null then
    insert into public.visita_sala (visita_id) values (new.id) on conflict (visita_id) do nothing;
  end if;
  return new;
end $$;

drop trigger if exists visita_criar_sala on public.visitas;
create trigger visita_criar_sala after insert or update of local_nome, meeting_address, online, deleted_at on public.visitas
  for each row execute function private.visita_criar_sala();

-- Visitas online futuras que já existem ganham a sala (sem mexer na tabela visitas)
insert into public.visita_sala (visita_id)
select v.id from public.visitas v
 where v.deleted_at is null and v.data_visita >= current_date
   and concat_ws(' ', v.local_nome, v.meeting_address) ~* '(online|videochamada|v[ií]deo ?chamada)'
on conflict do nothing;

-- 3) Links da sala ---------------------------------------------------------------------------------------
-- Equipe comercial: link do cliente e do corretor. Corretor da visita: só o dele.
create or replace function public.visita_sala_links(p_visita uuid)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v public.visitas;
  s public.visita_sala;
  base text := 'https://core.memudecore.com.br/sala/';
  eh_corretor boolean;
begin
  select * into v from public.visitas where id = p_visita and deleted_at is null;
  if not found then raise exception 'Visita não encontrada' using errcode = 'P0002'; end if;
  if not v.online then raise exception 'Esta visita não é online' using errcode = '22023'; end if;
  eh_corretor := v.corretor_id is not distinct from private.conv_user_corretor((select auth.uid()));
  if not (select private.is_comercial()) and not eh_corretor then
    raise exception 'Sem acesso a esta visita' using errcode = '42501';
  end if;
  insert into public.visita_sala (visita_id) values (v.id) on conflict (visita_id) do nothing;
  select * into s from public.visita_sala where visita_id = v.id;
  if (select private.is_comercial()) then
    return jsonb_build_object('cliente', base || s.token_cliente, 'corretor', base || s.token_corretor,
      'cliente_entrou_em', s.cliente_entrou_em, 'corretor_entrou_em', s.corretor_entrou_em,
      'duracao_minutos', s.duracao_minutos, 'resultado_automatico', s.resultado_automatico);
  end if;
  return jsonb_build_object('corretor', base || s.token_corretor);
end $$;
revoke all on function public.visita_sala_links(uuid) from public, anon;
grant execute on function public.visita_sala_links(uuid) to authenticated;

-- 4) Funções do servidor (service role) ----------------------------------------------------------------
-- Dados da sala pelo código do link (página pública /sala/<código>)
create or replace function public.sala_por_token(p_token text)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare s public.visita_sala; v public.visitas; papel text; lead_nome text; corretor_nome text; emp record;
begin
  if (select auth.role()) <> 'service_role' then raise exception 'Acesso restrito ao servidor' using errcode = '42501'; end if;
  if p_token !~ '^[a-f0-9]{36}$' then return null; end if;
  select * into s from public.visita_sala where token_cliente = p_token;
  if found then papel := 'cliente';
  else
    select * into s from public.visita_sala where token_corretor = p_token;
    if not found then return null; end if;
    papel := 'corretor';
  end if;
  select * into v from public.visitas where id = s.visita_id;
  select nome into lead_nome from public.leads where id = v.lead_id;
  select nullif(trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), '') into corretor_nome
    from public.corretores c join public.profiles p on p.id = c.profile_id where c.id = v.corretor_id;
  select e.nome, e.imagem_url into emp from public.empreendimentos e where e.id = v.empreendimento_id;
  return jsonb_build_object(
    'visita_id', v.id, 'papel', papel, 'status', v.status, 'excluida', v.deleted_at is not null, 'online', v.online,
    'inicio', private.f1_inicio(v.data_visita, v.horario_visita),
    'cliente', split_part(btrim(coalesce(lead_nome, 'Cliente')), ' ', 1),
    'corretor', coalesce(corretor_nome, 'Corretor MeMude'),
    'empreendimento', emp.nome, 'imagem', emp.imagem_url,
    'sala_nome', s.sala_nome, 'sala_url', s.sala_url);
end $$;

create or replace function public.sala_registrar_criacao(p_visita uuid, p_nome text, p_url text)
returns void language plpgsql security definer set search_path to '' as $$
begin
  if (select auth.role()) <> 'service_role' then raise exception 'Acesso restrito ao servidor' using errcode = '42501'; end if;
  update public.visita_sala set sala_nome = p_nome, sala_url = p_url, sala_criada_em = now(), atualizado_em = now()
   where visita_id = p_visita and sala_nome is null;
end $$;

-- Visitas online que precisam de conferência de presença agora
create or replace function public.sala_pendentes()
returns table(visita_id uuid, sala_nome text, inicio timestamptz, alerta_ausencia_em timestamptz)
language sql stable security definer set search_path to '' as $$
  select s.visita_id, s.sala_nome, private.f1_inicio(v.data_visita, v.horario_visita), s.alerta_ausencia_em
    from public.visita_sala s join public.visitas v on v.id = s.visita_id
   where (select auth.role()) = 'service_role'
     and s.encerrada_em is null and v.deleted_at is null and v.online
     and v.status in ('aguardando_corretor', 'agendada', 'confirmada')
     and private.f1_inicio(v.data_visita, v.horario_visita) between now() - interval '6 hours' and now() - interval '10 minutes'
$$;

-- Para o pg_cron: só chama a função quando há o que conferir
create or replace function private.sala_tem_pendentes()
returns boolean language sql stable security definer set search_path to '' as $$
  select exists (
    select 1 from public.visita_sala s join public.visitas v on v.id = s.visita_id
     where s.encerrada_em is null and v.deleted_at is null and v.online
       and v.status in ('aguardando_corretor', 'agendada', 'confirmada')
       and private.f1_inicio(v.data_visita, v.horario_visita) between now() - interval '6 hours' and now() - interval '10 minutes')
$$;

-- Aplica o que a Daily mostrou: presença, aviso de ausência e fechamento (com não compareceu automático)
create or replace function public.sala_aplicar_presenca(p_visita uuid, p_dados jsonb, p_fechar boolean)
returns text language plpgsql security definer set search_path to '' as $$
declare
  s public.visita_sala;
  v public.visitas;
  cfg public.fase1_config;
  closer uuid;
  lead_nome text;
  cliente_em timestamptz := nullif(p_dados->>'cliente_entrou_em', '')::timestamptz;
  corretor_em timestamptz := nullif(p_dados->>'corretor_entrou_em', '')::timestamptz;
  inicio timestamptz;
  resultado text;
begin
  if (select auth.role()) <> 'service_role' then raise exception 'Acesso restrito ao servidor' using errcode = '42501'; end if;
  select * into s from public.visita_sala where visita_id = p_visita for update;
  select * into v from public.visitas where id = p_visita;
  if s.visita_id is null or v.id is null or s.encerrada_em is not null then return 'ignorada'; end if;
  select * into cfg from public.fase1_config where id;
  closer := coalesce(cfg.closer_user_id, v.criado_por);
  select nome into lead_nome from public.leads where id = v.lead_id;
  inicio := private.f1_inicio(v.data_visita, v.horario_visita);

  update public.visita_sala set
    cliente_entrou_em = coalesce(cliente_entrou_em, cliente_em),
    corretor_entrou_em = coalesce(corretor_entrou_em, corretor_em),
    cliente_minutos = coalesce(nullif(p_dados->>'cliente_minutos', '')::int, cliente_minutos),
    corretor_minutos = coalesce(nullif(p_dados->>'corretor_minutos', '')::int, corretor_minutos),
    duracao_minutos = coalesce(nullif(p_dados->>'duracao_minutos', '')::int, duracao_minutos),
    atualizado_em = now()
  where visita_id = p_visita
  returning * into s;

  -- 10 minutos depois do início e o cliente ainda não entrou
  if s.cliente_entrou_em is null and s.alerta_ausencia_em is null and now() >= inicio + interval '10 minutes' and not p_fechar then
    update public.visita_sala set alerta_ausencia_em = now() where visita_id = p_visita;
    perform private.notificar(array_remove(array[closer], null), 'system_alert',
      'Cliente não entrou na sala online',
      coalesce(lead_nome, 'O cliente') || ' ainda não entrou na visita online das ' || to_char(inicio at time zone 'America/Fortaleza', 'HH24:MI')
        || case when s.corretor_entrou_em is not null then '. O corretor já está na sala.' else '. O corretor também não entrou.' end,
      v.lead_id, v.id, jsonb_build_object('popup', true), '/hoje?visita=' || v.id, true);
    return 'alerta';
  end if;

  if not p_fechar then return 'presenca'; end if;

  resultado := case when s.cliente_entrou_em is not null then 'compareceu'
                    when s.corretor_entrou_em is not null then 'no_show'
                    else 'ninguem_entrou' end;
  update public.visita_sala set encerrada_em = now(), resultado_automatico = resultado where visita_id = p_visita;

  if resultado = 'no_show' and v.status in ('agendada', 'confirmada') then
    -- Mesmo caminho do "Não compareceu" do closer, registrado pelo sistema
    perform set_config('memude.fase1', '1', true);
    update public.visit_cycles set outcome = 'not_held', match_status = 'closed', attendance_overdue = false,
      confirmation_overdue = false, recovery_open = false, updated_at = now() where visita_id = v.id;
    update public.visitas set no_show_em = now() where id = v.id;
    perform private.f1_status(v.id, 'no_show', null, 'Automático: o corretor entrou na sala online e o cliente não entrou.');
    perform private.f1_fechar_tarefas(v.id, array['registrar_resultado','confirmacao_d0'], 'concluida', null, 'No-show (sala online)');
    perform private.f1_fechar_tarefas(v.id, null, 'cancelada', null, 'No-show (sala online)');
    perform private.f1_tarefa('remarcar_no_show', 'Remarcar no-show com o corretor — ' || coalesce(lead_nome, 'cliente'), v.id, v.lead_id, closer,
      now(), now() + make_interval(hours => cfg.prazo_remarcar_horas));
    perform private.notificar(array_remove(array[closer], null), 'visit_cancelled',
      'Não compareceu (sala online)',
      coalesce(lead_nome, 'O cliente') || ' não entrou na visita online. O corretor esperou na sala. A visita foi marcada como não compareceu.',
      v.lead_id, v.id, '{}'::jsonb, '/hoje?visita=' || v.id, true);
  elsif resultado = 'ninguem_entrou' then
    perform private.notificar(array_remove(array[closer], null), 'system_alert',
      'Ninguém entrou na sala online',
      'Nem o corretor nem ' || coalesce(lead_nome, 'o cliente') || ' entraram na visita online das '
        || to_char(inicio at time zone 'America/Fortaleza', 'HH24:MI') || '. Confira o que aconteceu.',
      v.lead_id, v.id, jsonb_build_object('popup', true), '/hoje?visita=' || v.id, true);
  end if;
  return resultado;
end $$;

revoke all on function public.sala_por_token(text) from public, anon, authenticated;
revoke all on function public.sala_registrar_criacao(uuid, text, text) from public, anon, authenticated;
revoke all on function public.sala_pendentes() from public, anon, authenticated;
revoke all on function public.sala_aplicar_presenca(uuid, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.sala_por_token(text) to service_role;
grant execute on function public.sala_registrar_criacao(uuid, text, text) to service_role;
grant execute on function public.sala_pendentes() to service_role;
grant execute on function public.sala_aplicar_presenca(uuid, jsonb, boolean) to service_role;

-- 5) Mensagens automáticas: visita online mostra o link da sala no lugar do endereço ---------------------
do $$
declare def text;
begin
  def := pg_get_functiondef('private.vma_render(text, uuid)'::regprocedure);
  if position('Link da sala' in def) = 0 then
    def := replace(def, 'declare v public.visitas;', 'declare link_sala text; v public.visitas;');
    def := replace(def, E'  t := p_conteudo;\n', E'  t := p_conteudo;\n'
      || E'  if v.online then\n'
      || E'    select ''https://core.memudecore.com.br/sala/'' || s.token_cliente into link_sala from public.visita_sala s where s.visita_id = v.id;\n'
      || E'    t := replace(t, ''estará no local combinado com antecedência para te receber'', ''vai te receber na sala online'');\n'
      || E'    t := replace(t, ''estará no local com antecedência para te receber'', ''vai te receber na sala online'');\n'
      || E'    t := replace(t, ''que atuam diretamente no local e possuem'', ''que possuem'');\n'
      || E'    t := replace(t, ''Será um prazer te receber!'', ''Será um prazer te atender!'');\n'
      || E'  end if;\n');
    def := replace(def, E'loop\n    if linha !~',
      E'loop\n    if v.online and linha ~ ''^Local:'' then\n'
      || E'      saida := saida || ''Local: online, por videochamada (não precisa instalar nada)''::text;\n'
      || E'      if link_sala is not null then saida := saida || (''Link da sala: '' || link_sala); end if;\n'
      || E'      continue;\n    end if;\n    if linha !~');
    if position('Link da sala' in def) = 0 or position('link_sala text' in def) = 0 or position('vai te receber na sala online' in def) = 0 then
      raise exception 'vma_render: trecho esperado não encontrado';
    end if;
    execute def;
  end if;
end $$;

-- 6) Conferência de presença: de 5 em 5 minutos, só quando há visita online em andamento -----------------
do $$
begin
  if exists (select 1 from cron.job where jobname = 'sala-presenca') then perform cron.unschedule('sala-presenca'); end if;
  perform cron.schedule('sala-presenca', '*/5 * * * *', $cmd$
    select net.http_post(
      url := 'https://oxybasvtphosdmlmrfnb.supabase.co/functions/v1/sala-presenca',
      headers := jsonb_build_object('Content-Type', 'application/json',
        'x-internal-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'internal_function_secret')),
      body := '{}'::jsonb, timeout_milliseconds := 60000)
    where private.sala_tem_pendentes();
  $cmd$);
end $$;
