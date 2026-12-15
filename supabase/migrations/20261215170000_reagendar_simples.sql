-- Reagendar simples (pedido do Ramon, 15/12):
--  1) O corretor reagenda pelo app a visita que já é dele: a nova visita já nasce Agendada com ele, e a SDR que agendou
--     e o closer são avisados na hora.
--  2) Quem agenda pode marcar "já combinei com o corretor": mesmo corretor, a visita fica Agendada sem novo SIM/NÃO.
--  3) Cliente de visita reagendada recebe "Sua visita foi remarcada" com a nova data, em vez de repetir a apresentação
--     do corretor (MSG 3). Se o corretor mudou, recebe também a passagem para o novo corretor (MSG 3B).

-- 3) Modelo da mensagem ao cliente
insert into public.message_templates (name, type, category, content, metadata, is_active, is_system, variables)
select 'Visita · Remarcada — cliente', 'whatsapp', 'visit_confirmation',
  E'*Sua visita foi remarcada!*\n\nNova data: [DATA]\nHorário: [HORÁRIO]\nLocal: Stand do empreendimento [EMPREENDIMENTO] ([ENDEREÇO])\nCorretor: [NOME DO CORRETOR]\n\nQualquer dúvida, é só chamar por aqui.',
  '{"quem": "agendador", "chave": "remarcada_cliente", "fase1": true, "ordem": 2, "destino": "cliente", "momento": "reagendada"}'::jsonb,
  true, true, '["[DATA]", "[HORÁRIO]", "[EMPREENDIMENTO]", "[ENDEREÇO]", "[NOME DO CORRETOR]"]'::jsonb
where not exists (select 1 from public.message_templates where metadata->>'chave' = 'remarcada_cliente');

-- Convite que já nasce aceito (reagendamento combinado) não dispara o aviso de "novo chamado" no celular
create or replace function private.conv_push_convite()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare uid uuid; t jsonb; prazo int;
begin
  if NEW.canal <> 'app' or NEW.resposta is not null then return NEW; end if;
  select p.user_id into uid from public.corretores co join public.profiles p on p.id = co.profile_id where co.id = NEW.corretor_id;
  select coalesce(prazo_aceite_min, 15) into prazo from public.fase1_config where id;
  t := private.chamado_texto(NEW.id, prazo);
  perform private.conv_push(array[uid], coalesce(t->>'titulo', 'Nova visita para você'), coalesce(t->>'corpo', 'Toque para aceitar'),
    '/app?convite=' || NEW.id, 'convite-' || NEW.id, t->>'imagem');
  return NEW;
end $$;

-- Núcleo do reagendamento (equipe e corretor usam o mesmo caminho)
create or replace function private.f1_reagendar(p_visita_id uuid, p_data date, p_hora time, p_corretor_id uuid, p_observacao text,
                                                p_ator uuid, p_combinado boolean, p_pelo_corretor boolean)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  cfg public.fase1_config;
  o public.visitas;
  pend public.visita_convites;
  v_corretor uuid;
  v_novo uuid;
  v_codigo text;
  v_criador uuid;
  lead_nome text;
  emp_nome text;
  uid_corretor uuid;
  avisar uuid[];
  quando text;
