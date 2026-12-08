-- Dois fluxos de visita, escolhidos no chamado (Ramon, 08/12/2026):
--   * Chamado no app  → tudo como já é (sala MeMude, lembretes no app, "Como foi" pelo corretor, conversa com o corretor).
--   * Chamado manual (WhatsApp) → o corretor NÃO tem o app:
--       - sem sala MeMude: o corretor cria o Meet e manda o link ao cliente pelo WhatsApp dele (sem alerta de ausência);
--       - lembretes do corretor vão para a SDR e o Closer (eles lembram o cliente e o corretor);
--       - "Como foi a visita" é do Closer, com as mesmas 6 opções e o relato do app (mesma qualidade de informação);
--       - a conversa com o cliente fica com a SDR (o corretor fala pelo chip dele).
-- Marca do chamado manual: visit_cycles.aviso_corretor = 'whatsapp' (e visita_convites.canal = 'whatsapp').

create or replace function private.visita_manual(p_visita uuid)
returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.visit_cycles c where c.visita_id = p_visita and c.aviso_corretor = 'whatsapp');
$$;
revoke all on function private.visita_manual(uuid) from public, anon, authenticated;

-- ---------- Sala MeMude: visita manual fica fora do acompanhamento (sem alerta de ausência nem "ninguém entrou") ----------
create or replace function public.sala_pendentes()
returns table(visita_id uuid, sala_nome text, inicio timestamp with time zone, alerta_ausencia_em timestamp with time zone)
language sql stable security definer set search_path to '' as $function$
  select s.visita_id, s.sala_nome, private.f1_inicio(v.data_visita, v.horario_visita), s.alerta_ausencia_em
    from public.visita_sala s join public.visitas v on v.id = s.visita_id
   where (select auth.role()) = 'service_role'
     and s.encerrada_em is null and v.deleted_at is null and v.online
     and not private.visita_manual(v.id)
     and v.status in ('aguardando_corretor', 'agendada', 'confirmada')
     and private.f1_inicio(v.data_visita, v.horario_visita) between now() - interval '6 hours' and now() - interval '10 minutes'
$function$;

create or replace function private.sala_tem_pendentes()
returns boolean language sql stable security definer set search_path to '' as $function$
  select exists (
    select 1 from public.visita_sala s join public.visitas v on v.id = s.visita_id
     where s.encerrada_em is null and v.deleted_at is null and v.online
       and not private.visita_manual(v.id)
       and v.status in ('aguardando_corretor', 'agendada', 'confirmada')
       and private.f1_inicio(v.data_visita, v.horario_visita) between now() - interval '6 hours' and now() - interval '10 minutes')
  or exists (select 1 from public.visita_sala where processamento = 'aguardando')
  or exists (select 1 from public.visita_sala where gravacao_id is not null and gravacao_apagada_em is null
               and encerrada_em < now() - interval '90 days')
$function$;

-- ---------- Mensagens ao cliente: visita online manual não leva link da sala ----------
create or replace function private.vma_render(p_conteudo text, p_visita uuid)
returns text language plpgsql stable security definer set search_path to '' as $function$
declare link_sala text; v public.visitas; l public.leads; e public.empreendimentos; corretor text; endereco text; local text; t text; linha text;
  saida text[] := '{}'; manual boolean;
