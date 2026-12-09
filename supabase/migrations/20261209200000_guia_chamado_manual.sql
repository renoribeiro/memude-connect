-- Guia do chamado manual (09/12/2026): o pop-up "passo a passo" que abre depois de agendar com chamado
-- pelo WhatsApp mostra o texto real de cada mensagem (o mesmo que o Connect manda) e se ela já saiu.
-- Só leitura: não muda nada no fluxo.
create or replace function public.visita_guia_manual(p_visita_id uuid)
returns jsonb language plpgsql stable security definer set search_path to '' as $function$
declare
  v public.visitas;
  corretor_nome text;
  saida jsonb := '{}'::jsonb;
  t record;
  conteudo text;
  envio record;
begin
  perform private.f1_exigir_comercial();
  select * into v from public.visitas where id = p_visita_id and deleted_at is null;
  if not found then raise exception 'Visita não encontrada' using errcode = '22023'; end if;
  -- Antes do aceite o corretor pode ainda não estar na visita: usa o do chamado em aberto
  select private.f1_nome_corretor(vc.corretor_id) into corretor_nome from public.visita_convites vc
   where vc.visita_id = v.id order by (vc.resposta is null) desc, vc.enviado_em desc limit 1;

  for t in select mt.metadata->>'chave' chave, mt.content from public.message_templates mt
            where mt.metadata->>'chave' in ('msg1', 'msg2a', 'msg2b', 'msg3', 'msg4', 'd1_corretor') loop
    conteudo := t.content;
    if v.corretor_id is null and corretor_nome is not null then
      conteudo := replace(conteudo, '[NOME DO CORRETOR]', corretor_nome);
    end if;
    select a.status, a.enviar_em, a.enviada_em, a.erro into envio from public.visita_mensagens_auto a
     where a.visita_id = v.id and a.template = t.chave
     order by a.criado_em desc limit 1;
    saida := saida || jsonb_build_object(t.chave, jsonb_build_object(
      'texto', private.vma_render(conteudo, v.id),
      'status', envio.status, 'enviar_em', envio.enviar_em, 'enviada_em', envio.enviada_em, 'erro', envio.erro));
  end loop;
  return saida;
end $function$;

revoke all on function public.visita_guia_manual(uuid) from public, anon;
grant execute on function public.visita_guia_manual(uuid) to authenticated;
