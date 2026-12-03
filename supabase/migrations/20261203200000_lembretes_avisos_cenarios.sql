-- Lembretes de visita, aviso quando o cliente desmarca e os 5 cenários do pós-visita (pedido do Ramon, 03/12/2026).
--
-- Cliente (WhatsApp, número das Conversas):  3 dias antes (10h) · véspera (10h, pede confirmação) · 3h antes · 30 min antes
-- Corretor (notificação no app):             5 dias antes (10h) · véspera (10h) · 3h antes · 30 min antes
-- Cliente responde que não pode ir:          SDR de quem agendou e closer são avisados na hora (sino + notificação)
-- Pós-visita (corretor no app):              1 No-show · 2 Não gostou · 3 Vai comprar · 4 Desistiu e não visitou ·
--                                            5 Quer ver mais opções (continua com o corretor) + "Gostou e está pensando"
--                                            Cada um avisa a equipe: "Atenção: <cliente> voltou para a SDR <nome>
--                                            porque <corretor> marcou No-show".

-- 1) Modelos novos das mensagens ao cliente ------------------------------------------------------------------
insert into public.message_templates (name, category, type, subject, content, variables, is_active, is_system, metadata)
select 'Visita · D-3 — cliente', t.category, t.type, null,
  E'Passando para lembrar da sua visita!\n\nData: [DATA]\nHorário: [HORÁRIO]\nLocal: Stand do empreendimento [EMPREENDIMENTO] ([ENDEREÇO])\n\nSe surgir algum imprevisto, é só me avisar por aqui.',
  t.variables, true, true, t.metadata || '{"chave":"d3_cliente","momento":"d3"}'::jsonb
from public.message_templates t
where t.metadata->>'chave' = 'd2_cliente'
  and not exists (select 1 from public.message_templates x where x.metadata->>'chave' = 'd3_cliente');

insert into public.message_templates (name, category, type, subject, content, variables, is_active, is_system, metadata)
select 'Visita · 30 min antes — cliente', t.category, t.type, null,
  E'*Falta pouco para a sua visita!* Começa às [HORÁRIO].\n\nLocal: Stand do empreendimento [EMPREENDIMENTO] ([ENDEREÇO])\nCorretor: [NOME DO CORRETOR]\n\nSe precisar de algo no caminho, é só chamar por aqui.',
  '["[HORÁRIO]", "[EMPREENDIMENTO]", "[ENDEREÇO]", "[NOME DO CORRETOR]"]'::jsonb, true, true,
  (t.metadata - 'quem') || '{"chave":"m30_cliente","momento":"m30","quem":"closer"}'::jsonb
from public.message_templates t
where t.metadata->>'chave' = 'd0_cliente'
  and not exists (select 1 from public.message_templates x where x.metadata->>'chave' = 'm30_cliente');

-- Liga os lembretes ao cliente (o envio automático já está ligado desde 02/12).
update public.fase1_config
   set mensagens_auto_modelos = (select array_agg(distinct m) from unnest(
         array_remove(coalesce(mensagens_auto_modelos, '{}'), 'd2_cliente')
         || array['d3_cliente', 'd1_cliente', 'd0_cliente', 'm30_cliente']) m)
 where id;

-- 2) Quando cada lembrete ao cliente sai ----------------------------------------------------------------------
create or replace function private.vma_programar(p_visita uuid, p_evento text)
returns void language plpgsql security definer set search_path to '' as $function$
declare
  v public.visitas; cfg public.fase1_config; tz constant text := 'America/Fortaleza';
  ini timestamptz; t timestamptz; base timestamptz := now();
  lembretes constant text[] := array['d3_cliente', 'd2_cliente', 'd1_cliente', 'd0_cliente', 'm30_cliente'];
