-- App do corretor: primeiro uso e detalhe da visita (04/12/2026).
-- A gaveta "Visita" do app mostra o perfil do cliente que a equipe passou ao corretor (visitas.customer_profile).
-- Recria corretor_minhas_visitas com o campo extra `customer_profile`; o resto é igual à versão de
-- 20261204140000_seguranca_app_corretor.sql (só as visitas do corretor logado, sem telefone nem e-mail do cliente).
-- Idempotente: pode rodar mais de uma vez.

create or replace function public.corretor_minhas_visitas(p_de date, p_ate date, p_status text[], p_sem_resultado boolean default false)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare cid uuid := private.conv_user_corretor((select auth.uid()));
begin
  if cid is null then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', v.id, 'data_visita', v.data_visita, 'horario_visita', v.horario_visita, 'status', v.status, 'online', v.online,
      'local_nome', v.local_nome, 'meeting_address', v.meeting_address, 'meeting_neighborhood', v.meeting_neighborhood,
      'lead_id', v.lead_id, 'leads', jsonb_build_object('nome', l.nome),
      -- Perfil do cliente escrito pela equipe ao agendar (texto livre; não inclui telefone nem e-mail do lead)
      'customer_profile', v.customer_profile,
      'empreendimentos', case when e.id is null then null else jsonb_build_object('nome', e.nome, 'imagem_url', e.imagem_url) end)
      order by v.data_visita, v.horario_visita)
    from public.visitas v
    left join public.leads l on l.id = v.lead_id
    left join public.empreendimentos e on e.id = v.empreendimento_id
    where v.corretor_id = cid and v.deleted_at is null
      and v.data_visita between p_de and p_ate
      and v.status = any (p_status)
      and (not p_sem_resultado or v.resultado_cliente is null)), '[]'::jsonb);
end $$;

-- Permissões explícitas: só usuário logado (a função filtra pelo corretor dele)
revoke all on function public.corretor_minhas_visitas(date, date, text[], boolean) from public, anon;
grant execute on function public.corretor_minhas_visitas(date, date, text[], boolean) to authenticated;

notify pgrst, 'reload schema';
