-- Contato que não é cliente sai de Leads: os alertas de venda da conversa dele (sinal de compra, "a IA entendeu…",
-- cliente sem resposta) também fecham, para não ficarem na tela Hoje. Os demais alertas (contato pessoal, pedido de
-- ajuda, chip caiu) continuam como estão.
create or replace function private.contato_tirar_leads(p_chave text, p_rotulo text, p_ator uuid, p_so_automaticos boolean)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare v_ids uuid[]; v_mantidos int;
begin
  perform set_config('memude.fase1', '1', true);
  with alvo as (
    select l.id from public.leads l
     where l.telefone_chave = p_chave and l.deleted_at is null
       and (not p_so_automaticos or (l.origem = 'conversas' and l.created_by is null))
       and not exists (select 1 from public.visitas v where v.lead_id = l.id and v.deleted_at is null)
       and not exists (select 1 from public.crm_leads c where c.lead_id = l.id and c.archived_at is null)
       and not exists (select 1 from public.vendas s where s.lead_id = l.id)),
  x as (update public.leads l set deleted_at = now() from alvo where l.id = alvo.id returning l.id)
  select coalesce(array_agg(id), '{}') into v_ids from x;
  select count(*) into v_mantidos from public.leads l where l.telefone_chave = p_chave and l.deleted_at is null;
  if cardinality(v_ids) > 0 then
    update public.tarefas set status = 'cancelada', concluida_em = now(), observacao = coalesce(observacao, 'Contato não é cliente')
     where lead_id = any (v_ids) and status = 'pendente' and visita_id is null;
    update public.conv_alertas a set resolvido_em = now(), resolvido_por = p_ator
     where a.resolvido_em is null and a.tipo in ('sinal_compra', 'confirmar_ia', 'sem_resposta')
       and (a.lead_id = any (v_ids) or a.conversa_id in (select c.id from public.conversas c where c.lead_id = any (v_ids)));
    update public.conversas set lead_id = null where lead_id = any (v_ids);
    insert into public.lead_eventos (lead_id, tipo, campo, de, para, ator_id)
    select id, 'alteracao', 'Situação', 'Ativo', left('Não é cliente: ' || p_rotulo, 200), p_ator from unnest(v_ids) id;
  end if;
  return jsonb_build_object('removidos', cardinality(v_ids), 'mantidos', v_mantidos);
end $$;

-- Os que já foram marcados antes desta regra
update public.conv_alertas a set resolvido_em = now()
 where a.resolvido_em is null and a.tipo in ('sinal_compra', 'confirmar_ia', 'sem_resposta')
   and exists (select 1 from public.conversas c join public.contatos_tipo t on t.telefone_chave = c.telefone_chave
                where c.id = a.conversa_id and t.tipo <> 'cliente');
