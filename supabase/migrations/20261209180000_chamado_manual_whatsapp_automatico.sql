-- Chamado manual (WhatsApp) automático (09/12/2026, caso Lara):
--   * ao chamar o corretor pelo WhatsApp, o Connect manda sozinho a MSG 2A (SIM/NÃO) pelo chip de Qualificação;
--   * a resposta dele (SIM ou NÃO) é lida e registrada sozinha; a SDR é avisada (se não der para ler, ela registra);
--   * aceito, o corretor recebe a MSG 2B (confirmação + manual do corretor).

-- 1) Resposta do corretor: o mesmo processo da tela, chamável pelo sistema (ator informado)
create or replace function private.visita_resposta_corretor_exec(p_visita_id uuid, p_aceitou boolean, p_observacao text, p_ator uuid)
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare
  ator uuid := p_ator;
  v public.visitas;
  pend public.visita_convites;
begin
  perform set_config('memude.fase1', '1', true);
  v := private.f1_visita(p_visita_id);
  if v.status <> 'aguardando_corretor' then
    raise exception 'Esta visita não está aguardando resposta de corretor' using errcode = '22023';
  end if;
  select * into pend from public.visita_convites where visita_id = v.id and resposta is null for update;
  if not found then raise exception 'Não há convite pendente para esta visita' using errcode = '22023'; end if;

  if p_aceitou then
    perform private.f1_validar_corretor(pend.corretor_id, v.data_visita, v.horario_visita, v.id);
    update public.visita_convites set resposta = 'aceitou', respondido_em = now() where id = pend.id;
    update public.visit_cycles set match_status = 'accepted', broker_confirmed = true, updated_at = now() where visita_id = v.id;
    update public.visitas set corretor_id = pend.corretor_id where id = v.id and corretor_id is distinct from pend.corretor_id;
    perform private.f1_status(v.id, 'agendada', ator, p_observacao,
      jsonb_build_object('corretor_id', pend.corretor_id, 'corretor', private.f1_nome_corretor(pend.corretor_id), 'resposta', 'aceitou'));
    perform private.f1_fechar_tarefas(v.id, array['aceite_corretor'], 'concluida', ator, 'Corretor aceitou');
    perform private.f1_tarefas_confirmacao(v.id);
    update public.leads set status = 'visita_agendada'::public.lead_status
    where id = v.lead_id and status::text in ('novo','buscando_corretor','corretor_designado','follow_up','cancelado');
    return jsonb_build_object('visita_id', v.id, 'status', 'agendada');
  end if;

  update public.visita_convites set resposta = 'recusou', respondido_em = now() where id = pend.id;
  update public.visitas set corretor_id = null where id = v.id;
  perform private.f1_evento(v.id, 'f1_resposta_corretor', jsonb_build_object('corretor_id', pend.corretor_id,
    'corretor', private.f1_nome_corretor(pend.corretor_id), 'resposta', 'recusou', 'observacao', p_observacao), ator);
  perform private.f1_fechar_tarefas(v.id, array['aceite_corretor'], 'concluida', ator, 'Corretor recusou');
  if exists (select 1 from public.visit_cycles where visita_id = v.id and chamado_automatico) then /* chamado_auto_recusa */
    perform private.chamado_proximo(v.id, ator);
  end if;
  return jsonb_build_object('visita_id', v.id, 'status', 'aguardando_corretor', 'recusou', pend.corretor_id);
end $function$;

create or replace function public.visita_resposta_corretor(p_visita_id uuid, p_aceitou boolean, p_observacao text default null)
returns jsonb language plpgsql security definer set search_path to '' as $function$
begin
  return private.visita_resposta_corretor_exec(p_visita_id, p_aceitou, p_observacao, private.f1_exigir_comercial());
end $function$;