begin
  select * into cfg from public.fase1_config where id;
  select * into v from public.visitas where id = p_visita;
  if not found or not coalesce(v.fase1, false) then return; end if;
  if not exists (select 1 from public.leads l where l.id = v.lead_id and l.telefone_chave is not null and l.deleted_at is null) then return; end if;

  if v.deleted_at is not null or v.status not in ('aguardando_corretor', 'agendada', 'confirmada', 'realizada', 'no_show') then
    update public.visita_mensagens_auto set status = 'cancelada' where visita_id = v.id and status = 'agendada';
    return;
  end if;
  ini := private.f1_inicio(v.data_visita, v.horario_visita);

  if v.status in ('realizada', 'no_show') then
    update public.visita_mensagens_auto set status = 'cancelada'
      where visita_id = v.id and status = 'agendada' and template = any (lembretes);
    if p_evento = 'resultado' then
      perform private.vma_agendar(v.id, case v.status when 'realizada' then 'realizada_cliente' else 'noshow_cliente' end,
        case v.status when 'realizada' then 'realizada_cliente' else 'noshow_cliente' end,
        private.vma_comercial(greatest(now(), ini + interval '1 hour')), false);
    end if;
    return;
  end if;
  if ini <= now() then return; end if;

  if p_evento = 'criacao' and v.intake_source = 'fase1_manual' then
    perform private.vma_agendar(v.id, 'msg1', 'msg1', private.vma_comercial(base), false);
    perform private.vma_agendar(v.id, 'msg2', 'msg2', private.vma_comercial(base) + interval '20 seconds', false);
    base := base + interval '40 seconds';
  end if;

  if p_evento in ('criacao', 'aceite') and v.corretor_id is not null and v.status in ('agendada', 'confirmada') then
    update public.visita_mensagens_auto set status = 'cancelada'
      where visita_id = v.id and status = 'agendada' and template in ('msg3', 'msg3b')
        and chave not in ('msg3:' || v.corretor_id, 'msg3b:' || v.corretor_id);
    perform private.vma_agendar(v.id, 'msg3:' || v.corretor_id, 'msg3', private.vma_comercial(base), false);
    perform private.vma_agendar(v.id, 'msg3b:' || v.corretor_id, 'msg3b', private.vma_comercial(base) + interval '20 seconds', false);
  end if;

  -- O lembrete de 2 dias foi trocado pelo de 3 dias.
  update public.visita_mensagens_auto set status = 'cancelada' where visita_id = v.id and chave = 'd2_cliente' and status = 'agendada';

  -- 3 dias antes, 10h (só se a visita foi marcada com folga)
  t := ((v.data_visita - 3) + time '10:00') at time zone tz;
  if t > now() and t > v.created_at + interval '6 hours' then perform private.vma_agendar(v.id, 'd3_cliente', 'd3_cliente', t, true);
  else update public.visita_mensagens_auto set status = 'cancelada' where visita_id = v.id and chave = 'd3_cliente' and status = 'agendada'; end if;

  -- Véspera, 10h: pede a confirmação
  t := ((v.data_visita - 1) + time '10:00') at time zone tz;
  if t > now() and t > v.created_at + interval '6 hours' then perform private.vma_agendar(v.id, 'd1_cliente', 'd1_cliente', t, true);
  else update public.visita_mensagens_auto set status = 'cancelada' where visita_id = v.id and chave = 'd1_cliente' and status = 'agendada'; end if;

  -- No dia, horas antes (prazo_d0_horas_antes, padrão 3h), nunca antes das 8h
  t := greatest((v.data_visita + time '08:00') at time zone tz, ini - make_interval(hours => coalesce(cfg.prazo_d0_horas_antes, 3)));
  if t > now() and t > v.created_at + interval '2 hours' and t < ini - interval '45 minutes' then
    perform private.vma_agendar(v.id, 'd0_cliente', 'd0_cliente', t, true);
  else update public.visita_mensagens_auto set status = 'cancelada' where visita_id = v.id and chave = 'd0_cliente' and status = 'agendada'; end if;

  -- 30 minutos antes (só entre 7h e 21h)
  t := ini - interval '30 minutes';
  if t > now() and t > v.created_at + interval '1 hour'
     and (t at time zone tz)::time between time '07:00' and time '21:00' then
    perform private.vma_agendar(v.id, 'm30_cliente', 'm30_cliente', t, true);
  else update public.visita_mensagens_auto set status = 'cancelada' where visita_id = v.id and chave = 'm30_cliente' and status = 'agendada'; end if;
end $function$;