begin
  select * into v from public.visitas where id = p_visita;
  select * into l from public.leads where id = v.lead_id;
  select * into e from public.empreendimentos where id = v.empreendimento_id;
  manual := private.visita_manual(v.id);
  select nullif(trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), '') into corretor
    from public.corretores c join public.profiles p on p.id = c.profile_id where c.id = v.corretor_id;
  endereco := nullif(concat_ws(' – ', nullif(trim(v.meeting_address), ''),
    case when v.meeting_neighborhood is not null and position(lower(v.meeting_neighborhood) in lower(coalesce(v.meeting_address, ''))) = 0
      then nullif(trim(v.meeting_neighborhood), '') end), '');
  local := nullif(concat_ws(' – ', nullif(trim(v.local_nome), ''), endereco), '');
  t := p_conteudo;
  if v.online then
    if not manual then
      select 'https://core.memudecore.com.br/sala/' || s.token_cliente into link_sala from public.visita_sala s where s.visita_id = v.id;
    end if;
    t := replace(t, 'estará no local combinado com antecedência para te receber',
                    case when manual then 'vai te atender na videochamada' else 'vai te receber na sala online' end);
    t := replace(t, 'estará no local com antecedência para te receber',
                    case when manual then 'vai te atender na videochamada' else 'vai te receber na sala online' end);
    t := replace(t, 'que atuam diretamente no local e possuem', 'que possuem');
    t := replace(t, 'Será um prazer te receber!', 'Será um prazer te atender!');
  end if;
  t := replace(t, '[LINK DA AVALIAÇÃO]', coalesce((select 'https://core.memudecore.com.br/avaliar/' || a.token
    from public.visita_avaliacoes a where a.visita_id = v.id), '—'));
  t := replace(t, '[DATA]', to_char(v.data_visita, 'DD/MM/YYYY'));
  t := replace(t, '[HORÁRIO]', to_char(v.horario_visita, 'HH24:MI'));
  t := replace(t, '[LOCAL]', coalesce(local, '—'));
  t := replace(t, '[ENDEREÇO]', coalesce(endereco, '—'));
  t := replace(t, '[EMPREENDIMENTO]', coalesce(e.nome, 'empreendimento'));
  t := replace(t, '[LINK DO EMPREENDIMENTO]', coalesce('https://memude.com.br/?p=' || e.wp_post_id, '—'));
  t := replace(t, '[NOME DO CLIENTE]', coalesce(l.nome, '—'));
  t := replace(t, '[PERFIL DO CLIENTE]', coalesce(v.customer_profile, '—'));
  t := replace(t, '[NOME DO CORRETOR]', coalesce(corretor, '—'));
  t := replace(t, '[ORIGEM DO LEAD]', coalesce(l.fonte, '—'));
  t := replace(t, ' (—)', '');
  foreach linha in array string_to_array(t, E'\n') loop
    if v.online and linha ~ '^Local:' then
      if manual then
        saida := saida || 'Local: online, por videochamada. O corretor vai te enviar o link da reunião.'::text;
      else
        saida := saida || 'Local: online, por videochamada (não precisa instalar nada)'::text;
        if link_sala is not null then saida := saida || ('Link da sala: ' || link_sala); end if;
      end if;
      continue;
    end if;
    if linha !~ ':\s*—\s*$' then saida := saida || linha; end if;
  end loop;
  return array_to_string(saida, E'\n');
end $function$;