-- 2) Conversa com o corretor no chip de Qualificação (onde chegam o chamado e a resposta dele)
create or replace function private.vma_conversa_corretor(p_corretor uuid, p_autor uuid)
returns uuid language plpgsql security definer set search_path to '' as $function$
declare tel text; chave text; nome text; n public.conv_numeros; v_id uuid; papel text;
begin
  select coalesce(nullif(btrim(c.whatsapp), ''), c.telefone), private.f1_nome_corretor(c.id) into tel, nome
    from public.corretores c where c.id = p_corretor;
  chave := public.normalize_phone_key(tel);
  tel := public.normalize_phone_canonical(tel);
  if chave is null or tel is null then raise exception 'Corretor sem WhatsApp cadastrado'; end if;
  select c.id into v_id from public.conversas c join public.conv_numeros x on x.id = c.numero_id
    where c.telefone_chave = chave and not c.anotacoes and x.ativo and x.status = 'aberto'
    order by (x.funcao = 'qualificacao') desc, c.ultima_mensagem_em desc nulls last limit 1;
  if v_id is not null then return v_id; end if;
  select * into n from public.conv_numeros where id = private.conv_numero_escolher('qualificacao');
  if n.id is null then raise exception 'Nenhum número conectado em Conversas → Números'; end if;
  papel := case when private.has_role(p_autor, 'closer'::public.app_role) then 'closer' else 'sdr' end;
  insert into public.conversas (numero_id, lead_id, telefone, telefone_chave, jid, nome_contato, dono_id, dono_papel, etapa, ultima_mensagem_em)
  values (n.id, null, tel, chave, tel || '@s.whatsapp.net', left('Corretor · ' || coalesce(nome, 'parceiro'), 80), p_autor, papel, 'em_atendimento', now())
  on conflict (numero_id, telefone_chave) do nothing
  returning id into v_id;
  if v_id is null then
    select c.id into v_id from public.conversas c where c.numero_id = n.id and c.telefone_chave = chave;
    return v_id;
  end if;
  insert into public.conversa_donos (conversa_id, dono_id, dono_papel, motivo, ator_id)
  values (v_id, p_autor, papel, 'Chamado do corretor', p_autor);
  return v_id;
end $function$;

-- 3) Envio: MSG 2A (chamado) e MSG 2B (aceite) vão para o corretor, não para o cliente
do $do$
declare src text;
begin
  src := pg_get_functiondef('public.vma_reivindicar(integer)'::regprocedure);
  if position('msg2a_corretor' in src) = 0 then
    src := replace(src,
      $a$        when r.template in ('msg3', 'msg3b') then$a$,
      $a$        when r.template = 'msg2a' then v.status = 'aguardando_corretor' /* msg2a_corretor */
          and exists (select 1 from public.visita_convites vc where vc.visita_id = v.id and vc.resposta is null
                      and vc.canal = 'whatsapp' and r.chave = 'msg2a:' || vc.corretor_id)
        when r.template = 'msg2b' then v.status in ('agendada', 'confirmada') and r.chave like '%:' || v.corretor_id
        when r.template in ('msg3', 'msg3b') then$a$);
    src := replace(src,
      $a$      conv := private.vma_conversa(v.id, autor, r.template);$a$,
      $a$      conv := case when r.template in ('msg2a', 'msg2b')
        then private.vma_conversa_corretor(split_part(r.chave, ':', 2)::uuid, autor)
        else private.vma_conversa(v.id, autor, r.template) end;$a$);
    if position('msg2a_corretor' in src) = 0 or position('vma_conversa_corretor' in src) = 0 then
      raise exception 'vma_reivindicar: trecho não encontrado';
    end if;
    execute src;
  end if;
end $do$;

-- 4) Programa o chamado (ao convidar) e a confirmação (ao aceitar) no chamado manual
create or replace function private.chamado_manual_mensagens()
returns trigger language plpgsql security definer set search_path to '' as $function$
begin
  if NEW.canal is distinct from 'whatsapp' then return NEW; end if;
  if TG_OP = 'INSERT' and NEW.resposta is null then
    perform private.vma_agendar(NEW.visita_id, 'msg2a:' || NEW.corretor_id, 'msg2a', now(), true);
  elsif TG_OP = 'UPDATE' and NEW.resposta = 'aceitou' and OLD.resposta is distinct from 'aceitou' then
    perform private.vma_agendar(NEW.visita_id, 'msg2b:' || NEW.corretor_id, 'msg2b', now() + interval '20 seconds', false);
  end if;
  return NEW;
exception when others then
  raise warning 'chamado manual: mensagem ao corretor não programada: %', sqlerrm;
  return NEW;
end $function$;

drop trigger if exists chamado_manual_mensagens on public.visita_convites;
create trigger chamado_manual_mensagens after insert or update of resposta on public.visita_convites
for each row execute function private.chamado_manual_mensagens();

-- 5) Resposta SIM/NÃO do corretor pelo WhatsApp registrada sozinha
create or replace function private.chamado_resposta_whatsapp()
returns trigger language plpgsql security definer set search_path to '' as $function$
declare
  chave text; cid uuid; pend record; n int; txt text; primeira text; aceitou boolean; nome text; cfg public.fase1_config;