-- Lembrete que atrasou (nova tentativa) nunca sai depois do início da visita.
do $$
declare def text;
begin
  def := pg_get_functiondef('public.vma_reivindicar(integer)'::regprocedure);
  if position('m30_cliente' in def) = 0 then
    def := replace(def, $a$when r.template in ('d2_cliente', 'd1_cliente', 'd0_cliente') then$a$,
                        $a$when r.template in ('d3_cliente', 'd2_cliente', 'd1_cliente', 'd0_cliente', 'm30_cliente') then$a$);
    if position('m30_cliente' in def) = 0 then raise exception 'vma_reivindicar: trecho não encontrado'; end if;
    execute def;
  end if;
end $$;

-- Reprograma os lembretes das visitas que ainda vão acontecer.
select private.vma_programar(v.id, 'atualizacao')
from public.visitas v
where v.deleted_at is null and v.status in ('aguardando_corretor', 'agendada', 'confirmada')
  and private.f1_inicio(v.data_visita, v.horario_visita) > now();

-- 3) Lembretes ao corretor (notificação no app) -------------------------------------------------------------------
create table if not exists public.visita_lembretes_corretor (
  visita_id uuid not null references public.visitas(id) on delete cascade,
  corretor_id uuid not null, -- sem FK para corretores: criaria um 2º caminho visitas<->corretores na API
  chave text not null check (chave in ('d5', 'd1', 'h3', 'm30')),
  enviado_em timestamptz not null default now(),
  primary key (visita_id, corretor_id, chave)
);
alter table public.visita_lembretes_corretor enable row level security;
revoke all on table public.visita_lembretes_corretor from anon, authenticated;

create or replace function private.visita_lembretes_corretor_tick()
returns integer language plpgsql security definer set search_path to '' as $$
declare r record; n integer := 0; tz constant text := 'America/Fortaleza';
begin
  for r in
    with alvo as (
      select v.id, v.corretor_id, v.lead_id, v.created_at, v.online, v.local_nome,
             private.f1_inicio(v.data_visita, v.horario_visita) as ini, v.data_visita,
             l.nome as cliente, e.nome as emp, p.user_id as uid
      from public.visitas v
      join public.corretores co on co.id = v.corretor_id
      join public.profiles p on p.id = co.profile_id and p.user_id is not null
      left join public.leads l on l.id = v.lead_id
      left join public.empreendimentos e on e.id = v.empreendimento_id
      where v.deleted_at is null and v.status in ('agendada', 'confirmada')
        and v.data_visita between current_date and current_date + 6
    ),
    janelas as (
      select a.*, j.chave, j.quando
      from alvo a
      cross join lateral (values
        ('d5', ((a.data_visita - 5) + time '10:00') at time zone tz),
        ('d1', ((a.data_visita - 1) + time '10:00') at time zone tz),
        ('h3', a.ini - interval '3 hours'),
        ('m30', a.ini - interval '30 minutes')
      ) j(chave, quando)
      where j.quando <= now() and j.quando > now() - interval '2 hours' and now() < a.ini
        and a.created_at < j.quando
        -- véspera e 3h antes não repetem o de 30 min quando a visita é muito próxima
        and not (j.chave = 'h3' and a.ini - now() <= interval '45 minutes')
    )
    select * from janelas
  loop
    insert into public.visita_lembretes_corretor (visita_id, corretor_id, chave)
    values (r.id, r.corretor_id, r.chave) on conflict do nothing;
    if not found then continue; end if;
    perform private.notificar(array[r.uid], 'new_visit',
      case r.chave when 'd5' then 'Visita em 5 dias' when 'd1' then 'Visita amanhã'
                   when 'h3' then 'Visita em 3 horas' else 'Visita em 30 minutos' end
        || ' · ' || coalesce(split_part(btrim(r.cliente), ' ', 1), 'Cliente'),
      coalesce(replace(replace(r.emp, '&#038;', '&'), '&amp;', '&'), 'Empreendimento') || ' · '
        || to_char(r.ini at time zone tz, 'DD/MM "às" HH24:MI')
        || case when r.online then ' · online (Sala MeMude)' else coalesce(' · ' || nullif(r.local_nome, ''), '') end
        || case r.chave when 'd1' then '. Confirme com o cliente e veja o perfil no app.'
                        when 'm30' then '. Já está a caminho?' else '.' end,
      r.lead_id, r.id, jsonb_build_object('tipo', 'lembrete_visita', 'chave', r.chave), '/app/agenda', true);
    n := n + 1;
  end loop;
  return n;
