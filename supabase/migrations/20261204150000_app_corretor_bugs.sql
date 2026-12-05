-- App do corretor: o "Como foi a visita?" não pode ser registrado duas vezes.
-- É a mesma função de 20261203200000_lembretes_avisos_cenarios.sql (copiada inteira), com uma checagem a mais
-- junto das checagens de situação: se a visita já tem resultado do cliente, ou já virou no-show/cancelada,
-- recusa com 'Esta visita já foi registrada' (antes, dois toques seguidos ou um reenvio quando a internet volta
-- podiam gravar o retorno em dobro, repetindo notas, avisos e trocas de dono).
-- A checagem vem antes do "não está mais em aberto" para que no-show/cancelada recebam a mesma mensagem clara.
-- Idempotente: create or replace, mesma assinatura e mesmas permissões.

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
  -- Retorno já registrado (ou visita encerrada como no-show/cancelada): não grava de novo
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
