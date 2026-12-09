-- 1) Planilha "CRM MeMude 2025": a sincronização recolocava na planilha visitas apagadas e canceladas
--    (a conferência comparava com TODAS as visitas e reenviava as "faltantes": 63 apagadas e 4 canceladas
--    voltaram entre 01 e 07/12/2026). Agora:
--    - visita apagada, visita cancelada e lead apagado só ATUALIZAM a linha que já existe na planilha
--      (marca "_so_atualizar"); nunca ganham linha nova e não contam como faltantes;
--    - a importação da planilha não recria visita apagada (mesmo cliente e data) nem importa linha cancelada.
-- 2) Relatório diário: o WhatsApp sai pelo chip do MeMude Conversas escolhido (conv_numero_id).

create or replace function public.sheet_sync_ids(p_aba text)
returns table(registro_id uuid, linha jsonb)
language sql stable security definer set search_path to '' as $function$
  select x.id, x.linha from (
    select l.id, private.sheet_linha_lead(l.id)
             || case when l.deleted_at is not null then '{"_so_atualizar":"sim"}'::jsonb else '{}'::jsonb end as linha
      from public.leads l where p_aba = 'LEADS'
    union all
    select v.id, private.sheet_linha_visita(v.id)
             || case when v.deleted_at is not null or v.status = 'cancelada' then '{"_so_atualizar":"sim"}'::jsonb else '{}'::jsonb end
      from public.visitas v where p_aba = 'VISITAS'
  ) x order by x.id;
$function$;

create or replace function public.sheet_sync_claim(p_limite integer default 200)
returns table(id bigint, aba text, registro_id uuid, tentativas integer, linha jsonb)
language plpgsql security definer set search_path to '' as $function$
begin
  update public.sheet_sync_queue q set status = 'erro', ultimo_erro = 'Execução interrompida; reenviando', lease_ate = null
  where q.status = 'processando' and q.lease_ate < now();
  if exists (select 1 from public.sheet_sync_queue q where q.status = 'processando' and q.lease_ate >= now()) then
    return;
  end if;

  return query
  with lote as (
    select q.id from public.sheet_sync_queue q
    where q.status in ('pendente','erro') and q.proxima_tentativa <= now()
    order by q.proxima_tentativa, q.id
    limit greatest(least(coalesce(p_limite, 200), 500), 1)
    for update skip locked
  ), marcado as (
    update public.sheet_sync_queue q set status = 'processando', tentativas = q.tentativas + 1,
      lease_ate = now() + interval '5 minutes'
    from lote where q.id = lote.id
    returning q.id, q.aba, q.registro_id, q.tentativas
  )
  select m.id, m.aba, m.registro_id, m.tentativas,
    case when m.aba = 'LEADS' then private.sheet_linha_lead(m.registro_id)
           || case when exists (select 1 from public.leads l where l.id = m.registro_id and l.deleted_at is not null)
                then '{"_so_atualizar":"sim"}'::jsonb else '{}'::jsonb end
         else private.sheet_linha_visita(m.registro_id)
           || case when exists (select 1 from public.visitas v where v.id = m.registro_id and (v.deleted_at is not null or v.status = 'cancelada'))
                then '{"_so_atualizar":"sim"}'::jsonb else '{}'::jsonb end
    end
  from marcado m;
end $function$;

-- Importação (modo "importar" da aba VISITAS): não recria visita apagada nem importa linha cancelada
do $do$
declare src text;
begin
  src := pg_get_functiondef('public.planilha_importar_lote(text,jsonb)'::regprocedure);
  if position('nao_recria_apagada' in src) = 0 then
    src := replace(src,
      $a$      select id into v_visita from public.visitas
        where lead_id = v_lead_id and data_visita = v_data and deleted_at is null
        order by abs(extract(epoch from (horario_visita - v_hora))) limit 1;$a$,
      $a$      select id into v_visita from public.visitas /* nao_recria_apagada */
        where lead_id = v_lead_id and data_visita = v_data
        order by (deleted_at is null) desc, abs(extract(epoch from (horario_visita - v_hora))) limit 1;$a$);
    src := replace(src,
      $a$        res := res || jsonb_build_object('linha', v_linha, 'id', (v->>'id_visita')::uuid, 'acao', 'existente');
        continue;
      end if;$a$,
      $a$        res := res || jsonb_build_object('linha', v_linha, 'id', (v->>'id_visita')::uuid, 'acao', 'existente');
        continue;
      end if;
      if private.f1_norm(v_status_raw) in ('cancelada', 'cancelado', 'desistencia') then /* nao_importa_cancelada */
        res := res || jsonb_build_object('linha', v_linha, 'acao', 'ignorada', 'mensagem', 'Visita cancelada na planilha: não importada');
        continue;
      end if;$a$);
    if position('nao_recria_apagada' in src) = 0 or position('nao_importa_cancelada' in src) = 0 then
      raise exception 'planilha_importar_lote: trecho não encontrado';
    end if;
    execute src;
  end if;
end $do$;

-- Relatório diário pelo chip do MeMude Conversas
alter table public.relatorios_automaticos add column if not exists conv_numero_id uuid references public.conv_numeros(id) on delete set null;
comment on column public.relatorios_automaticos.conv_numero_id is
  'Chip do MeMude Conversas que envia o WhatsApp do relatório (vale mais que evolution_instance_id).';
update public.relatorios_automaticos set conv_numero_id = (
  select id from public.conv_numeros where ativo and funcao = 'qualificacao' and telefone like '%85994086359%' limit 1)
where id = 'diario';