end $$;

-- A cada 5 minutos (nunca a cada minuto) e só faz algo quando um lembrete venceu.
select cron.unschedule(jobid) from cron.job where jobname = 'lembretes-visita-corretor';
select cron.schedule('lembretes-visita-corretor', '*/5 * * * *', 'select private.visita_lembretes_corretor_tick()');

-- Visitas já marcadas: lembretes cujo horário já passou não são enviados de uma vez.
insert into public.visita_lembretes_corretor (visita_id, corretor_id, chave)
select v.id, v.corretor_id, j.chave
from public.visitas v
cross join lateral (values
  ('d5', ((v.data_visita - 5) + time '10:00') at time zone 'America/Fortaleza'),
  ('d1', ((v.data_visita - 1) + time '10:00') at time zone 'America/Fortaleza'),
  ('h3', private.f1_inicio(v.data_visita, v.horario_visita) - interval '3 hours'),
  ('m30', private.f1_inicio(v.data_visita, v.horario_visita) - interval '30 minutes')) j(chave, quando)
where v.deleted_at is null and v.corretor_id is not null and v.status in ('agendada', 'confirmada')
  and j.quando < now() - interval '10 minutes'
on conflict do nothing;

-- 4) Cliente avisa que não pode ir: SDR e closer sabem na hora -------------------------------------------------
create table if not exists public.visita_avisos_desmarcar (
  visita_id uuid not null references public.visitas(id) on delete cascade,
  mensagem_id uuid not null,
  criado_em timestamptz not null default now(),
  primary key (visita_id, mensagem_id)
);
alter table public.visita_avisos_desmarcar enable row level security;
revoke all on table public.visita_avisos_desmarcar from anon, authenticated;

create or replace function private.texto_simples(p text)
returns text language sql immutable set search_path to '' as $$
  select btrim(regexp_replace(translate(lower(coalesce(p, '')),
    'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc'), '[^a-z0-9]+', ' ', 'g'))
$$;

-- Frases de quem não vai conseguir ir (ou quer mudar a visita). Na dúvida avisa: a equipe confere.
create or replace function private.cliente_desmarcando(p_texto text)
returns boolean language sql immutable set search_path to '' as $$
  select private.texto_simples(p_texto) ~ (
    '(^| )nao (irei|iremos|posso|podemos|poderei|poderemos|consigo|conseguirei|conseguiremos|vou poder|vou conseguir|vou estar|vou mais|vamos poder|vamos conseguir|vai dar|da pra|da para|dara|estarei|tem como|tenho como|sera possivel|rola)( |$)'
    || '|desmarc|remarc|cancel|adiar|adia( |$)|imprevist|outro dia|outra data|outro horario|mudar o horario|mudar a data|trocar o horario|trocar a data'
    || '|surgiu (um|uma)|nao vai rolar|fica pra outro|fica para outro|deixa pra outro|deixa para outro'
  ) or private.texto_simples(p_texto) in ('nao', 'n', 'nao posso', 'nao vou');
$$;

create or replace function private.mensagens_aviso_desmarcar()
returns trigger language plpgsql security definer set search_path to '' as $$
declare
  conv public.conversas; v record; cfg public.fase1_config; texto text; sdr uuid; destino uuid[];
