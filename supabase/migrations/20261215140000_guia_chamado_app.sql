-- Passo a passo do chamado pelo app (o mesmo formato do chamado manual), para a SDR acompanhar a visita.
-- Só leitura: junta o que o Connect manda sozinho (mensagens ao cliente, aviso no grupo, lembretes ao corretor no app)
-- com o estado de cada passo. Não muda nada no fluxo.
create or replace function public.visita_guia_app(p_visita_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v public.visitas;
  cy public.visit_cycles;
  cfg public.fase1_config;
  msgs jsonb := '{}'::jsonb;
  t record;
  envio record;
  grupo jsonb;
  lembretes jsonb;
  app_corretor boolean;
begin
  perform private.f1_exigir_comercial();
  select * into v from public.visitas where id = p_visita_id and deleted_at is null;
  if not found then raise exception 'Visita não encontrada' using errcode = '22023'; end if;
  select * into cy from public.visit_cycles where visita_id = v.id;
  select * into cfg from public.fase1_config where id;

  -- Mensagens ao cliente: o texto já com os dados da visita e o último envio de cada modelo
  -- (MSG 3 e 3B são por corretor: vale a do corretor atual)
  for t in select mt.metadata->>'chave' chave, mt.content from public.message_templates mt
            where mt.metadata->>'chave' in ('msg1', 'msg2', 'msg3', 'msg3b', 'd3_cliente', 'd1_cliente', 'd0_cliente', 'm30_cliente',
                                            'realizada_cliente', 'noshow_cliente') loop
    select a.status, a.enviar_em, a.enviada_em, a.erro into envio from public.visita_mensagens_auto a
     where a.visita_id = v.id and a.template = t.chave
       and (t.chave not in ('msg3', 'msg3b') or a.chave = t.chave || ':' || v.corretor_id)
     order by a.criado_em desc limit 1;
    msgs := msgs || jsonb_build_object(t.chave, jsonb_build_object(
      'texto', private.vma_render(t.content, v.id),
      'status', envio.status, 'enviar_em', envio.enviar_em, 'enviada_em', envio.enviada_em, 'erro', envio.erro));
  end loop;

  -- Aviso no grupo da equipe (+1 visita agendada / reagendada), enviado sozinho
  select jsonb_build_object('status', g.status, 'template', g.template, 'enviado_em', g.enviado_em, 'erro', g.erro, 'criado_em', g.criado_em)
    into grupo from public.visita_grupo_avisos g where g.visita_id = v.id;

  -- Lembretes ao corretor no app (5 dias, véspera, 3 h e 30 min antes): quais já saíram
  select coalesce(jsonb_object_agg(l.chave, l.enviado_em), '{}'::jsonb) into lembretes
    from public.visita_lembretes_corretor l where l.visita_id = v.id and l.corretor_id = v.corretor_id;

  select p.user_id is not null into app_corretor
    from public.corretores co left join public.profiles p on p.id = co.profile_id where co.id = v.corretor_id;

  return jsonb_build_object(
    'mensagens', msgs,
    'grupo', grupo,
    'grupo_auto', coalesce(cfg.grupo_visita_auto, false),
    'lembretes_corretor', lembretes,
    'corretor_tem_app', coalesce(app_corretor, false),
    'automatico', coalesce(cy.chamado_automatico, false),
    'tentativas', cfg.chamado_tentativas,
    'reaviso_min', cfg.chamado_reaviso_min,
    'prazo_min', cfg.prazo_aceite_min,
    'reagendada', cy.previous_visita_id is not null
  );
end $$;

revoke all on function public.visita_guia_app(uuid) from public, anon;
grant execute on function public.visita_guia_app(uuid) to authenticated;
