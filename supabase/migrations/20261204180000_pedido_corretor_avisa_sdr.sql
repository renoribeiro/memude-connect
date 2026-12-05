-- Pedido do corretor sobre um cliente (ajuda, nova visita, remarcar): além do closer, avisa a SDR que agendou a
-- visita mais recente desse cliente e o responsável do lead. Aplicado em 04/12/2026.
do $$
declare def text;
begin
  def := pg_get_functiondef('public.corretor_pedir_ajuda(text,text,uuid,boolean)'::regprocedure);
  if position('/* avisa_sdr */' in def) = 0 then
    def := replace(def, E'  return novo;\nend', E'  if v_lead is not null then /* avisa_sdr */\n'
      || E'    perform private.notificar(array(select distinct x from unnest(array[\n'
      || E'        (select vi.criado_por from public.visitas vi where vi.lead_id = v_lead and vi.deleted_at is null and vi.criado_por is not null\n'
      || E'           and not private.has_role(vi.criado_por, ''corretor''::public.app_role) order by vi.created_at desc limit 1),\n'
      || E'        (select l.responsavel_id from public.leads l where l.id = v_lead)]) x\n'
      || E'        where x is not null and x is distinct from cfg.closer_user_id),\n'
      || E'      ''system_alert'', ''Pedido do corretor · '' || coalesce(nome, ''Corretor''),\n'
      || E'      initcap(assunto) || coalesce('' · Cliente: '' || cliente, '''') || coalesce('' · '' || nullif(t, ''''), ''''),\n'
      || E'      v_lead, null, jsonb_build_object(''popup'', true, ''tipo'', ''pedido_ajuda'', ''conversa_id'', p_conversa), ''/hoje'', true);\n'
      || E'  end if;\n  return novo;\nend');
    if position('/* avisa_sdr */' in def) = 0 then raise exception 'corretor_pedir_ajuda: trecho não encontrado'; end if;
    execute def;
  end if;
end $$;