begin
  if new.direcao <> 'entrada' then return new; end if;
  texto := coalesce(nullif(new.transcricao, ''), new.texto);
  if tg_op = 'UPDATE' and coalesce(nullif(old.transcricao, ''), old.texto) is not distinct from texto then return new; end if;
  if texto is null or length(texto) > 600 or not private.cliente_desmarcando(texto) then return new; end if;
  select * into conv from public.conversas where id = new.conversa_id;
  if conv.lead_id is null then return new; end if;
  select vi.id, vi.lead_id, vi.criado_por, vi.corretor_id, private.f1_inicio(vi.data_visita, vi.horario_visita) as ini,
         l.nome as cliente, l.responsavel_id, e.nome as emp
    into v
    from public.visitas vi
    left join public.leads l on l.id = vi.lead_id
    left join public.empreendimentos e on e.id = vi.empreendimento_id
   where vi.lead_id = conv.lead_id and vi.deleted_at is null and vi.status in ('aguardando_corretor', 'agendada', 'confirmada')
     and private.f1_inicio(vi.data_visita, vi.horario_visita) between now() - interval '1 hour' and now() + interval '8 days'
   order by vi.data_visita, vi.horario_visita
   limit 1;
  if v.id is null then return new; end if;
  insert into public.visita_avisos_desmarcar (visita_id, mensagem_id) values (v.id, new.id) on conflict do nothing;
  if not found then return new; end if;
  -- Um aviso por visita a cada 2 horas (o cliente costuma mandar várias mensagens seguidas).
  if exists (select 1 from public.visita_avisos_desmarcar x where x.visita_id = v.id and x.mensagem_id <> new.id
             and x.criado_em > now() - interval '2 hours') then
    return new;
  end if;
  select * into cfg from public.fase1_config where id;
  sdr := case when private.has_role(v.criado_por, 'corretor'::public.app_role) then null else v.criado_por end;
  destino := array[cfg.closer_user_id, sdr, v.responsavel_id];
  if sdr is null and v.responsavel_id is null then destino := destino || cfg.responsaveis; end if;
  perform private.notificar(destino, 'visit_cancelled',
    'Atenção: ' || coalesce(split_part(btrim(v.cliente), ' ', 1), 'cliente') || ' pode não ir à visita',
    coalesce(v.cliente, 'O cliente') || ' respondeu sobre a visita de ' || to_char(v.ini at time zone 'America/Fortaleza', 'DD/MM "às" HH24:MI')
      || coalesce(' (' || replace(replace(v.emp, '&#038;', '&'), '&amp;', '&') || ')', '') || ': "' || left(btrim(texto), 160) || '"'
      || '. Fale com o cliente e remarque se precisar.',
    v.lead_id, v.id, jsonb_build_object('popup', true, 'tipo', 'cliente_desmarcando', 'conversa_id', conv.id), '/hoje?visita=' || v.id, true);
  return new;
exception when others then
  raise warning 'aviso de desmarcar: %', sqlerrm;
  return new;
end $$;

drop trigger if exists mensagens_aviso_desmarcar on public.mensagens;
create trigger mensagens_aviso_desmarcar
  after insert or update of transcricao on public.mensagens
  for each row execute function private.mensagens_aviso_desmarcar();

-- 5) Pós-visita: 5 cenários + avisos à equipe ------------------------------------------------------------------
alter table public.visitas drop constraint if exists visitas_resultado_cliente_check;
alter table public.visitas add constraint visitas_resultado_cliente_check
  check (resultado_cliente = any (array['vai_comprar', 'pensando', 'nao_gostou', 'quer_outros', 'desistiu']));

create or replace function public.corretor_registrar_visita(p_visita uuid, p_resultado text, p_observacao text default null::text)
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare
  u uuid := auth.uid(); cid uuid := private.conv_user_corretor(auth.uid());
  v public.visitas; cfg public.fase1_config; inicio timestamptz; closer uuid; lead_nome text; c record;
  obs text := nullif(btrim(coalesce(p_observacao, '')), ''); rotulo text; nome_corretor text;
  sdr uuid; nome_sdr text; volta_sdr boolean; titulo text; aviso text; cliente text;