-- ---------- Lembretes: manual vai para a SDR e o Closer (para lembrarem cliente e corretor) ----------
create or replace function private.visita_lembretes_corretor_tick()
returns integer language plpgsql security definer set search_path to '' as $function$
declare r record; n integer := 0; tz constant text := 'America/Fortaleza'; cfg public.fase1_config; quando text; destino uuid[];
begin
  select * into cfg from public.fase1_config where id;
  for r in
    with alvo as (
      select v.id, v.corretor_id, v.lead_id, v.created_at, v.online, v.local_nome, v.criado_por,
             private.f1_inicio(v.data_visita, v.horario_visita) as ini, v.data_visita,
             l.nome as cliente, e.nome as emp, p.user_id as uid, private.visita_manual(v.id) as manual
      from public.visitas v
      join public.corretores co on co.id = v.corretor_id
      left join public.profiles p on p.id = co.profile_id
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
        and not (j.chave = 'h3' and a.ini - now() <= interval '45 minutes')
        and (a.manual or a.uid is not null)
    )
    select * from janelas
  loop
    insert into public.visita_lembretes_corretor (visita_id, corretor_id, chave)
    values (r.id, r.corretor_id, r.chave) on conflict do nothing;
    if not found then continue; end if;
    quando := case r.chave when 'd5' then 'Visita em 5 dias' when 'd1' then 'Visita amanhã'
                           when 'h3' then 'Visita em 3 horas' else 'Visita em 30 minutos' end;
    if r.manual then
      -- Chamado manual: o corretor não tem o app. A SDR e o Closer lembram o cliente e o corretor pelo WhatsApp.
      destino := array(select distinct x from unnest(array[r.criado_por, cfg.closer_user_id]) x where x is not null);
      perform private.notificar(destino, 'new_visit',
        'Lembrar cliente e corretor · ' || quando || ' · ' || coalesce(split_part(btrim(r.cliente), ' ', 1), 'Cliente'),
        'Chamado manual: confirme com o cliente e com ' || coalesce(private.f1_nome_corretor(r.corretor_id), 'o corretor') || '. '
          || coalesce(replace(replace(r.emp, '&#038;', '&'), '&amp;', '&'), 'Empreendimento') || ' · '
          || to_char(r.ini at time zone tz, 'DD/MM "às" HH24:MI')
          || case when r.online then ' · online (Meet do corretor)' else coalesce(' · ' || nullif(r.local_nome, ''), '') end || '.',
        r.lead_id, r.id, jsonb_build_object('tipo', 'lembrete_visita_manual', 'chave', r.chave), '/hoje?visita=' || r.id, true);
    end if;
    if r.uid is not null then
      perform private.notificar(array[r.uid], 'new_visit',
        quando || ' · ' || coalesce(split_part(btrim(r.cliente), ' ', 1), 'Cliente'),
        coalesce(replace(replace(r.emp, '&#038;', '&'), '&amp;', '&'), 'Empreendimento') || ' · '
          || to_char(r.ini at time zone tz, 'DD/MM "às" HH24:MI')
          || case when r.online then ' · online (Sala MeMude)' else coalesce(' · ' || nullif(r.local_nome, ''), '') end
          || case r.chave when 'd1' then '. Confirme com o cliente e veja o perfil no app.'
                          when 'm30' then '. Já está a caminho?' else '.' end,
        r.lead_id, r.id, jsonb_build_object('tipo', 'lembrete_visita', 'chave', r.chave), '/app/agenda', true);
    end if;
    n := n + 1;
  end loop;
  return n;
end $function$;

