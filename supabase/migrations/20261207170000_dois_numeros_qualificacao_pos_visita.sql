-- Dois números de WhatsApp no Connect (pedido do Ramon, 07/12/2026):
--   * Qualificação (antes da visita): SDR recebe e qualifica o lead.
--   * Pós-visita (corretores e closer): quando o corretor ACEITA a visita, o cliente ganha uma conversa nesse número,
--     já com o corretor como dono (o resumo e a temperatura da qualificação vão junto). A conversa da SDR fica com a SDR.
-- Sem número de pós-visita ativo, tudo continua como antes (um número só, a mesma conversa passa ao corretor).
--
-- Mensagens automáticas da visita:
--   msg1, msg2 e msg3 saem pela qualificação (a msg3 avisa de qual número o corretor vai chamar);
--   o resto (lembretes, dia da visita, pós-visita) sai pelo pós-visita depois do aceite; antes do aceite, pela qualificação.

-- ---------- Tipo de cada número ----------
alter table public.conv_numeros add column if not exists funcao text not null default 'geral';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'conv_numeros_funcao_check') then
    alter table public.conv_numeros add constraint conv_numeros_funcao_check check (funcao in ('geral', 'qualificacao', 'pos_visita'));
  end if;
end $$;

-- Existe número de pós-visita ativo? (define se o roteamento por número está ligado)
create or replace function private.conv_tem_pos()
returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.conv_numeros where ativo and funcao = 'pos_visita');
$$;

-- O número serve para o alvo? Sem pós-visita ativo, todo número serve para tudo.
create or replace function private.conv_numero_serve(p_funcao text, p_alvo text)
returns boolean language sql stable security definer set search_path to '' as $$
  select case
    when not private.conv_tem_pos() then true
    when p_alvo = 'pos_visita' then p_funcao = 'pos_visita'
    else p_funcao <> 'pos_visita' end;
$$;

-- Melhor número conectado para o alvo ('qualificacao' ou 'pos_visita')
create or replace function private.conv_numero_escolher(p_alvo text)
returns uuid language sql stable security definer set search_path to '' as $$
  select n.id from public.conv_numeros n
  where n.ativo and n.status = 'aberto' and private.conv_numero_serve(n.funcao, p_alvo)
  order by (n.funcao = p_alvo) desc, (n.papel = 'principal') desc, n.criado_em
  limit 1;
$$;

-- Telefone do número em formato legível: 5585997541983 → (85) 99754-1983
create or replace function private.conv_telefone_legivel(p text)
returns text language sql immutable set search_path to '' as $$
  select case
    when p is null then null
    when length(regexp_replace(p, '\D', '', 'g')) in (12, 13) and regexp_replace(p, '\D', '', 'g') like '55%' then
      '(' || substr(regexp_replace(p, '\D', '', 'g'), 3, 2) || ') '
        || substr(regexp_replace(p, '\D', '', 'g'), 5, length(regexp_replace(p, '\D', '', 'g')) - 8) || '-'
        || right(regexp_replace(p, '\D', '', 'g'), 4)
    else p end;
$$;

revoke all on function private.conv_tem_pos() from public, anon, authenticated;
revoke all on function private.conv_numero_serve(text, text) from public, anon, authenticated;
revoke all on function private.conv_numero_escolher(text) from public, anon, authenticated;
revoke all on function private.conv_telefone_legivel(text) from public, anon, authenticated;

-- ---------- Conversa do pós-visita para o lead (cria ou passa ao corretor) ----------
create or replace function private.conv_garantir_pos(p_lead uuid, p_dono uuid, p_motivo text, p_ator uuid)
returns uuid language plpgsql security definer set search_path to '' as $$
declare
  l public.leads; n uuid; v_id uuid; q public.conversas;
