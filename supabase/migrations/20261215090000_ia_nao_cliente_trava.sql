-- 15/12/2026: a IA não marca como "não cliente" um telefone cujo lead foi cadastrado pela equipe, veio de outra origem
-- (planilha, extensão) ou já tem visita, card ativo ou venda. Nesses casos só a marcação manual vale.
create or replace function public.ia_marcar_nao_cliente(p_conversa uuid, p_tipo text, p_prova text)
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare c public.conversas;
  rotulo text := case p_tipo when 'corretor' then 'Corretor' when 'equipe' then 'Equipe MeMude' when 'fornecedor' then 'Fornecedor'
                             when 'parceiro' then 'Parceiro' else 'Outro' end;
begin
  if p_tipo not in ('corretor', 'equipe', 'fornecedor', 'parceiro', 'outro') then return jsonb_build_object('ignorado', 'tipo'); end if;
  select * into c from public.conversas where id = p_conversa;
  if not found or c.anotacoes then return jsonb_build_object('ignorado', 'conversa'); end if;
  if exists (select 1 from public.contatos_tipo t where t.telefone_chave = c.telefone_chave and t.origem = 'manual') then
    return jsonb_build_object('ignorado', 'marcado à mão');
  end if;
  if exists (select 1 from public.leads l
              where l.telefone_chave = c.telefone_chave and l.deleted_at is null
                and (l.created_by is not null or coalesce(l.origem, '') <> 'conversas'
                     or exists (select 1 from public.visitas v where v.lead_id = l.id and v.deleted_at is null)
                     or exists (select 1 from public.crm_leads k where k.lead_id = l.id and k.archived_at is null)
                     or exists (select 1 from public.vendas s where s.lead_id = l.id))) then
    return jsonb_build_object('ignorado', 'lead com histórico');
  end if;
  insert into public.contatos_tipo (telefone_chave, tipo, origem, motivo, marcado_em)
  values (c.telefone_chave, p_tipo, 'ia', left('IA: "' || coalesce(p_prova, '') || '"', 300), now())
  on conflict (telefone_chave) do update set tipo = excluded.tipo, origem = 'ia', motivo = excluded.motivo, marcado_em = now()
  where public.contatos_tipo.origem = 'ia';
  return private.contato_tirar_leads(c.telefone_chave, rotulo || ' (IA)', null, true) || jsonb_build_object('tipo', p_tipo);
end $function$;