-- ---------- "Como foi a visita": no manual, quem preenche é o Closer ----------
create or replace function private.visitas_retorno_tick()
returns integer language plpgsql security definer set search_path to '' as $function$
declare r record; n int := 0; cfg public.fase1_config;
begin
  select * into cfg from public.fase1_config where id;
  for r in
    select v.id, v.lead_id, v.corretor_id, l.nome cliente, p.user_id uid_corretor, private.f1_inicio(v.data_visita, v.horario_visita) inicio,
      c.corretor_em retorno_cobrado_em, c.closer_em retorno_cobrado_closer_em, private.visita_manual(v.id) manual
    from public.visitas v
    join public.leads l on l.id = v.lead_id
    left join public.corretores co on co.id = v.corretor_id
    left join public.profiles p on p.id = co.profile_id
    left join public.visita_retorno_cobranca c on c.visita_id = v.id
    where v.deleted_at is null and v.corretor_id is not null and v.resultado_cliente is null
      and v.status in ('agendada', 'confirmada', 'realizada')
      and v.data_visita between current_date - 3 and current_date
      and v.data_visita >= date '2026-11-27'
      and (c.corretor_em is null or c.closer_em is null)
  loop
    if r.manual then
      -- 1 hora depois: o Closer registra; 3 horas depois, se ainda faltar, lembra de novo
      if r.inicio + interval '1 hour' <= now() and r.retorno_cobrado_em is null then
        perform private.notificar(array[cfg.closer_user_id], 'system_alert',
          'Registre como foi a visita (chamado manual)',
          'Visita com ' || coalesce(r.cliente, 'cliente') || ' · corretor ' || coalesce(private.f1_nome_corretor(r.corretor_id), '—')
            || '. Fale com o corretor e preencha "Como foi a visita" no Connect.',
          r.lead_id, r.id, jsonb_build_object('tipo', 'retorno_manual'), '/hoje?visita=' || r.id, true);
        insert into public.visita_retorno_cobranca (visita_id, corretor_em) values (r.id, now())
          on conflict (visita_id) do update set corretor_em = now();
        n := n + 1;
      end if;
      if r.inicio + interval '3 hours' <= now() and r.retorno_cobrado_closer_em is null then
        perform private.notificar(array[cfg.closer_user_id], 'system_alert',
          'Ainda falta registrar como foi a visita',
          'Visita com ' || coalesce(r.cliente, 'cliente') || ' (chamado manual).',
          r.lead_id, r.id, jsonb_build_object('tipo', 'retorno_manual_atrasado'), '/hoje?visita=' || r.id, true);
        insert into public.visita_retorno_cobranca (visita_id, closer_em) values (r.id, now())
          on conflict (visita_id) do update set closer_em = now();
        n := n + 1;
      end if;
      continue;
    end if;
    if r.inicio + interval '1 hour' <= now() and r.retorno_cobrado_em is null then
      perform private.conv_push(array_remove(array[r.uid_corretor], null), 'Como foi a visita?',
        'Conte para o closer como foi a visita com ' || coalesce(split_part(r.cliente, ' ', 1), 'o cliente') || '.', '/app', 'retorno-' || r.id, null);
      insert into public.visita_retorno_cobranca (visita_id, corretor_em) values (r.id, now())
        on conflict (visita_id) do update set corretor_em = now();
      n := n + 1;
    end if;
    if r.inicio + interval '3 hours' <= now() and r.retorno_cobrado_closer_em is null then
      perform private.notificar(array[cfg.closer_user_id], 'system_alert',
        'Corretor ainda não contou como foi',
        coalesce(private.f1_nome_corretor(r.corretor_id), 'O corretor') || ' · visita com ' || coalesce(r.cliente, 'cliente'),
        r.lead_id, r.id, jsonb_build_object('tipo', 'retorno_atrasado'), '/hoje?visita=' || r.id, true);
      insert into public.visita_retorno_cobranca (visita_id, closer_em) values (r.id, now())
        on conflict (visita_id) do update set closer_em = now();
      n := n + 1;
    end if;
  end loop;
  return n;
end $function$;

-- "Como foi a visita" pela equipe (Closer/SDR): as mesmas 6 opções e o mesmo relato do app do corretor,
-- com os mesmos efeitos (status, tarefas, nota na conversa, alerta de compra, avisos).
create or replace function public.visita_registrar_como_foi(p_visita uuid, p_resultado text, p_observacao text)
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare
  u uuid := private.f1_exigir_comercial();
  v public.visitas; cfg public.fase1_config; inicio timestamptz; closer uuid; lead_nome text; c record;
  obs text := nullif(btrim(coalesce(p_observacao, '')), ''); rotulo text; nome_corretor text; quem text;
  sdr uuid; nome_sdr text; volta_sdr boolean; titulo text; aviso text; cliente text;
