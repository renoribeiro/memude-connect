-- Pós-visita (10/12/2026): a atividade de próximo passo do closer deixa de ser obrigatória;
-- o feedback da visita continua obrigatório.

-- 1) Salvar o retorno: exige o feedback (o que já está na visita ou o enviado agora); a atividade é opcional
create or replace function public.visita_registrar_retorno(p_visita_id uuid, p_dados jsonb)
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare
  ator uuid := private.f1_exigir_comercial();
  v public.visitas;
  v_nota int := nullif(p_dados->>'nota', '')::int;
  v_impressao text := nullif(btrim(coalesce(p_dados->>'impressao', '')), '');
  v_feedback text := nullif(btrim(coalesce(p_dados->>'feedback_corretor', '')), '');
  v_proximo text := nullif(btrim(coalesce(p_dados->>'proximo_passo', '')), '');
  v_quando timestamptz := nullif(p_dados->>'proximo_passo_em', '')::timestamptz;
  v_tarefa uuid;
begin
  perform set_config('memude.fase1', '1', true);
  v := private.f1_visita(p_visita_id);
  if v.status <> 'realizada' then
    raise exception 'O retorno só pode ser registrado em visita realizada' using errcode = '22023';
  end if;
  if v_nota is not null and v_nota not between 1 and 5 then
    raise exception 'A nota do cliente vai de 1 a 5' using errcode = '22023';
  end if;
  if length(coalesce(v_impressao,'')) > 4000 or length(coalesce(v_feedback,'')) > 4000 or length(coalesce(v_proximo,'')) > 200 then
    raise exception 'Texto muito longo' using errcode = '22023';
  end if;
  if coalesce(v_feedback, nullif(btrim(coalesce(v.feedback_corretor, '')), '')) is null then
    raise exception 'O feedback da visita é obrigatório: escreva como foi' using errcode = '22023';
  end if;
  if v_quando is not null and v_proximo is null then
    raise exception 'Descreva a atividade' using errcode = '22023';
  end if;
  if v_proximo is not null and v_quando is null then
    raise exception 'Escolha a data e o horário da atividade' using errcode = '22023';
  end if;
  if v_quando is not null and v_quando < now() - interval '5 minutes' then
    raise exception 'Agende a atividade para uma data e horário futuros' using errcode = '22023';
  end if;

  update public.visitas set
    avaliacao_lead = coalesce(v_nota, avaliacao_lead),
    comentarios_lead = coalesce(v_impressao, comentarios_lead),
    feedback_corretor = coalesce(v_feedback, feedback_corretor),
    proximo_passo = case when v_quando is not null then v_proximo else proximo_passo end
  where id = v.id
  returning * into v;

  if v_quando is not null then
    insert into public.tarefas (tipo, titulo, visita_id, lead_id, dono_id, disponivel_em, vence_em, status)
    values ('atividade', left(v_proximo, 200), v.id, v.lead_id, ator, v_quando, v_quando + interval '1 hour', 'pendente')
    returning id into v_tarefa;
  end if;

  update public.visit_cycles set
    feedback = coalesce(feedback, '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object(
      'nota_cliente_1a5', v.avaliacao_lead, 'impressao', v.comentarios_lead, 'next_step', v.proximo_passo)),
    feedback_at = now(),
    broker_feedback_at = case when v.feedback_corretor is not null then coalesce(broker_feedback_at, now()) else broker_feedback_at end,
    updated_at = now()
  where visita_id = v.id;

  perform private.f1_evento(v.id, 'f1_retorno', jsonb_strip_nulls(jsonb_build_object('nota', v_nota,
    'impressao', v_impressao, 'feedback_corretor', v_feedback,
    'proximo_passo', case when v_quando is not null then v_proximo end, 'proximo_passo_em', v_quando)), ator);

  perform private.f1_fechar_tarefas(v.id, array['retorno'], 'concluida', ator, 'Feedback registrado');
  perform private.f1_fechar_tarefas(v.id, array['proximo_passo'], 'cancelada', ator, 'Próximo passo deixou de ser obrigatório');
  return jsonb_build_object('visita_id', v.id, 'status', v.status, 'atividade_id', v_tarefa,
    'retorno_completo', v.feedback_corretor is not null, 'proximo_passo_definido', v_quando is not null);
end $function$;

-- 2) Nenhum caminho cria mais a tarefa "Definir próximo passo"; o lembrete do feedback passa a se chamar assim
do $do$
declare f text; src text; antes int;
begin
  foreach f in array array['public.visita_registrar_resultado(uuid,text,text)', 'public.visita_registrar_como_foi(uuid,text,text)',
                           'public.corretor_registrar_visita(uuid,text,text)'] loop
    src := pg_get_functiondef(f::regprocedure);
    antes := length(src);
    src := regexp_replace(src, 'perform private\.f1_tarefa\(''proximo_passo''[^;]*;', 'null; /* proximo_passo_opcional */', 'g');
    src := replace(src, '''Registrar o retorno do corretor — ''', '''Registrar o feedback da visita — ''');
    if length(src) = antes then raise exception '%: nada para tirar', f; end if;
    if position('''proximo_passo''' in src) > 0 and position('f1_tarefa(''proximo_passo''' in src) > 0 then
      raise exception '%: tarefa de próximo passo ainda presente', f;
    end if;
    execute src;
  end loop;
end $do$;

-- 3) As tarefas de próximo passo abertas saem da lista
update public.tarefas set status = 'cancelada', concluida_em = now(), observacao = 'Próximo passo deixou de ser obrigatório'
 where tipo = 'proximo_passo' and status = 'pendente';
update public.tarefas set titulo = replace(titulo, 'Registrar o retorno do corretor — ', 'Registrar o feedback da visita — ')
 where tipo = 'retorno' and status = 'pendente';
