-- 1) Status das visitas na planilha "CRM MeMude 2025" no padrão da equipe (09/12/2026).
--    O Connect gravava "Agendada / Realizada / No-show / Cancelada"; a equipe usa
--    "Visita Agendada / Visita Realizada / Lead furou / Tentando Remarcar / Cancelado / Desistiu"
--    (e rótulos de venda como "Comprou", "Documentação", "VENDEMOS").
--    - rótulo que a equipe pôs na planilha e ainda combina com o status do Connect é mantido;
--    - visita apagada no Connect vira "Cancelado" (e só atualiza linha que já existe).
-- 2) Renomear o lead pela tela de Conversas (equipe comercial).

create or replace function public.sheet_status_visita(p_status text)
returns text language sql immutable set search_path to '' as $function$
  select case p_status
    when 'aguardando_corretor' then 'Visita Agendada'
    when 'agendada' then 'Visita Agendada'
    when 'confirmada' then 'Visita Agendada'
    when 'realizada' then 'Visita Realizada'
    when 'no_show' then 'Lead furou'
    when 'reagendada' then 'Tentando Remarcar'
    when 'cancelada' then 'Cancelado'
    else initcap(replace(coalesce(p_status, ''), '_', ' ')) end;
$function$;

create or replace function private.sheet_linha_visita(p_id uuid)
returns jsonb language sql stable security definer set search_path to '' as $function$
  with b as (
    select v.planilha_extra as x, v.status as st, v.deleted_at is not null as apagada, jsonb_build_object(
      'nome', l.nome,
      'telefone', coalesce(l.telefone_exibicao, l.telefone),
      'data visita', to_char(v.data_visita, 'DD/MM/YYYY'),
      'fonte', coalesce(l.fonte, ''),
      'horario', to_char(v.horario_visita, 'HH24:MI:SS'),
      'imovel', coalesce(e.nome, ''),
      'local', coalesce(v.meeting_address, ''),
      'bairro', coalesce(v.meeting_neighborhood, ''),
      'corretor', coalesce(nullif(btrim(coalesce(p.first_name,'') || ' ' || coalesce(p.last_name,'')), ''), ''),
      'status', case
        when v.deleted_at is not null then 'Cancelado'
        when v.status = 'cancelada' and v.resultado_cliente = 'desistiu' then 'Desistiu'
        when v.status = 'no_show' and v.tentativas_remarcar > 0 then 'Tentando Remarcar'
        else public.sheet_status_visita(v.status) end,
      'data venda', coalesce(to_char(v.data_venda, 'DD/MM/YYYY'), ''),
      'follow up lucas', coalesce(nullif(concat_ws(' · ',
          case when v.avaliacao_lead is not null then 'Nota ' || v.avaliacao_lead || '/5' end,
          nullif(v.comentarios_lead, ''),
          case when nullif(v.feedback_corretor, '') is not null then 'Corretor: ' || v.feedback_corretor end,
          case when nullif(v.proximo_passo, '') is not null then 'Próximo passo: ' || v.proximo_passo end), ''), ''),
      'follow up no show', case when v.tentativas_remarcar > 0 then v.tentativas_remarcar::text else '' end,
      'ultima tentativa', coalesce(to_char(v.ultima_tentativa_remarcar at time zone 'America/Fortaleza', 'DD/MM/YYYY HH24:MI'), ''),
      'id_visita', v.id::text
    ) as j
    from public.visitas v
    join public.leads l on l.id = v.lead_id
    left join public.empreendimentos e on e.id = v.empreendimento_id
    left join public.corretores c on c.id = v.corretor_id
    left join public.profiles p on p.id = c.profile_id
    where v.id = p_id
  )
  select b.j
    || coalesce((select jsonb_object_agg(e.key, e.value) from jsonb_each(coalesce(b.x, '{}'::jsonb)) e
                 where b.j ? e.key and coalesce(b.j->>e.key, '') = ''), '{}'::jsonb)
    -- rótulo da equipe (ex.: "Comprou", "Documentação") vale enquanto combinar com o status do Connect
    || case when b.x ? 'status_label' and not b.apagada
              and coalesce(private.f1_status_visita_planilha(b.x->>'status_label'), b.st) = b.st
         then jsonb_build_object('status', b.x->>'status_label') else '{}'::jsonb end
  from b;
$function$;

-- Renomear o lead pela tela de Conversas (equipe comercial)
create or replace function public.conversa_renomear(p_conversa uuid, p_nome text)
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare
  u uuid := private.f1_exigir_comercial();
  c public.conversas;
  novo text := nullif(btrim(regexp_replace(coalesce(p_nome, ''), '\s+', ' ', 'g')), '');
begin
  if novo is null or length(novo) < 2 then raise exception 'Informe o nome (pelo menos 2 letras)' using errcode = '22023'; end if;
  if length(novo) > 120 then raise exception 'Nome muito longo (até 120 caracteres)' using errcode = '22023'; end if;
  select * into c from public.conversas where id = p_conversa;
  if not found then raise exception 'Conversa não encontrada' using errcode = 'P0002'; end if;
  if c.anotacoes then raise exception 'A conversa de Anotações não tem nome de cliente' using errcode = '22023'; end if;
  perform set_config('memude.fase1', '1', true);
  update public.conversas set nome_contato = novo
   where id = c.id or (c.lead_id is not null and lead_id = c.lead_id and not anotacoes);
  if c.lead_id is not null then
    update public.leads set nome = novo, updated_at = now() where id = c.lead_id and deleted_at is null;
  end if;
  return jsonb_build_object('nome', novo, 'lead_id', c.lead_id, 'por', u);
end $function$;
revoke all on function public.conversa_renomear(uuid, text) from public, anon;
grant execute on function public.conversa_renomear(uuid, text) to authenticated;