begin
  if p_resultado is null or p_resultado not in ('vai_comprar', 'pensando', 'nao_gostou', 'quer_outros', 'no_show', 'desistiu') then
    raise exception 'Escolha como foi a visita' using errcode = '22023';
  end if;
  if obs is null or length(obs) < 10 then
    raise exception 'Conte como foi a visita (pelo menos uma frase)' using errcode = '22023';
  end if;
  if length(obs) > 1000 then raise exception 'Comentário muito longo (até 1000 caracteres)' using errcode = '22023'; end if;
  perform set_config('memude.fase1', '1', true);
  select * into cfg from public.fase1_config where id;
  select * into v from public.visitas where id = p_visita and deleted_at is null for update;
  if not found then raise exception 'Visita não encontrada' using errcode = 'P0002'; end if;
  if v.resultado_cliente is not null or v.status in ('no_show', 'cancelada') then
    raise exception 'Esta visita já foi registrada' using errcode = '22023';
  end if;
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
  nome_corretor := coalesce(private.f1_nome_corretor(v.corretor_id), 'O corretor');
  quem := coalesce(split_part(private.conv_nome_usuario(u), ' ', 1), 'A equipe');
  sdr := case when v.criado_por is not null and not private.has_role(v.criado_por, 'corretor'::public.app_role) then v.criado_por end;
  nome_sdr := coalesce(split_part(private.conv_nome_usuario(sdr), ' ', 1), 'da equipe');
  volta_sdr := p_resultado in ('no_show', 'nao_gostou', 'desistiu');

  if p_resultado = 'no_show' then
    update public.visit_cycles set outcome = 'not_held', match_status = 'closed', attendance_overdue = false,
      confirmation_overdue = false, recovery_open = false, updated_at = now() where visita_id = v.id;
    update public.visitas set no_show_em = now(), feedback_corretor = coalesce(obs, feedback_corretor) where id = v.id;
    perform private.f1_fechar_tarefas(v.id, array['registrar_resultado', 'confirmacao_d0'], 'concluida', u, 'No-show (registrado pela equipe)');
    perform private.f1_status(v.id, 'no_show', u, obs);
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
    perform private.f1_fechar_tarefas(v.id, null, 'cancelada', u, 'Cliente desistiu (registrado pela equipe)');
    rotulo := 'Desistiu e não visitou';
  else
    if v.status <> 'realizada' then
      update public.visit_cycles set outcome = 'held', match_status = 'closed', attendance_overdue = false,
        confirmation_overdue = false, recovery_open = false, updated_at = now() where visita_id = v.id;
      perform private.f1_fechar_tarefas(v.id, array['registrar_resultado', 'confirmacao_d0'], 'concluida', u, 'Visita realizada (registrada pela equipe)');
      perform private.f1_status(v.id, 'realizada', u, 'Registrado pela equipe');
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
  update public.visit_cycles set broker_feedback_at = coalesce(broker_feedback_at, now()), updated_at = now() where visita_id = v.id;
  perform private.f1_evento(v.id, 'f1_resultado_equipe', jsonb_build_object('resultado', p_resultado, 'rotulo', rotulo, 'observacao', obs), u);

  for c in select id from public.conversas where lead_id = v.lead_id and not anotacoes loop
    insert into public.mensagens (conversa_id, direcao, tipo, texto, autor_id, autor_nome, origem, status)
    values (c.id, 'nota', 'texto', left('Visita de ' || to_char(v.data_visita, 'DD/MM') || ' (corretor ' || nome_corretor || '): '
      || rotulo || coalesce('. ' || obs, ''), 4000), u, private.conv_nome_usuario(u), 'app', 'recebida');
    if volta_sdr and sdr is not null then
      perform private.conv_trocar_dono(c.id, sdr, 'sdr', 'Depois da visita: ' || rotulo, u);
      update public.conversas set etapa = 'em_atendimento', arquivada = false where id = c.id;
    elsif p_resultado = 'vai_comprar' then
      insert into public.conv_alertas (tipo, conversa_id, lead_id, responsavel_id, titulo, detalhe)
      values ('sinal_compra', c.id, v.lead_id, closer, left(cliente || ' visitou e quer comprar', 160),
        left('Corretor ' || nome_corretor || coalesce(': ' || obs, ''), 400))
      on conflict do nothing;
    end if;
  end loop;
  perform private.f1_fechar_tarefas(v.id, array['retorno'], 'concluida', u, 'Retorno registrado pela equipe');

  titulo := case
    when volta_sdr then 'Atenção: ' || cliente || ' voltou para a SDR ' || nome_sdr
    when p_resultado = 'vai_comprar' then 'Atenção: ' || cliente || ' vai comprar'
    when p_resultado = 'quer_outros' then 'Atenção: ' || cliente || ' quer ver mais opções'
    else 'Atenção: ' || cliente || ' gostou e está pensando' end;
  aviso := quem || ' registrou "' || rotulo || '" (corretor ' || nome_corretor || ')'
    || case when volta_sdr then '. O cliente voltou para a SDR ' || nome_sdr
            when p_resultado = 'vai_comprar' then '. Closer, acompanhe a documentação' else '' end
    || '. ' || obs;
  perform private.notificar(array(select distinct x from unnest(array[closer, v.criado_por, sdr]) x where x is not null and x <> u),
    case when p_resultado in ('no_show', 'desistiu') then 'visit_cancelled' else 'visit_completed' end,
    titulo, aviso, v.lead_id, v.id,
    jsonb_build_object('popup', true, 'resultado', p_resultado, 'rotulo', rotulo, 'feedback', obs, 'corretor', nome_corretor,
      'cliente', lead_nome, 'sdr', case when volta_sdr then nome_sdr end, 'registrado_por', quem,
      'empreendimento', (select e.nome from public.empreendimentos e where e.id = v.empreendimento_id),
      'data', to_char(v.data_visita, 'DD/MM') || ' ' || to_char(v.horario_visita, 'HH24:MI')),
    '/hoje?visita=' || v.id);
  return jsonb_build_object('visita_id', v.id, 'resultado', p_resultado, 'volta_para_sdr', volta_sdr);