begin
  perform set_config('memude.fase1', '1', true);
  select * into cfg from public.fase1_config where id;
  o := private.f1_visita(p_visita_id);
  if o.status not in ('aguardando_corretor','agendada','confirmada','no_show','cancelada') then
    raise exception 'Esta visita não pode ser reagendada (status atual: %)', o.status using errcode = '22023';
  end if;
  if p_data is null or p_hora is null then raise exception 'Informe a nova data e horário' using errcode = '22023'; end if;
  if private.f1_inicio(p_data, p_hora) < now() - interval '5 minutes' then
    raise exception 'A nova data e horário precisam estar no futuro' using errcode = '22023';
  end if;
  if p_data = o.data_visita and p_hora = o.horario_visita and p_corretor_id is not distinct from o.corretor_id then
    raise exception 'Escolha uma data, horário ou corretor diferente' using errcode = '22023';
  end if;
  v_corretor := coalesce(p_corretor_id, o.corretor_id);
  -- "Já combinado" só vale para o mesmo corretor de uma visita que ele já tinha aceitado
  if p_combinado and (v_corretor is null or v_corretor is distinct from o.corretor_id
                      or o.status not in ('agendada', 'confirmada', 'no_show')) then
    raise exception 'Só dá para marcar como combinado mantendo o corretor que já tinha aceitado a visita' using errcode = '22023';
  end if;
  if v_corretor is not null then
    perform private.f1_validar_corretor(v_corretor, p_data, p_hora, o.id);
  end if;
  -- Quem reagenda pelo app é o corretor: a visita continua sendo da SDR que agendou
  v_criador := case when p_pelo_corretor then coalesce(o.criado_por, p_ator) else p_ator end;

  select * into pend from public.visita_convites where visita_id = o.id and resposta is null for update;
  if found then
    update public.visita_convites set resposta = 'sem_resposta', respondido_em = now() where id = pend.id;
  end if;
  update public.visit_cycles set outcome = 'rescheduled', match_status = 'closed', recovery_open = false, updated_at = now()
  where visita_id = o.id;
  perform private.f1_fechar_tarefas(o.id, array['remarcar_no_show','escalada'], 'concluida', p_ator, 'Reagendada');
  perform private.f1_fechar_tarefas(o.id, null, 'cancelada', p_ator, 'Reagendada');

  perform set_config('memude.reagendamento', '1', true);
  insert into public.visitas (lead_id, corretor_id, empreendimento_id, data_visita, horario_visita, status,
    local_nome, meeting_address, meeting_neighborhood, customer_profile, criado_por, fase1, intake_source,
    duration_minutes, buffer_minutes)
  values (o.lead_id, v_corretor, o.empreendimento_id, p_data, p_hora, 'aguardando_corretor',
    o.local_nome, o.meeting_address, o.meeting_neighborhood, o.customer_profile, v_criador, true, 'fase1_reagendamento',
    o.duration_minutes, o.buffer_minutes)
  returning id, visit_code into v_novo, v_codigo;
  perform set_config('memude.reagendamento', '', true);

  insert into public.visit_cycles (visita_id, scheduled_at, match_status, previous_visita_id, chamado_automatico, aviso_corretor)
  values (v_novo, private.f1_inicio(p_data, p_hora), 'searching', o.id,
    coalesce((select c.chamado_automatico from public.visit_cycles c where c.visita_id = o.id), false),
    coalesce((select c.aviso_corretor from public.visit_cycles c where c.visita_id = o.id), 'app'));

  update public.crm_leads set visita_id = v_novo, updated_at = now() where visita_id = o.id;

  if o.status = 'cancelada' then
    perform private.f1_evento(o.id, 'f1_remarcada_depois_de_cancelada', jsonb_build_object('nova_visita_id', v_novo,
      'nova_data', p_data, 'novo_horario', p_hora, 'observacao', p_observacao), p_ator);
  else
    perform private.f1_status(o.id, 'reagendada', p_ator, p_observacao,
      jsonb_build_object('nova_visita_id', v_novo, 'nova_data', p_data, 'novo_horario', p_hora,
        'via', case when p_pelo_corretor then 'app_corretor' else 'connect' end));
  end if;
  perform private.f1_evento(v_novo, 'f1_criada', jsonb_build_object('para', 'aguardando_corretor',
    'data', p_data, 'hora', p_hora, 'reagendamento_de', o.id, 'observacao', p_observacao), p_ator);

  select nome into lead_nome from public.leads where id = o.lead_id;
  select nome into emp_nome from public.empreendimentos where id = o.empreendimento_id;
  quando := to_char(p_data, 'DD/MM') || ' às ' || to_char(p_hora, 'HH24:MI');

  if p_combinado then
    -- Mesmo corretor, já combinado: a nova visita nasce Agendada, sem novo SIM/NÃO
    insert into public.visita_convites (visita_id, corretor_id, criado_por, motivo_sugestao, resposta, respondido_em)
    values (v_novo, v_corretor, p_ator, 'Reagendamento combinado', 'aceitou', now());
    update public.visit_cycles set match_status = 'accepted', broker_confirmed = true, updated_at = now() where visita_id = v_novo;
    -- Sem o aviso genérico "fulano aceitou a visita": quem precisa saber recebe o aviso de remarcação abaixo
    perform set_config('memude.reagendado_combinado', '1', true);
    perform private.f1_status(v_novo, 'agendada', p_ator,
      case when p_pelo_corretor then 'Reagendada pelo corretor no app' else 'Reagendada já combinada com o corretor' end,
      jsonb_build_object('corretor_id', v_corretor, 'corretor', private.f1_nome_corretor(v_corretor), 'resposta', 'aceitou',
        'via', case when p_pelo_corretor then 'app' else 'reagendamento' end));
    perform set_config('memude.reagendado_combinado', '', true);
    perform private.f1_tarefas_confirmacao(v_novo);

    select p.user_id into uid_corretor from public.corretores co join public.profiles p on p.id = co.profile_id where co.id = v_corretor;
    if p_pelo_corretor then
      -- Avisa na hora a SDR que agendou e o closer
      avisar := array(select distinct u from unnest(array[private.f1_dono_agendamento(o.criado_por), cfg.closer_user_id]) u
                      where u is not null and u is distinct from p_ator);
      perform private.notificar(avisar, 'new_visit',
        'Visita remarcada pelo corretor · ' || coalesce(split_part(btrim(lead_nome), ' ', 1), 'Cliente'),
        coalesce(private.f1_nome_corretor(v_corretor), 'O corretor') || ' remarcou para ' || quando || ' · '
          || coalesce(replace(replace(emp_nome, '&#038;', '&'), '&amp;', '&'), 'Empreendimento')
          || coalesce('. Motivo: ' || nullif(btrim(p_observacao), ''), '') || '. O cliente recebe a nova data sozinho.',
        o.lead_id, v_novo, jsonb_build_object('tipo', 'visita_remarcada_corretor'), '/hoje?visita=' || v_novo, true);
    elsif uid_corretor is not null then
      -- A equipe reagendou já combinado: o corretor vê a nova data no app
      perform private.notificar(array[uid_corretor], 'new_visit',
        'Visita remarcada · ' || coalesce(split_part(btrim(lead_nome), ' ', 1), 'Cliente'),
        'Nova data: ' || quando || ' · ' || coalesce(replace(replace(emp_nome, '&#038;', '&'), '&amp;', '&'), 'Empreendimento') || '.',
        o.lead_id, v_novo, jsonb_build_object('tipo', 'visita_remarcada'), '/app/agenda', true);
    end if;
  elsif v_corretor is not null then
    insert into public.visita_convites (visita_id, corretor_id, criado_por, motivo_sugestao)
    values (v_novo, v_corretor, p_ator, 'Reagendamento');
    perform private.f1_evento(v_novo, 'f1_convite', jsonb_build_object('corretor_id', v_corretor,
      'corretor', private.f1_nome_corretor(v_corretor)), p_ator);
    perform private.f1_tarefa('aceite_corretor', 'Aguardando aceite do corretor (reagendamento) — ' || lead_nome,
      v_novo, o.lead_id, p_ator, now(), now() + make_interval(mins => cfg.prazo_aceite_min));
  elsif exists (select 1 from public.visit_cycles c where c.visita_id = v_novo and c.chamado_automatico) then
    perform private.chamado_proximo(v_novo, p_ator);
  else
    perform private.f1_tarefa('aceite_corretor', 'Escolha o corretor (reagendamento) — ' || lead_nome,
      v_novo, o.lead_id, p_ator, now(), now());
  end if;
  return jsonb_build_object('visita_id', v_novo, 'visit_code', v_codigo, 'visita_original_id', o.id,
    'status', case when p_combinado then 'agendada' else 'aguardando_corretor' end);
