-- Remarcar também uma visita cancelada pelo fluxo certo: cria a nova visita ligada, convida o corretor de novo
-- e o card do CRM acompanha. A cancelada continua cancelada (só a nova entra na agenda). Aplicado em 04/12/2026.
do $$
declare def text;
begin
  def := pg_get_functiondef('public.visita_reagendar(uuid,date,time,uuid,text)'::regprocedure);
  if position('''no_show'',''cancelada''' in def) = 0 then
    def := replace(def, $a$if o.status not in ('aguardando_corretor','agendada','confirmada','no_show') then$a$,
                        $a$if o.status not in ('aguardando_corretor','agendada','confirmada','no_show','cancelada') then$a$);
    def := replace(def, $a$  perform private.f1_status(o.id, 'reagendada', ator, p_observacao,
    jsonb_build_object('nova_visita_id', v_novo, 'nova_data', p_data, 'novo_horario', p_hora));$a$,
                        $a$  if o.status = 'cancelada' then
    perform private.f1_evento(o.id, 'f1_remarcada_depois_de_cancelada', jsonb_build_object('nova_visita_id', v_novo,
      'nova_data', p_data, 'novo_horario', p_hora, 'observacao', p_observacao), ator);
  else
    perform private.f1_status(o.id, 'reagendada', ator, p_observacao,
      jsonb_build_object('nova_visita_id', v_novo, 'nova_data', p_data, 'novo_horario', p_hora));
  end if;$a$);
    if position('''no_show'',''cancelada''' in def) = 0 or position('f1_remarcada_depois_de_cancelada' in def) = 0 then
      raise exception 'visita_reagendar: trecho não encontrado';
    end if;
    execute def;
  end if;
end $$;