end $function$;
revoke all on function public.visita_registrar_como_foi(uuid, text, text) from public, anon;
grant execute on function public.visita_registrar_como_foi(uuid, text, text) to authenticated;

-- ---------- Conversa: no manual, fica com a SDR (o corretor fala pelo chip dele) ----------
-- (também corrige o aceite pelo app: a variável "c" colidia com o apelido "c" das tabelas e o aceite dava erro
--  "record c is not assigned yet" quando o número de pós-visita está ligado; agora é "cr")
create or replace function private.conv_dono_por_convite()
returns trigger language plpgsql security definer set search_path to '' as $$
declare v public.visitas; uid uuid; cr record; chave text; mp public.mensagens_programadas; corretor text;
begin
  if NEW.resposta is distinct from 'aceitou' or OLD.resposta is not distinct from 'aceitou' then return NEW; end if;
  select * into v from public.visitas where id = NEW.visita_id;
  select p.user_id into uid from public.corretores co join public.profiles p on p.id = co.profile_id where co.id = NEW.corretor_id;
  select telefone_chave into chave from public.leads where id = v.lead_id;
  if v.lead_id is null then return NEW; end if;

  -- Chamado manual (WhatsApp): o corretor não tem o app; a conversa continua com a SDR, só a etapa anda
  if NEW.canal = 'whatsapp' then
    update public.conversas c set etapa = case when c.etapa in ('novo', 'em_atendimento') then 'visita_marcada' else c.etapa end,
      lead_id = coalesce(c.lead_id, v.lead_id)
    where (c.lead_id = v.lead_id or (c.lead_id is null and chave is not null and c.telefone_chave = chave)) and not c.anotacoes;
    return NEW;
  end if;
  if uid is null then return NEW; end if;

  if private.conv_tem_pos() then
    perform private.conv_garantir_pos(v.lead_id, uid, 'Corretor aceitou a visita', auth.uid(), true);
    update public.conversas c set etapa = case when c.etapa in ('novo', 'em_atendimento') then 'visita_marcada' else c.etapa end,
      lead_id = coalesce(c.lead_id, v.lead_id)
    where (c.lead_id = v.lead_id or (c.lead_id is null and chave is not null and c.telefone_chave = chave))
      and exists (select 1 from public.conv_numeros x where x.id = c.numero_id and x.funcao <> 'pos_visita');
    corretor := coalesce(private.conv_nome_usuario(uid), 'o corretor');
    for mp in
      update public.mensagens_programadas p set status = 'cancelada', atualizado_em = now(),
        motivo = 'O corretor ' || corretor || ' aceitou a visita e segue com o cliente pelo número de pós-visita.'
      where p.status in ('agendada', 'erro') and p.conversa_id in (
        select c.id from public.conversas c join public.conv_numeros x on x.id = c.numero_id
        where x.funcao <> 'pos_visita' and (c.lead_id = v.lead_id or (chave is not null and c.telefone_chave = chave)))
      returning p.*
    loop
      perform private.mp_avisar(mp, 'Mensagem programada cancelada',
        'O corretor ' || corretor || ' aceitou a visita e segue com o cliente pelo número de pós-visita.', false, true);
    end loop;
    return NEW;
  end if;

  for cr in select id from public.conversas
           where lead_id = v.lead_id or (lead_id is null and chave is not null and telefone_chave = chave) loop
    perform private.conv_trocar_dono(cr.id, uid, 'corretor', 'Corretor aceitou a visita', auth.uid());
    update public.conversas set arquivada = false, lead_id = coalesce(lead_id, v.lead_id),
      etapa = case when etapa in ('novo', 'em_atendimento') then 'visita_marcada' else etapa end
    where id = cr.id;
  end loop;
  return NEW;