begin
  if cid is null then raise exception 'Acesso do corretor não encontrado' using errcode = '42501'; end if;
  if p_resultado is null or p_resultado not in ('vai_comprar', 'pensando', 'nao_gostou', 'quer_outros', 'no_show', 'desistiu') then
    raise exception 'Escolha como foi a visita' using errcode = '22023';
  end if;
  if obs is null or length(obs) < 10 then
    raise exception 'Conte para o closer como foi a visita (pelo menos uma frase)' using errcode = '22023';
  end if;
  if length(coalesce(obs, '')) > 1000 then raise exception 'Comentário muito longo (até 1000 caracteres)' using errcode = '22023'; end if;
  perform set_config('memude.fase1', '1', true);
  select * into cfg from public.fase1_config where id;
  select * into v from public.visitas where id = p_visita and deleted_at is null for update;
  if not found or v.corretor_id is distinct from cid then raise exception 'Visita não encontrada' using errcode = 'P0002'; end if;
  if v.status not in ('agendada', 'confirmada', 'realizada') then
    raise exception 'Esta visita não está mais em aberto' using errcode = '22023';
  end if;
  if p_resultado in ('no_show', 'desistiu') and v.status = 'realizada' then
    raise exception 'Esta visita já foi registrada como realizada' using errcode = '22023';
  end if;
  inicio := private.f1_inicio(v.data_visita, v.horario_visita);
  if p_resultado <> 'desistiu' and now() < inicio - interval '30 minutes' then
    raise exception 'A visita ainda não aconteceu' using errcode = '22023';
  end if;
  closer := coalesce(cfg.closer_user_id, v.criado_por);
  select nome into lead_nome from public.leads where id = v.lead_id;
  cliente := coalesce(nullif(btrim(lead_nome), ''), 'Cliente');
  nome_corretor := coalesce(private.f1_nome_corretor(cid), 'O corretor');
  -- SDR que recebe o cliente de volta: quem agendou (se for da equipe), senão a fila da SDR.
  sdr := case when v.criado_por is not null and not private.has_role(v.criado_por, 'corretor'::public.app_role) then v.criado_por end;
  nome_sdr := coalesce(split_part(private.conv_nome_usuario(sdr), ' ', 1), 'da equipe');
  volta_sdr := p_resultado in ('no_show', 'nao_gostou', 'desistiu');

  if p_resultado = 'no_show' then
    update public.visit_cycles set outcome = 'not_held', match_status = 'closed', attendance_overdue = false,
      confirmation_overdue = false, recovery_open = false, updated_at = now() where visita_id = v.id;
    update public.visitas set no_show_em = now(), feedback_corretor = coalesce(obs, feedback_corretor) where id = v.id;
    perform private.f1_status(v.id, 'no_show', u, coalesce(obs, 'Corretor informou no app'));
    perform private.f1_fechar_tarefas(v.id, array['registrar_resultado', 'confirmacao_d0'], 'concluida', u, 'No-show (corretor no app)');
    perform private.f1_fechar_tarefas(v.id, null, 'cancelada', u, 'No-show');
    perform private.f1_tarefa('remarcar_no_show', 'Remarcar no-show — ' || cliente, v.id, v.lead_id, coalesce(sdr, closer),
      now(), now() + make_interval(hours => cfg.prazo_remarcar_horas));
    rotulo := 'No-show (não compareceu)';
  elsif p_resultado = 'desistiu' then
    update public.visita_convites set resposta = 'sem_resposta', respondido_em = now() where visita_id = v.id and resposta is null;
    update public.visit_cycles set outcome = 'withdrawn', match_status = 'closed', recovery_open = false,
      reason = left(obs, 1000), updated_at = now() where visita_id = v.id;
    update public.visitas set motivo_cancelamento = left('Cliente desistiu: ' || obs, 1000), resultado_cliente = 'desistiu',
      feedback_corretor = coalesce(obs, feedback_corretor) where id = v.id;
    perform private.f1_status(v.id, 'cancelada', u, left('Cliente desistiu e não visitou: ' || obs, 1000));
    perform private.f1_fechar_tarefas(v.id, null, 'cancelada', u, 'Cliente desistiu (corretor no app)');
    rotulo := 'Desistiu e não visitou';
  else
    if v.status <> 'realizada' then
      update public.visit_cycles set outcome = 'held', match_status = 'closed', attendance_overdue = false,
        confirmation_overdue = false, recovery_open = false, updated_at = now() where visita_id = v.id;
      perform private.f1_status(v.id, 'realizada', u, 'Corretor informou no app');
      perform private.f1_fechar_tarefas(v.id, array['registrar_resultado', 'confirmacao_d0'], 'concluida', u, 'Visita realizada (corretor no app)');
      perform private.f1_fechar_tarefas(v.id, null, 'cancelada', u, 'Visita realizada');
      perform private.f1_tarefa('proximo_passo', 'Definir próximo passo — ' || cliente, v.id, v.lead_id, closer,
        now(), greatest(inicio + make_interval(hours => cfg.prazo_proximo_passo_horas), now() + interval '1 hour'));
      update public.leads set status = 'visita_realizada'::public.lead_status where id = v.lead_id;
    end if;
    update public.visitas set resultado_cliente = p_resultado, interesse = p_resultado in ('vai_comprar', 'pensando'),
      feedback_corretor = coalesce(obs, feedback_corretor) where id = v.id;
    rotulo := case p_resultado when 'vai_comprar' then 'Visitou e vai comprar' when 'pensando' then 'Gostou e está pensando'
      when 'nao_gostou' then 'Visitou e não gostou' else 'Visitou e quer ver mais opções' end;
  end if;
  perform private.f1_evento(v.id, 'f1_resultado_corretor', jsonb_build_object('resultado', p_resultado, 'rotulo', rotulo, 'observacao', obs), u);

  for c in select id from public.conversas where lead_id = v.lead_id loop
    insert into public.mensagens (conversa_id, direcao, tipo, texto, autor_id, autor_nome, origem, status)
    values (c.id, 'nota', 'texto', left('Visita de ' || to_char(v.data_visita, 'DD/MM') || ': ' || rotulo || coalesce('. ' || obs, ''), 4000),
      u, private.conv_nome_usuario(u), 'app', 'recebida');
    if volta_sdr then
      perform private.conv_trocar_dono(c.id, sdr, 'sdr', 'Depois da visita: ' || rotulo, u);
      update public.conversas set etapa = 'em_atendimento', arquivada = false where id = c.id;
    elsif p_resultado = 'vai_comprar' then
      insert into public.conv_alertas (tipo, conversa_id, lead_id, responsavel_id, titulo, detalhe)
      values ('sinal_compra', c.id, v.lead_id, closer, left(cliente || ' visitou e quer comprar', 160),
        left('Corretor ' || nome_corretor || coalesce(': ' || obs, ''), 400))
      on conflict do nothing;
    end if;
  end loop;
  -- O que o corretor contou é a verdade: não há retorno do cliente a registrar
  perform private.f1_fechar_tarefas(v.id, array['retorno'], 'concluida', u, 'Retorno do corretor no app');

  titulo := case
    when volta_sdr then 'Atenção: ' || cliente || ' voltou para a SDR ' || nome_sdr
    when p_resultado = 'vai_comprar' then 'Atenção: ' || cliente || ' vai comprar'
    when p_resultado = 'quer_outros' then 'Atenção: ' || cliente || ' quer ver mais opções'
    else 'Atenção: ' || cliente || ' gostou e está pensando' end;
  aviso := case
    when volta_sdr then cliente || ' voltou para a SDR ' || nome_sdr || ' pois ' || nome_corretor || ' marcou "' || rotulo || '"'
    when p_resultado = 'vai_comprar' then nome_corretor || ' marcou "' || rotulo || '". Closer, acompanhe a documentação'
    else nome_corretor || ' marcou "' || rotulo || '" e segue com o cliente' end
    || '. ' || obs;
  perform private.notificar(array[closer, v.criado_por, sdr],
    case when p_resultado in ('no_show', 'desistiu') then 'visit_cancelled' else 'visit_completed' end,
    titulo, aviso, v.lead_id, v.id,
    jsonb_build_object('popup', true, 'resultado', p_resultado, 'rotulo', rotulo, 'feedback', obs, 'corretor', nome_corretor,
      'cliente', lead_nome, 'sdr', case when volta_sdr then nome_sdr end,
      'empreendimento', (select e.nome from public.empreendimentos e where e.id = v.empreendimento_id),
      'data', to_char(v.data_visita, 'DD/MM') || ' ' || to_char(v.horario_visita, 'HH24:MI')),
    '/hoje?visita=' || v.id);
  return jsonb_build_object('visita_id', v.id, 'resultado', p_resultado, 'volta_para_sdr', volta_sdr);
end $function$;