begin
  select * into l from public.leads where id = p_lead and deleted_at is null;
  if l.id is null or l.telefone_chave is null or p_dono is null then return null; end if;

  select c.id into v_id from public.conversas c join public.conv_numeros x on x.id = c.numero_id
    where x.funcao = 'pos_visita' and x.ativo and (c.lead_id = l.id or c.telefone_chave = l.telefone_chave)
    order by (x.status = 'aberto') desc, c.ultima_mensagem_em desc nulls last limit 1;
  if v_id is not null then
    perform private.conv_trocar_dono(v_id, p_dono, 'corretor', p_motivo, p_ator);
    update public.conversas set arquivada = false, lead_id = coalesce(lead_id, l.id),
      etapa = case when etapa in ('novo', 'em_atendimento') then 'visita_marcada' else etapa end
    where id = v_id;
    return v_id;
  end if;

  n := private.conv_numero_escolher('pos_visita');
  if n is null then
    select x.id into n from public.conv_numeros x where x.ativo and x.funcao = 'pos_visita'
      order by (x.papel = 'principal') desc, x.criado_em limit 1;
  end if;
  if n is null then return null; end if;

  -- O que a SDR já sabe do cliente vai junto (o corretor vê o resumo no topo da conversa)
  select * into q from public.conversas c where c.lead_id = l.id or c.telefone_chave = l.telefone_chave
    order by c.ultima_mensagem_em desc nulls last limit 1;

  insert into public.conversas (numero_id, lead_id, telefone, telefone_chave, jid, nome_contato, dono_id, dono_papel, etapa,
    resumo_ia, temperatura, foto_url, foto_em)
  values (n, l.id, public.normalize_phone_canonical(l.telefone), l.telefone_chave,
    public.normalize_phone_canonical(l.telefone) || '@s.whatsapp.net', coalesce(q.nome_contato, l.nome), p_dono, 'corretor',
    'visita_marcada', q.resumo_ia, q.temperatura, q.foto_url, q.foto_em)
  on conflict (numero_id, telefone_chave) do update set dono_id = excluded.dono_id, dono_papel = 'corretor', arquivada = false
  returning id into v_id;
  insert into public.conversa_donos (conversa_id, dono_id, dono_papel, motivo, ator_id)
  values (v_id, p_dono, 'corretor', left(p_motivo, 200), p_ator);
  return v_id;
end $$;
revoke all on function private.conv_garantir_pos(uuid, uuid, text, uuid) from public, anon, authenticated;

-- ---------- Corretor aceitou a visita ----------
create or replace function private.conv_dono_por_convite()
returns trigger language plpgsql security definer set search_path to '' as $$
declare v public.visitas; uid uuid; c record; chave text;
begin
  if NEW.resposta is distinct from 'aceitou' or OLD.resposta is not distinct from 'aceitou' then return NEW; end if;
  select * into v from public.visitas where id = NEW.visita_id;
  select p.user_id into uid from public.corretores co join public.profiles p on p.id = co.profile_id where co.id = NEW.corretor_id;
  if v.lead_id is null or uid is null then return NEW; end if;
  select telefone_chave into chave from public.leads where id = v.lead_id;

  if private.conv_tem_pos() then
    -- Dois números: o corretor ganha a conversa do pós-visita; a da qualificação continua com a SDR
    perform private.conv_garantir_pos(v.lead_id, uid, 'Corretor aceitou a visita', auth.uid());
    update public.conversas c set etapa = case when c.etapa in ('novo', 'em_atendimento') then 'visita_marcada' else c.etapa end,
      lead_id = coalesce(c.lead_id, v.lead_id)
    where (c.lead_id = v.lead_id or (c.lead_id is null and chave is not null and c.telefone_chave = chave))
      and exists (select 1 from public.conv_numeros x where x.id = c.numero_id and x.funcao <> 'pos_visita');
    return NEW;
  end if;

  for c in select id from public.conversas
           where lead_id = v.lead_id or (lead_id is null and chave is not null and telefone_chave = chave) loop
    perform private.conv_trocar_dono(c.id, uid, 'corretor', 'Corretor aceitou a visita', auth.uid());
    update public.conversas set arquivada = false, lead_id = coalesce(lead_id, v.lead_id),
      etapa = case when etapa in ('novo', 'em_atendimento') then 'visita_marcada' else etapa end
    where id = c.id;
  end loop;
  return NEW;
end $$;

-- ---------- Iniciar conversa: SDR pela qualificação; corretor e closer pelo pós-visita ----------
create or replace function public.conversa_iniciar(p_lead uuid, p_numero uuid default null)
returns uuid language plpgsql security definer set search_path to '' as $$
declare
  u uuid := auth.uid(); l public.leads; n public.conv_numeros; v_id uuid; equipe boolean := private.is_comercial();
  cid uuid := private.conv_user_corretor(auth.uid());
  hoje timestamptz := (date_trunc('day', now() at time zone 'America/Fortaleza')) at time zone 'America/Fortaleza';
  alvo text;
