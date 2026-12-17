-- Dashboard: visita remarcada do mesmo cliente conta UMA vez (só a última).
-- A visita que foi substituída por uma nova (visit_cycles.previous_visita_id, mesmo cliente, nova ainda ativa) sai das contagens.
-- Vale para o fluxo novo (anterior fica "reagendada") e para o antigo (anterior ficava "cancelada").

create or replace function private.visita_substituida(p_id uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select exists (
    select 1 from public.visit_cycles cy
    join public.visitas n on n.id = cy.visita_id and n.deleted_at is null
    join public.visitas o on o.id = cy.previous_visita_id
    where cy.previous_visita_id = p_id and n.lead_id = o.lead_id
  );
$$;
revoke all on function private.visita_substituida(uuid) from public, anon, authenticated;

do $do$
declare d text; trocas text[][]; i int;
begin
  -- Números do painel (agendadas, realizadas, no-show, canceladas, futuras)
  d := pg_get_functiondef('private.painel_numeros'::regproc);
  trocas := array[
    array[$a$    where vi.deleted_at is null and vi.data_visita between p_de and p_ate
  ), s as ($a$,
          $a$    where vi.deleted_at is null and vi.data_visita between p_de and p_ate
      and not private.visita_substituida(vi.id) /* remarcada_conta_uma */
  ), s as ($a$]];
  for i in 1 .. array_length(trocas, 1) loop
    if position(trocas[i][1] in d) = 0 then raise exception 'painel_numeros: trecho % não encontrado', i; end if;
    d := replace(d, trocas[i][1], trocas[i][2]);
  end loop;
  execute d;

  -- Apresentação (visitas do período e evolução de 6 meses)
  d := pg_get_functiondef('public.painel_apresentacao'::regproc);
  trocas := array[
    array[$a$    where vi.deleted_at is null and vi.data_visita between p_de and p_ate
  )$a$,
          $a$    where vi.deleted_at is null and vi.data_visita between p_de and p_ate
      and not private.visita_substituida(vi.id) /* remarcada_conta_uma */
  )$a$],
    array[$a$(select count(*) from public.visitas x where x.deleted_at is null and x.data_visita >= m::date$a$,
          $a$(select count(*) from public.visitas x where x.deleted_at is null and not private.visita_substituida(x.id) and x.data_visita >= m::date$a$]];
  for i in 1 .. array_length(trocas, 1) loop
    if position(trocas[i][1] in d) = 0 then raise exception 'painel_apresentacao: trecho % não encontrado', i; end if;
    d := replace(d, trocas[i][1], trocas[i][2]);
  end loop;
  execute d;
end $do$;
