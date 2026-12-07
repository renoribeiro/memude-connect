-- O roteamento por dois números só liga depois que o chip do pós-visita foi conectado pelo menos uma vez
-- (o telefone do número fica gravado na primeira conexão). Antes disso, tudo segue num número só.
create or replace function private.conv_tem_pos()
returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.conv_numeros where ativo and funcao = 'pos_visita' and telefone is not null);
$$;
revoke all on function private.conv_tem_pos() from public, anon, authenticated;

-- conv_garantir_pos: só considera números de pós-visita que já foram conectados (telefone conhecido)
do $do$
declare src text;
begin
  src := pg_get_functiondef('private.conv_garantir_pos(uuid,uuid,text,uuid)'::regprocedure);
  if position('x.telefone is not null' in src) = 0 then
    src := replace(src, $a$where x.funcao = 'pos_visita' and x.ativo and (c.lead_id$a$, $a$where x.funcao = 'pos_visita' and x.ativo and x.telefone is not null and (c.lead_id$a$);
    src := replace(src, $a$where x.ativo and x.funcao = 'pos_visita'
      order by$a$, $a$where x.ativo and x.funcao = 'pos_visita' and x.telefone is not null
      order by$a$);
    execute src;
  end if;
end $do$;
