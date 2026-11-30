-- O corretor não vê o telefone do cliente (evita levar o cliente para o WhatsApp pessoal).
-- As funções que alimentam o app devolvem só "Final 1234" para quem não é da equipe comercial.
create or replace function private.telefone_mascarado(p_tel text)
returns text language sql immutable set search_path to '' as $$
  select case when length(regexp_replace(coalesce(p_tel, ''), '\D', '', 'g')) >= 4
    then 'Final ' || right(regexp_replace(p_tel, '\D', '', 'g'), 4) else null end;
$$;
revoke all on function private.telefone_mascarado(text) from public, anon;

do $do$
declare src text; antes text;
begin
  src := pg_get_functiondef('public.conversas_listar(text,text,integer)'::regprocedure);
  if position('telefone_mascarado' in src) = 0 then
    antes := src;
    src := replace(src, '    c.telefone, c.nome_contato, c.dono_id,',
      '    case when private.is_comercial() then c.telefone else private.telefone_mascarado(c.telefone) end, c.nome_contato, c.dono_id,');
    -- Busca por número só para a equipe (o corretor não pode "adivinhar" o telefone pela busca)
    src := replace(src, 'or c.telefone like ''%'' ||', 'or private.is_comercial() and c.telefone like ''%'' ||');
    if src = antes or position('private.is_comercial() and c.telefone like' in src) = 0 then
      raise exception 'conversas_listar não ajustada';
    end if;
    execute src;
  end if;

  src := pg_get_functiondef('public.corretor_meus_clientes()'::regprocedure);
  if position('telefone_mascarado' in src) = 0 then
    antes := src;
    src := replace(src, 'coalesce(l.nome, c.nome_contato, c.telefone), c.telefone,',
      'coalesce(l.nome, c.nome_contato, ''Cliente''), private.telefone_mascarado(c.telefone),');
    if src = antes then raise exception 'corretor_meus_clientes não ajustada'; end if;
    execute src;
  end if;
end $do$;