end $$;

revoke all on function private.f1_reagendar(uuid, date, time, uuid, text, uuid, boolean, boolean) from public, anon, authenticated;

-- Aviso "aceitou a visita" não sai no reagendamento já combinado
create or replace function private.visita_aceita_notificar()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare cliente text; corretor text; cfg public.fase1_config;
begin
  if coalesce(current_setting('memude.reagendado_combinado', true), '') = '1' then return NEW; end if;
  if OLD.status = 'aguardando_corretor' and NEW.status = 'agendada' and NEW.corretor_id is not null then
    select * into cfg from public.fase1_config where id;
    select nome into cliente from public.leads where id = NEW.lead_id;
    corretor := private.f1_nome_corretor(NEW.corretor_id);
    perform private.notificar(array[NEW.criado_por, cfg.closer_user_id], 'visit_confirmed',
      coalesce(corretor, 'Corretor') || ' aceitou a visita',
      coalesce(cliente, 'Cliente') || ' · ' || to_char(NEW.data_visita, 'DD/MM') || ' às ' || to_char(NEW.horario_visita, 'HH24:MI'),
      NEW.lead_id, NEW.id, jsonb_build_object('corretor', corretor, 'cliente', cliente), '/hoje?visita=' || NEW.id, false);
  end if;
  return NEW;
exception when others then
  raise warning 'aviso de aceite não registrado: %', sqlerrm;
  return NEW;
end $$;

-- Equipe: o mesmo de antes, com a opção "já combinei com o corretor"
drop function if exists public.visita_reagendar(uuid, date, time, uuid, text);
create function public.visita_reagendar(p_visita_id uuid, p_data date, p_hora time, p_corretor_id uuid default null,
                                        p_observacao text default null, p_combinado boolean default false)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare ator uuid := private.f1_exigir_comercial();
begin
  return private.f1_reagendar(p_visita_id, p_data, p_hora, p_corretor_id, p_observacao, ator, coalesce(p_combinado, false), false);
