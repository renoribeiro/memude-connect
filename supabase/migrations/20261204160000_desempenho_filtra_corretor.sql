-- M10 (auditoria do app do corretor): no app, o tempo de resposta só percorre as conversas do próprio corretor
-- (antes percorria as mensagens de todos e só depois filtrava). Aplicado em 04/12/2026.
do $$
declare def text;
begin
  def := pg_get_functiondef('public.conversas_desempenho(integer)'::regprocedure);
  if position('/* so_do_corretor */' in def) = 0 then
    def := replace(def, $a$    where m.direcao = 'entrada' and m.criado_em >= desde$a$,
                        $a$    where m.direcao = 'entrada' and m.criado_em >= desde and (equipe or c.dono_id = u) /* so_do_corretor */$a$);
    if position('/* so_do_corretor */' in def) = 0 then raise exception 'conversas_desempenho: trecho não encontrado'; end if;
    execute def;
  end if;
end $$;
