-- Ajustes de texto das mensagens da visita (vma_render):
-- 1) [NOME CURTO DO CORRETOR] ignora Júnior/Jr/Filho/Neto/Sobrinho no fim ("Ricardo Machado de Lima Junior" → "Ricardo Lima").
-- 2) Visita sem empreendimento: some o " no [EMPREENDIMENTO]" (em vez de "especialista no empreendimento").
do $do$
declare d text; trocas text[][]; i int;
begin
  d := pg_get_functiondef('private.vma_render'::regproc);
  trocas := array[
    array[$a$  t := replace(t, '[NOME CURTO DO CORRETOR]', coalesce(nullif(concat_ws(' ', split_part(corretor, ' ', 1),
    nullif(regexp_replace(corretor, '^.*\s', ''), split_part(corretor, ' ', 1))), ''), '—'));$a$,
          $a$  t := replace(t, '[NOME CURTO DO CORRETOR]', coalesce((select case when b ~ '\s' then split_part(b, ' ', 1) || ' ' || regexp_replace(b, '^.*\s', '') else b end
    from (select nullif(regexp_replace(trim(corretor), '\s+(j[uú]nior|jr\.?|filho|neto|sobrinho)$', '', 'i'), '') as b) x), '—'));$a$],
    array[$a$  t := replace(t, '[EMPREENDIMENTO]', coalesce(e.nome, 'empreendimento'));$a$,
          $a$  if e.nome is null then t := replace(t, ' no [EMPREENDIMENTO]', ''); end if;
  t := replace(t, '[EMPREENDIMENTO]', coalesce(e.nome, 'empreendimento'));$a$]];
  for i in 1 .. array_length(trocas, 1) loop
    if position(trocas[i][1] in d) = 0 then raise exception 'vma_render: trecho % não encontrado', i; end if;
    d := replace(d, trocas[i][1], trocas[i][2]);
  end loop;
  execute d;
end $do$;