begin
  if u is null then raise exception 'Faça login' using errcode = '42501'; end if;
  select * into l from public.leads where id = p_lead and deleted_at is null;
  if not found then raise exception 'Lead não encontrado' using errcode = 'P0002'; end if;
  if not equipe and (cid is null or not exists (select 1 from public.visitas v where v.lead_id = l.id and v.corretor_id = cid and v.deleted_at is null and (v.status in ('agendada', 'confirmada') or (v.status = 'realizada' and v.data_visita >= current_date - 30 /* visita_recente */)) /* so_visita_aceita */)) then
    raise exception 'Você só pode iniciar conversa com clientes das suas visitas' using errcode = '42501';
  end if;
  if l.telefone_chave is null then raise exception 'Este lead não tem telefone válido' using errcode = '22023'; end if;

  alvo := case when not equipe or private.has_role(u, 'closer'::public.app_role) then 'pos_visita' else 'qualificacao' end;

  select x.id into v_id from (select c.id from public.conversas c join public.conv_numeros nn on nn.id = c.numero_id
    where (c.lead_id = l.id or c.telefone_chave = l.telefone_chave) /* por_lead_ou_telefone */
      and (case when p_numero is not null then c.numero_id = p_numero else private.conv_numero_serve(nn.funcao, alvo) end)
    order by c.ultima_mensagem_em desc nulls last limit 1) x;
  if v_id is not null then
    if not private.conv_pode_ver(v_id) then raise exception 'Este cliente já conversa com outra pessoa da equipe' using errcode = '42501'; end if;
    return v_id;
  end if;

  if p_numero is not null then
    select * into n from public.conv_numeros where id = p_numero and ativo and status = 'aberto';
  else
    select * into n from public.conv_numeros where id = private.conv_numero_escolher(alvo);
  end if;
  if n.id is null then
    raise exception '%', case when alvo = 'pos_visita' and private.conv_tem_pos()
      then 'O número de pós-visita não está conectado. Peça ao administrador para conectá-lo em Conversas → Números.'
      else 'Nenhum número conectado. Conecte um em Conversas → Números.' end using errcode = '22023';
  end if;
  if (select count(*) from public.conversa_donos d join public.conversas c on c.id = d.conversa_id
      where c.numero_id = n.id and d.motivo = 'Iniciada pela equipe' and d.criado_em >= hoje) >= 40 then
    raise exception 'Limite de 40 conversas novas por dia neste número (protege contra bloqueio). Tente amanhã ou use outro número.' using errcode = '22023';
  end if;

  insert into public.conversas (numero_id, lead_id, telefone, telefone_chave, jid, nome_contato, dono_id, dono_papel, etapa, ultima_mensagem_em)
  values (n.id, l.id, public.normalize_phone_canonical(l.telefone), l.telefone_chave,
    public.normalize_phone_canonical(l.telefone) || '@s.whatsapp.net', l.nome, u,
    case when not equipe then 'corretor' when private.has_role(u, 'closer'::public.app_role) then 'closer' else 'sdr' end,
    case when not equipe then 'visita_marcada' else 'em_atendimento' end /* etapa_inicial */, now())
  returning id into v_id;
  insert into public.conversa_donos (conversa_id, dono_id, dono_papel, motivo, ator_id)
  select v_id, dono_id, dono_papel, 'Iniciada pela equipe', u from public.conversas where id = v_id;
  return v_id;
end $$;
revoke all on function public.conversa_iniciar(uuid, uuid) from public, anon;
grant execute on function public.conversa_iniciar(uuid, uuid) to authenticated;

-- ---------- Conversa usada pelas mensagens automáticas da visita ----------
create or replace function private.vma_conversa(p_visita uuid, p_autor uuid, p_template text default null)
returns uuid language plpgsql security definer set search_path to '' as $$
declare
  v public.visitas; l public.leads; n public.conv_numeros; v_id uuid; dono uuid; papel text; alvo text; corretor_uid uuid;
  hoje timestamptz := (date_trunc('day', now() at time zone 'America/Fortaleza')) at time zone 'America/Fortaleza';