begin
  if NEW.direcao <> 'entrada' or coalesce(btrim(NEW.texto), '') = '' or length(btrim(NEW.texto)) > 60 then return NEW; end if;
  txt := btrim(regexp_replace(private.f1_norm(NEW.texto), '[^a-z ]', ' ', 'g'));
  primeira := split_part(regexp_replace(txt, '\s+', ' ', 'g'), ' ', 1);
  aceitou := case
    when primeira in ('sim', 's', 'confirmo', 'aceito', 'ok', 'okay', 'fechado', 'beleza', 'topo') then true
    when primeira in ('nao', 'n', 'recuso', 'negativo') then false end;
  if aceitou is null then return NEW; end if;

  select c.telefone_chave into chave from public.conversas c where c.id = NEW.conversa_id;
  select co.id into cid from public.corretores co
    where co.deleted_at is null and public.normalize_phone_key(coalesce(nullif(btrim(co.whatsapp), ''), co.telefone)) = chave
    limit 1;
  if cid is null then return NEW; end if;

  select count(*) into n from public.visita_convites vc join public.visitas v on v.id = vc.visita_id
   where vc.corretor_id = cid and vc.resposta is null and vc.canal = 'whatsapp' and v.deleted_at is null
     and v.status = 'aguardando_corretor' and vc.enviado_em > now() - interval '2 days';
  if n = 0 then return NEW; end if;
  select * into cfg from public.fase1_config where id;
  nome := coalesce(private.f1_nome_corretor(cid), 'O corretor');

  if n > 1 then
    -- Mais de um chamado em aberto para o mesmo corretor: a SDR decide qual
    perform private.notificar(array(select distinct x from unnest(array(
        select v.criado_por from public.visita_convites vc join public.visitas v on v.id = vc.visita_id
         where vc.corretor_id = cid and vc.resposta is null and vc.canal = 'whatsapp' and v.status = 'aguardando_corretor'
      ) || cfg.closer_user_id) x where x is not null), 'system_alert',
      nome || ' respondeu "' || left(btrim(NEW.texto), 30) || '"',
      'Ele tem mais de um chamado em aberto. Registre a resposta na visita certa.', null, null,
      jsonb_build_object('tipo', 'chamado_resposta_ambigua'), '/hoje', true);
    return NEW;
  end if;

  select vc.visita_id, v.criado_por, v.lead_id into pend from public.visita_convites vc join public.visitas v on v.id = vc.visita_id
   where vc.corretor_id = cid and vc.resposta is null and vc.canal = 'whatsapp' and v.status = 'aguardando_corretor'
     and v.deleted_at is null and vc.enviado_em > now() - interval '2 days'
   limit 1;
  begin
    perform private.visita_resposta_corretor_exec(pend.visita_id, aceitou,
      'Resposta do corretor pelo WhatsApp: "' || left(btrim(NEW.texto), 60) || '"', coalesce(pend.criado_por, cfg.closer_user_id));
    perform private.notificar(array[coalesce(pend.criado_por, cfg.closer_user_id)], 'new_visit',
      nome || case when aceitou then ' aceitou a visita pelo WhatsApp' else ' recusou a visita pelo WhatsApp' end,
      case when aceitou then 'A visita está agendada e o cliente foi avisado.' else 'Escolha o próximo corretor.' end,
      pend.lead_id, pend.visita_id, jsonb_build_object('tipo', 'chamado_resposta_whatsapp'), '/hoje?visita=' || pend.visita_id, true);
  exception when others then
    perform private.notificar(array[coalesce(pend.criado_por, cfg.closer_user_id)], 'system_alert',
      nome || ' respondeu "' || left(btrim(NEW.texto), 30) || '" pelo WhatsApp',
      'Não consegui registrar sozinho: ' || left(sqlerrm, 160) || '. Registre a resposta na visita.',
      pend.lead_id, pend.visita_id, jsonb_build_object('tipo', 'chamado_resposta_erro'), '/hoje?visita=' || pend.visita_id, true);
  end;
  return NEW;
exception when others then
  raise warning 'resposta do corretor pelo WhatsApp não lida: %', sqlerrm;
  return NEW;
end $function$;

drop trigger if exists chamado_resposta_whatsapp on public.mensagens;
create trigger chamado_resposta_whatsapp after insert on public.mensagens
for each row when (NEW.direcao = 'entrada') execute function private.chamado_resposta_whatsapp();

-- 6) Liga as duas mensagens do corretor nos modelos automáticos
update public.fase1_config set mensagens_auto_modelos = (
  select array_agg(distinct m order by m) from unnest(coalesce(mensagens_auto_modelos, '{}'::text[]) || array['msg2a', 'msg2b']) m)
where id;
