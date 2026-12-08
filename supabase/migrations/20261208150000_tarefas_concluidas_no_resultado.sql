-- Ao registrar o resultado da visita (realizada ou no-show), as tarefas "registrar resultado" e
-- "confirmação D0" saíam como CANCELADAS: este gatilho rodava na troca de status, antes de quem
-- registrou fechar as tarefas como concluídas. O resultado cumpre essas duas tarefas: agora elas
-- ficam CONCLUÍDAS. As demais pendências de antes da visita (aceite, D1, D2) seguem canceladas.
create or replace function private.tarefas_fechar_por_status_visita()
returns trigger language plpgsql security definer set search_path to '' as $function$
begin
  if NEW.deleted_at is not null or NEW.status in ('cancelada', 'reagendada') then
    update public.tarefas set status = 'cancelada', concluida_em = now(),
      observacao = coalesce(observacao, case when NEW.deleted_at is not null then 'Visita excluída'
                                             when NEW.status = 'reagendada' then 'Visita reagendada' else 'Visita cancelada' end)
    where visita_id = NEW.id and status = 'pendente' and tipo not in ('atividade', 'manual');
  elsif NEW.status in ('realizada', 'no_show') then
    update public.tarefas set status = 'concluida', concluida_em = now(), concluida_por = coalesce(concluida_por, auth.uid()),
      observacao = coalesce(observacao, case NEW.status when 'realizada' then 'Visita realizada' else 'No-show' end)
    where visita_id = NEW.id and status = 'pendente' and tipo in ('registrar_resultado', 'confirmacao_d0');
    update public.tarefas set status = 'cancelada', concluida_em = now(),
      observacao = coalesce(observacao, 'Visita já teve resultado')
    where visita_id = NEW.id and status = 'pendente'
      and tipo in ('aceite_corretor', 'confirmacao_d2', 'confirmacao_d1');
  end if;
  return NEW;
end $function$;

-- Acerta o histórico: tarefas que esse defeito marcou como canceladas em visitas com resultado
update public.tarefas t set status = 'concluida',
  observacao = case v.status when 'realizada' then 'Visita realizada' else 'No-show' end
from public.visitas v
where v.id = t.visita_id and t.status = 'cancelada' and t.observacao = 'Visita já teve resultado'
  and t.tipo in ('registrar_resultado', 'confirmacao_d0') and v.status in ('realizada', 'no_show');
