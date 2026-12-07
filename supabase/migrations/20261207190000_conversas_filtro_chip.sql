-- Filtro por chip na lista de Conversas (equipe): "Todos os chips", "MeMude Qualificação", "MeMude Pós-visita".
-- Só filtra a lista; ninguém perde acesso a nenhuma conversa. Novo parâmetro p_numero (padrão nulo = todos).

do $do$
declare src text;
begin
  src := pg_get_functiondef('public.conversas_listar(text,text,integer,uuid)'::regprocedure);
  if position('p_numero uuid' in src) = 0 then
    src := replace(src, $a$p_etiqueta uuid DEFAULT NULL::uuid)$a$, $a$p_etiqueta uuid DEFAULT NULL::uuid, p_numero uuid DEFAULT NULL::uuid)$a$);
    src := replace(src, $a$    and (p_etiqueta is null or (equipe and exists ($a$, $a$    and (p_numero is null or c.numero_id = p_numero) /* filtro_chip */
    and (p_etiqueta is null or (equipe and exists ($a$);
    if position('p_numero uuid' in src) = 0 or position('filtro_chip' in src) = 0 then
      raise exception 'conversas_listar: trecho não encontrado';
    end if;
    drop function public.conversas_listar(text, text, integer, uuid);
    execute src;
  end if;
end $do$;
revoke all on function public.conversas_listar(text, text, integer, uuid, uuid) from public, anon;
grant execute on function public.conversas_listar(text, text, integer, uuid, uuid) to authenticated, service_role;
notify pgrst, 'reload schema';