end $$;
revoke all on function public.visita_reagendar(uuid, date, time, uuid, text, boolean) from public, anon;
grant execute on function public.visita_reagendar(uuid, date, time, uuid, text, boolean) to authenticated;

-- Corretor: reagenda pelo app a visita que já é dele (aceita)
create or replace function public.corretor_reagendar_visita(p_visita uuid, p_data date, p_hora time, p_motivo text default null)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  u uuid := auth.uid();
  cid uuid := private.conv_user_corretor(u);
  v public.visitas;
begin
  if cid is null then raise exception 'Acesso do corretor não encontrado' using errcode = '42501'; end if;
  select * into v from public.visitas where id = p_visita and deleted_at is null;
  if not found or v.corretor_id is distinct from cid then raise exception 'Visita não encontrada' using errcode = 'P0002'; end if;
  if v.status not in ('agendada', 'confirmada') then
    raise exception 'Só dá para reagendar uma visita agendada. Fale com a equipe da MeMude.' using errcode = '22023';
  end if;
  return private.f1_reagendar(v.id, p_data, p_hora, cid,
    left('Remarcada pelo corretor no app' || coalesce(': ' || nullif(btrim(p_motivo), ''), ''), 500), u, true, true);
end $$;
revoke all on function public.corretor_reagendar_visita(uuid, date, time, text) from public, anon;
grant execute on function public.corretor_reagendar_visita(uuid, date, time, text) to authenticated;

-- Mensagens automáticas: visita reagendada avisa a nova data ao cliente em vez de repetir a apresentação do corretor
do $$
declare
  src text := pg_get_functiondef('private.vma_programar(uuid,text)'::regprocedure);
  antigo text := $a$    perform private.vma_agendar(v.id, 'msg3:' || v.corretor_id, 'msg3', private.vma_comercial(base), false);
    perform private.vma_agendar(v.id, 'msg3b:' || v.corretor_id, 'msg3b', private.vma_comercial(base) + interval '20 seconds', false);$a$;
  novo text := $n$    if exists (select 1 from public.visit_cycles cy where cy.visita_id = v.id and cy.previous_visita_id is not null) then
      perform private.vma_agendar(v.id, 'remarcada:' || v.corretor_id, 'remarcada_cliente', private.vma_comercial(base), false);
      if not exists (select 1 from public.visit_cycles cy join public.visitas o on o.id = cy.previous_visita_id
                      where cy.visita_id = v.id and o.corretor_id = v.corretor_id) then
        perform private.vma_agendar(v.id, 'msg3b:' || v.corretor_id, 'msg3b', private.vma_comercial(base) + interval '20 seconds', false);
      end if;
    else
      perform private.vma_agendar(v.id, 'msg3:' || v.corretor_id, 'msg3', private.vma_comercial(base), false);
      perform private.vma_agendar(v.id, 'msg3b:' || v.corretor_id, 'msg3b', private.vma_comercial(base) + interval '20 seconds', false);
    end if;$n$;
  antigo2 text := $b$and template in ('msg3', 'msg3b')
        and chave not in ('msg3:' || v.corretor_id, 'msg3b:' || v.corretor_id);$b$;
  novo2 text := $c$and template in ('msg3', 'msg3b', 'remarcada_cliente')
        and chave not in ('msg3:' || v.corretor_id, 'msg3b:' || v.corretor_id, 'remarcada:' || v.corretor_id);$c$;
begin
  if position(antigo in src) = 0 or position(antigo2 in src) = 0 then
    raise exception 'vma_programar: trecho não encontrado';
  end if;
  src := replace(replace(src, antigo, novo), antigo2, novo2);
  execute src;
end $$;

-- Passo a passo do app: mostra a mensagem de remarcação do cliente
do $$
declare
  src text := pg_get_functiondef('public.visita_guia_app(uuid)'::regprocedure);
  a1 text := $a$'realizada_cliente', 'noshow_cliente') loop$a$;
  b1 text := $b$'realizada_cliente', 'noshow_cliente', 'remarcada_cliente') loop$b$;
  a2 text := $a$and (t.chave not in ('msg3', 'msg3b') or a.chave = t.chave || ':' || v.corretor_id)$a$;
  b2 text := $b$and (t.chave not in ('msg3', 'msg3b', 'remarcada_cliente')
            or a.chave = case t.chave when 'remarcada_cliente' then 'remarcada' else t.chave end || ':' || v.corretor_id)$b$;
begin
  if position(a1 in src) = 0 or position(a2 in src) = 0 then raise exception 'visita_guia_app: trecho não encontrado'; end if;
  execute replace(replace(src, a1, b1), a2, b2);
end $$;