begin
  select * into v from public.visitas where id = p_visita;
  select * into l from public.leads where id = v.lead_id and deleted_at is null;
  if l.id is null or l.telefone_chave is null then raise exception 'Cliente sem telefone válido'; end if;
  select p.user_id into corretor_uid from public.corretores co join public.profiles p on p.id = co.profile_id
    where co.id = v.corretor_id and v.status in ('agendada', 'confirmada', 'realizada', 'no_show');

  alvo := case when coalesce(p_template, '') in ('msg1', 'msg2', 'msg3') or corretor_uid is null then 'qualificacao' else 'pos_visita' end;

  if alvo = 'pos_visita' and private.conv_tem_pos() then
    v_id := private.conv_garantir_pos(l.id, corretor_uid, 'Mensagem automática da visita', p_autor);
    if v_id is null then raise exception 'Número de pós-visita indisponível'; end if;
    return v_id;
  end if;

  select c.id into v_id from public.conversas c join public.conv_numeros x on x.id = c.numero_id
    where (c.lead_id = l.id or c.telefone_chave = l.telefone_chave) and x.ativo and x.status = 'aberto'
      and private.conv_numero_serve(x.funcao, 'qualificacao')
    order by (x.funcao = 'qualificacao') desc, (x.papel = 'principal') desc, c.ultima_mensagem_em desc nulls last limit 1;
  if v_id is not null then return v_id; end if;

  select * into n from public.conv_numeros where id = private.conv_numero_escolher('qualificacao');
  if n.id is null then raise exception 'Nenhum número conectado em Conversas → Números'; end if;
  if (select count(*) from public.conversa_donos d join public.conversas c on c.id = d.conversa_id
      where c.numero_id = n.id and d.motivo in ('Iniciada pela equipe', 'Mensagem automática da visita') and d.criado_em >= hoje) >= 40 then
    raise exception 'Limite de 40 conversas novas por dia neste número';
  end if;
  -- Com dois números a conversa da qualificação fica com quem agendou; com um número só, passa ao corretor (como antes)
  if corretor_uid is not null and v.status in ('agendada', 'confirmada') and not private.conv_tem_pos() then
    dono := corretor_uid; papel := 'corretor';
  else
    dono := p_autor; papel := case when private.has_role(p_autor, 'closer'::public.app_role) then 'closer' else 'sdr' end;
  end if;
  insert into public.conversas (numero_id, lead_id, telefone, telefone_chave, jid, nome_contato, dono_id, dono_papel, etapa, ultima_mensagem_em)
  values (n.id, l.id, public.normalize_phone_canonical(l.telefone), l.telefone_chave,
    public.normalize_phone_canonical(l.telefone) || '@s.whatsapp.net', l.nome, dono, papel, 'visita_marcada', now())
  returning id into v_id;
  insert into public.conversa_donos (conversa_id, dono_id, dono_papel, motivo, ator_id)
  values (v_id, dono, papel, 'Mensagem automática da visita', p_autor);
  return v_id;
end $$;
revoke all on function private.vma_conversa(uuid, uuid, text) from public, anon, authenticated;
drop function if exists private.vma_conversa(uuid, uuid);

-- ---------- Envio das mensagens automáticas: número certo + aviso do número do corretor na msg3 ----------
create or replace function public.vma_reivindicar(p_limite integer default 10)
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare
  r public.visita_mensagens_auto; v public.visitas; cfg public.fase1_config; tpl record; texto text; autor uuid; conv uuid;
  n public.conv_numeros; c public.conversas; ultima record; assinatura text; msg uuid; saida jsonb := '[]'::jsonb; valida boolean;
  pos_tel text;
