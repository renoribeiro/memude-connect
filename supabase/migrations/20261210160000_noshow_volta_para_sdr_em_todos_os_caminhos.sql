-- No-show volta para a SDR que agendou em TODOS os caminhos (regra de 03/12/2026; revisão de 10/12).
-- "Como foi" (corretor no app e closer no chamado manual) já mandava o "Remarcar no-show" para a SDR;
-- o botão de resultado (visita_registrar_resultado) e a sala online (no-show automático) ainda mandavam para o closer.
do $do$
declare src text;
begin
  src := pg_get_functiondef('public.visita_registrar_resultado(uuid,text,text)'::regprocedure);
  if position('noshow_para_sdr' in src) = 0 then
    src := replace(src,
      $a$    perform private.f1_tarefa('remarcar_no_show', 'Remarcar no-show com o corretor — ' || lead_nome, v.id, v.lead_id, closer,$a$,
      $a$    perform private.f1_tarefa('remarcar_no_show', 'Remarcar no-show com o corretor — ' || lead_nome, v.id, v.lead_id,
      coalesce(private.f1_dono_agendamento(v.criado_por), closer), /* noshow_para_sdr */$a$);
    if position('noshow_para_sdr' in src) = 0 then raise exception 'visita_registrar_resultado: trecho não encontrado'; end if;
    execute src;
  end if;

  src := pg_get_functiondef('public.sala_aplicar_presenca(uuid,jsonb,boolean)'::regprocedure);
  if position('noshow_para_sdr' in src) = 0 then
    src := replace(src,
      $a$    perform private.f1_tarefa('remarcar_no_show', 'Remarcar no-show com o corretor — ' || coalesce(lead_nome, 'cliente'), v.id, v.lead_id, closer,$a$,
      $a$    perform private.f1_tarefa('remarcar_no_show', 'Remarcar no-show com o corretor — ' || coalesce(lead_nome, 'cliente'), v.id, v.lead_id,
      coalesce(private.f1_dono_agendamento(v.criado_por), closer), /* noshow_para_sdr */$a$);
    src := replace(src,
      $a$    perform private.notificar(array_remove(array[closer], null), 'visit_cancelled',
      'Não compareceu (sala online)',$a$,
      $a$    perform private.notificar(array_remove(array[closer, private.f1_dono_agendamento(v.criado_por)], null), 'visit_cancelled',
      'Não compareceu (sala online)',$a$);
    if (length(src) - length(replace(src, 'noshow_para_sdr', ''))) / 15 <> 1
       or position('array[closer, private.f1_dono_agendamento(v.criado_por)], null), ''visit_cancelled''' in src) = 0 then
      raise exception 'sala_aplicar_presenca: trecho não encontrado';
    end if;
    execute src;
  end if;
end $do$;

-- No-shows ainda abertos que ficaram com o closer pelos caminhos antigos passam para a SDR que agendou
update public.tarefas t
   set dono_id = private.f1_dono_agendamento(v.criado_por)
  from public.visitas v
 where t.visita_id = v.id and t.tipo = 'remarcar_no_show' and t.status = 'pendente'
   and private.f1_dono_agendamento(v.criado_por) is not null
   and t.dono_id is distinct from private.f1_dono_agendamento(v.criado_por);
