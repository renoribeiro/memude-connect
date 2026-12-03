-- Ficha única do cliente: o que faltava para ela ser igual em todo lugar (Conversas, app do corretor, Leads, CRM e
-- visita): a etapa do funil único, o resumo da IA de cada visita online (transcrição da Sala MeMude) e a nota que o
-- cliente deu ao atendimento. A equipe comercial vê tudo; o corretor, só dos clientes dele.

create or replace function public.cliente_ficha_extra(p_lead uuid)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare
  u uuid := auth.uid();
  cid uuid := private.conv_user_corretor(auth.uid());
  s record;
begin
  if u is null then raise exception 'Faça login' using errcode = '42501'; end if;
  if not private.is_comercial() and not (
       (cid is not null and exists (select 1 from public.visitas v where v.lead_id = p_lead and v.corretor_id = cid and v.deleted_at is null))
       or exists (select 1 from public.conversas c where c.lead_id = p_lead and c.dono_id = u)) then
    raise exception 'Sem acesso a este cliente' using errcode = '42501';
  end if;
  select * into s from private.funil_situacao(p_lead);
  return jsonb_build_object(
    'funil', jsonb_build_object('fase', s.fase, 'etapa', s.etapa),
    'visitas', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', v.id,
        'resumo_ia', nullif(btrim(sa.resumo), ''),
        'resumo_em', sa.processado_em,
        'nota_cliente', av.nota,
        'comentario_cliente', nullif(btrim(av.comentario), '')))
      from public.visitas v
      left join public.visita_sala sa on sa.visita_id = v.id
      left join public.visita_avaliacoes av on av.visita_id = v.id and av.respondida_em is not null
      where v.lead_id = p_lead and v.deleted_at is null
        and (private.is_comercial() or v.corretor_id = cid)
        and (nullif(btrim(sa.resumo), '') is not null or av.nota is not null)
    ), '[]'::jsonb));
end $$;

revoke all on function public.cliente_ficha_extra(uuid) from public, anon;
grant execute on function public.cliente_ficha_extra(uuid) to authenticated;