end $$;

-- Mensagens automáticas do chamado manual saem pela conversa da SDR (nunca pelo pós-visita do corretor)
do $do$
declare src text;
begin
  src := pg_get_functiondef('private.vma_conversa(uuid,uuid,text)'::regprocedure);
  if position('manual_fica_com_sdr' in src) = 0 then
    src := replace(src, $a$alvo := case when coalesce(p_template, '') in ('msg1', 'msg2', 'msg3') or corretor_uid is null then 'qualificacao' else 'pos_visita' end;$a$,
      $a$alvo := case when coalesce(p_template, '') in ('msg1', 'msg2', 'msg3') or corretor_uid is null
                     or private.visita_manual(v.id) /* manual_fica_com_sdr */ then 'qualificacao' else 'pos_visita' end;$a$);
    src := replace(src, $a$if corretor_uid is not null and v.status in ('agendada', 'confirmada') and not private.conv_tem_pos() then$a$,
      $a$if corretor_uid is not null and v.status in ('agendada', 'confirmada') and not private.conv_tem_pos() and not private.visita_manual(v.id) then$a$);
    if position('manual_fica_com_sdr' in src) = 0 or position('and not private.visita_manual(v.id) then' in src) = 0 then
      raise exception 'vma_conversa: trecho não encontrado';
    end if;
    execute src;
  end if;
end $do$;

-- msg3 no manual: o corretor fala pelo WhatsApp dele (não pelo número de pós-visita)
do $do$
declare src text;
begin
  src := pg_get_functiondef('public.vma_reivindicar(integer)'::regprocedure);
  if position('msg3_manual' in src) = 0 then
    src := replace(src,
      $a$      if r.template = 'msg3' and private.conv_tem_pos() and n.funcao <> 'pos_visita' then /* aviso_so_em_outro_numero */$a$,
      $a$      if r.template = 'msg3' and private.visita_manual(v.id) then /* msg3_manual */
        texto := texto || E'\n\nEle vai entrar em contato com você pelo WhatsApp dele.';
      elsif r.template = 'msg3' and private.conv_tem_pos() and n.funcao <> 'pos_visita' then /* aviso_so_em_outro_numero */$a$);
    -- msg3b ("a conversa com ele é por este número") não vale no manual: o corretor usa o WhatsApp dele
    src := replace(src,
      $a$when r.template in ('msg3', 'msg3b') then v.status in ('agendada', 'confirmada') and r.chave like '%:' || v.corretor_id$a$,
      $a$when r.template in ('msg3', 'msg3b') then v.status in ('agendada', 'confirmada') and r.chave like '%:' || v.corretor_id
          and not (r.template = 'msg3b' and private.visita_manual(v.id)) /* msg3b_manual */$a$);
    if position('msg3_manual' in src) = 0 or position('msg3b_manual' in src) = 0 then
      raise exception 'vma_reivindicar: trecho não encontrado';
    end if;
    execute src;
  end if;
end $do$;