begin
  select * into cfg from public.fase1_config where id;
  update public.visita_mensagens_auto set status = 'agendada' where status = 'enviando' and reivindicada_em < now() - interval '10 minutes';
  if not coalesce(cfg.mensagens_auto, false) then
    update public.visita_mensagens_auto set status = 'cancelada', erro = 'Envio automático desligado'
      where status = 'agendada' and enviar_em <= now();
    return saida;
  end if;
  -- Só as mensagens ligadas nos Ajustes saem; as outras são canceladas
  update public.visita_mensagens_auto set status = 'cancelada', erro = 'Mensagem desligada nos Ajustes'
    where status = 'agendada' and enviar_em <= now() and not (template = any (coalesce(cfg.mensagens_auto_modelos, '{}'::text[])));

  for r in
    update public.visita_mensagens_auto set status = 'enviando', tentativas = tentativas + 1, reivindicada_em = now()
    where id in (select id from public.visita_mensagens_auto where status = 'agendada' and enviar_em <= now()
                 order by enviar_em limit least(greatest(p_limite, 1), 20) for update skip locked)
    returning *
  loop
    begin
      select * into v from public.visitas where id = r.visita_id;
      valida := v.id is not null and v.deleted_at is null and case
        when r.template in ('d3_cliente', 'd2_cliente', 'd1_cliente', 'd0_cliente', 'm30_cliente') then v.status in ('aguardando_corretor', 'agendada', 'confirmada')
          and private.f1_inicio(v.data_visita, v.horario_visita) > now()
        when r.template in ('msg3', 'msg3b') then v.status in ('agendada', 'confirmada') and r.chave like '%:' || v.corretor_id
        when r.template = 'realizada_cliente' then v.status = 'realizada'
        when r.template = 'noshow_cliente' then v.status = 'no_show'
        else v.status in ('aguardando_corretor', 'agendada', 'confirmada') end;
      select content, metadata->>'quem' as quem into tpl from public.message_templates
        where metadata->>'chave' = r.template and is_active limit 1;
      if not coalesce(valida, false) or tpl.content is null then
        update public.visita_mensagens_auto set status = 'cancelada', erro = case when tpl.content is null then 'Modelo desativado' end where id = r.id;
        continue;
      end if;
      texto := private.vma_render(tpl.content, v.id);
      -- Dois números: a msg3 (pela qualificação) avisa de qual número o corretor vai chamar
      if r.template = 'msg3' and private.conv_tem_pos() then
        select private.conv_telefone_legivel(x.telefone) into pos_tel from public.conv_numeros x
          where x.ativo and x.funcao = 'pos_visita' order by (x.status = 'aberto') desc, (x.papel = 'principal') desc, x.criado_em limit 1;
        texto := texto || E'\n\n' || case when pos_tel is not null
          then 'Ele vai falar com você pelo nosso número de atendimento da visita: ' || pos_tel || '. Pode salvar o contato!'
          else 'Ele vai falar com você pelo nosso número de atendimento da visita.' end;
      end if;
      autor := case when tpl.quem = 'closer' then coalesce(cfg.closer_user_id, v.criado_por) else coalesce(v.criado_por, cfg.closer_user_id) end;
      autor := coalesce(autor, cfg.responsaveis[1]);
      conv := private.vma_conversa(v.id, autor, r.template);
      select * into c from public.conversas where id = conv;
      select * into n from public.conv_numeros where id = c.numero_id;
      if n.status <> 'aberto' then raise exception 'Número desconectado'; end if;
      select m.autor_id, m.criado_em into ultima from public.mensagens m
        where m.conversa_id = conv and m.direcao = 'saida' and m.status <> 'erro' order by m.criado_em desc limit 1;
      assinatura := case when false /* assinatura_sempre */ then null
        else '*' || coalesce(split_part(private.conv_nome_usuario(autor), ' ', 1), 'Equipe') || ' · ' || private.conv_rotulo_papel(autor) || '*' end;
      msg := public.conv_mensagem_saida(jsonb_build_object('conversa_id', conv, 'autor_id', autor,
        'autor_nome', private.conv_nome_usuario(autor), 'tipo', 'texto', 'texto', texto));
      update public.visita_mensagens_auto set conversa_id = conv, mensagem_id = msg where id = r.id;
      saida := saida || jsonb_build_object('id', r.id, 'mensagem_id', msg, 'instancia', n.instancia, 'telefone', c.telefone,
        'texto', case when assinatura is null then texto else assinatura || E'\n' || texto end);
    exception when others then
      update public.visita_mensagens_auto set
        status = case when r.tentativas >= 3 then 'erro' else 'agendada' end,
        enviar_em = now() + interval '10 minutes', erro = left(sqlerrm, 300)
      where id = r.id;
    end;
  end loop;
  return saida;
end $function$;
revoke all on function public.vma_reivindicar(integer) from public, anon, authenticated;
grant execute on function public.vma_reivindicar(integer) to service_role;

-- MSG 3B (passagem) vale para um número ou dois: não diz mais "aqui mesmo, neste número"
update public.message_templates
set content = replace(content, 'A conversa continua aqui mesmo, neste número, e é quem vai te receber na visita.',
                               'A conversa com ele é por este número, e é ele quem vai te receber na visita.')
where metadata->>'chave' = 'msg3b' and content like '%A conversa continua aqui mesmo, neste número%';
