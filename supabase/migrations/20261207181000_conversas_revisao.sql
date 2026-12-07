-- Revisão independente do pacote Conversas (07/12/2026):
-- 1) Mensagem automática da visita não tira mais a conversa do pós-visita de quem está com ela (closer, outro corretor):
--    só o aceite do corretor passa a conversa; as mensagens automáticas só acham ou criam.
-- 2) Corretor aceitou a visita (dois números): as mensagens programadas da SDR na conversa da qualificação são canceladas,
--    com aviso (o cliente agora fala com o corretor pelo pós-visita).
-- 3) Corretor só fala pelo número de pós-visita: se ele estiver desconectado, aparece o aviso em vez de usar a qualificação.
-- 4) Mensagens programadas: o corretor só vê as criadas depois que recebeu a conversa (como as mensagens).
-- 5) Conversa de anotações: não aceita mensagem programada (e uma antiga é cancelada, sem repetir para sempre).
-- 6) Lista: o corretor conta como não lidas só as mensagens desde que recebeu a conversa; a lista diz se é de anotações.

-- ---------- 1) Conversa do pós-visita: transferir só no aceite ----------
create or replace function private.conv_garantir_pos(p_lead uuid, p_dono uuid, p_motivo text, p_ator uuid, p_transferir boolean)
returns uuid language plpgsql security definer set search_path to '' as $$
declare
  l public.leads; n uuid; v_id uuid; v_dono uuid; q public.conversas;
begin
  select * into l from public.leads where id = p_lead and deleted_at is null;
  if l.id is null or l.telefone_chave is null or p_dono is null then return null; end if;

  select c.id, c.dono_id into v_id, v_dono from public.conversas c join public.conv_numeros x on x.id = c.numero_id
    where x.funcao = 'pos_visita' and x.ativo and x.telefone is not null and (c.lead_id = l.id or c.telefone_chave = l.telefone_chave)
    order by (x.status = 'aberto') desc, c.ultima_mensagem_em desc nulls last limit 1;
  if v_id is not null then
    -- Aceite: a conversa passa ao corretor. Mensagem automática: só passa se ninguém estiver com ela.
    if p_transferir or v_dono is null then
      perform private.conv_trocar_dono(v_id, p_dono, 'corretor', p_motivo, p_ator);
    end if;
    update public.conversas set arquivada = false, lead_id = coalesce(lead_id, l.id),
      etapa = case when etapa in ('novo', 'em_atendimento') then 'visita_marcada' else etapa end
    where id = v_id;
    return v_id;
  end if;

  select x.id into n from public.conv_numeros x where x.ativo and x.funcao = 'pos_visita' and x.telefone is not null
    order by (x.status = 'aberto') desc, (x.papel = 'principal') desc, x.criado_em limit 1;
  if n is null then return null; end if;

  select * into q from public.conversas c where c.lead_id = l.id or c.telefone_chave = l.telefone_chave
    order by c.ultima_mensagem_em desc nulls last limit 1;

  insert into public.conversas (numero_id, lead_id, telefone, telefone_chave, jid, nome_contato, dono_id, dono_papel, etapa,
    resumo_ia, temperatura, foto_url, foto_em)
  values (n, l.id, public.normalize_phone_canonical(l.telefone), l.telefone_chave,
    public.normalize_phone_canonical(l.telefone) || '@s.whatsapp.net', coalesce(q.nome_contato, l.nome), p_dono, 'corretor',
    'visita_marcada', q.resumo_ia, q.temperatura, q.foto_url, q.foto_em)
  on conflict (numero_id, telefone_chave) do update set arquivada = false
  returning id into v_id;
  insert into public.conversa_donos (conversa_id, dono_id, dono_papel, motivo, ator_id)
  values (v_id, p_dono, 'corretor', left(p_motivo, 200), p_ator);
  return v_id;
end $$;
revoke all on function private.conv_garantir_pos(uuid, uuid, text, uuid, boolean) from public, anon, authenticated;

-- Mensagens automáticas: só acham ou criam a conversa do pós-visita
do $do$
declare src text;
begin
  src := pg_get_functiondef('private.vma_conversa(uuid,uuid,text)'::regprocedure);
  if position('''Mensagem automática da visita'', p_autor, false)' in src) = 0 then
    src := replace(src, $a$private.conv_garantir_pos(l.id, corretor_uid, 'Mensagem automática da visita', p_autor)$a$,
                        $a$private.conv_garantir_pos(l.id, corretor_uid, 'Mensagem automática da visita', p_autor, false)$a$);
    if position('''Mensagem automática da visita'', p_autor, false)' in src) = 0 then raise exception 'vma_conversa: trecho não encontrado'; end if;
    execute src;
  end if;
end $do$;

-- ---------- 2) Aceite do corretor ----------
create or replace function private.conv_dono_por_convite()
returns trigger language plpgsql security definer set search_path to '' as $$
declare v public.visitas; uid uuid; c record; chave text; mp public.mensagens_programadas; corretor text;
begin
  if NEW.resposta is distinct from 'aceitou' or OLD.resposta is not distinct from 'aceitou' then return NEW; end if;
  select * into v from public.visitas where id = NEW.visita_id;
  select p.user_id into uid from public.corretores co join public.profiles p on p.id = co.profile_id where co.id = NEW.corretor_id;
  if v.lead_id is null or uid is null then return NEW; end if;
  select telefone_chave into chave from public.leads where id = v.lead_id;

  if private.conv_tem_pos() then
    -- Dois números: o corretor ganha a conversa do pós-visita; a da qualificação continua com a SDR
    perform private.conv_garantir_pos(v.lead_id, uid, 'Corretor aceitou a visita', auth.uid(), true);
    update public.conversas c set etapa = case when c.etapa in ('novo', 'em_atendimento') then 'visita_marcada' else c.etapa end,
      lead_id = coalesce(c.lead_id, v.lead_id)
    where (c.lead_id = v.lead_id or (c.lead_id is null and chave is not null and c.telefone_chave = chave))
      and exists (select 1 from public.conv_numeros x where x.id = c.numero_id and x.funcao <> 'pos_visita');
    -- Mensagens programadas pela qualificação não saem mais: o cliente agora fala com o corretor
    corretor := coalesce(private.conv_nome_usuario(uid), 'o corretor');
    for mp in
      update public.mensagens_programadas p set status = 'cancelada', atualizado_em = now(),
        motivo = 'O corretor ' || corretor || ' aceitou a visita e segue com o cliente pelo número de pós-visita.'
      where p.status in ('agendada', 'erro') and p.conversa_id in (
        select c.id from public.conversas c join public.conv_numeros x on x.id = c.numero_id
        where x.funcao <> 'pos_visita' and (c.lead_id = v.lead_id or (chave is not null and c.telefone_chave = chave)))
      returning p.*
    loop
      perform private.mp_avisar(mp, 'Mensagem programada cancelada',
        'O corretor ' || corretor || ' aceitou a visita e segue com o cliente pelo número de pós-visita.', false, true);
    end loop;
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

drop function if exists private.conv_garantir_pos(uuid, uuid, text, uuid);

-- ---------- 3) Corretor só pelo pós-visita ----------
create or replace function private.conv_numero_escolher(p_alvo text)
returns uuid language sql stable security definer set search_path to '' as $$
  select n.id from public.conv_numeros n
  where n.ativo and n.status = 'aberto'
    and (p_alvo <> 'pos_visita' or not private.conv_tem_pos() or n.funcao = 'pos_visita')
  order by private.conv_numero_serve(n.funcao, p_alvo) desc, (n.funcao = p_alvo) desc, (n.papel = 'principal') desc, n.criado_em
  limit 1;
$$;
revoke all on function private.conv_numero_escolher(text) from public, anon, authenticated;

-- ---------- 4) Mensagens programadas que o corretor vê ----------
drop policy if exists "Mensagens programadas de conversa visível" on public.mensagens_programadas;
create policy "Mensagens programadas de conversa visível" on public.mensagens_programadas for select to authenticated
  using (private.conv_pode_ver(conversa_id)
         and ((select private.is_comercial()) or criado_em >= private.conv_visivel_desde(conversa_id)));

create or replace function public.mensagens_programadas_listar(p_conversa uuid)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare u uuid := private.conv_exigir_ver(p_conversa); equipe boolean := private.is_comercial();
  desde timestamptz := case when private.is_comercial() then '-infinity'::timestamptz else private.conv_visivel_desde(p_conversa) end;
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', p.id, 'conversa_id', p.conversa_id, 'texto', p.texto, 'enviar_em', p.enviar_em, 'tentar_em', p.tentar_em,
      'status', p.status, 'tentativas', p.tentativas, 'erro', p.erro, 'autor_id', p.autor_id,
      'autor_nome', private.conv_nome_usuario(p.autor_id), 'criado_em', p.criado_em,
      'pode_editar', p.autor_id = u, 'pode_cancelar', p.autor_id = u or equipe) order by p.enviar_em, p.criado_em)
    from public.mensagens_programadas p
    where p.conversa_id = p_conversa and p.status in ('agendada', 'enviando', 'erro') and p.criado_em >= desde), '[]'::jsonb);
end $$;
revoke all on function public.mensagens_programadas_listar(uuid) from public, anon;
grant execute on function public.mensagens_programadas_listar(uuid) to authenticated;

-- ---------- 5) Anotações não têm mensagem programada ----------
do $do$
declare src text;
begin
  src := pg_get_functiondef('private.mp_motivo_bloqueio(uuid,uuid,uuid)'::regprocedure);
  if position('sem_programada_em_anotacoes' in src) = 0 then
    src := replace(src, $a$  if c.id is null then return 'A conversa não existe mais.'; end if;$a$,
      $a$  if c.id is null then return 'A conversa não existe mais.'; end if;
  if c.anotacoes then /* sem_programada_em_anotacoes */
    return 'Esta é a conversa de anotações do número: o Connect não envia mensagens aqui.';
  end if;$a$);
    if position('sem_programada_em_anotacoes' in src) = 0 then raise exception 'mp_motivo_bloqueio: trecho não encontrado'; end if;
    execute src;
  end if;
end $do$;
update public.mensagens_programadas p set status = 'cancelada', atualizado_em = now(),
  motivo = 'Esta é a conversa de anotações do número: o Connect não envia mensagens aqui.'
from public.conversas c where c.id = p.conversa_id and c.anotacoes and p.status in ('agendada', 'erro');

-- ---------- 6) Lista: não lidas do corretor desde que recebeu a conversa; marca de anotações ----------
drop function if exists public.conversas_listar(text, text, integer, uuid);
create function public.conversas_listar(p_filtro text default 'todas', p_busca text default null, p_limite integer default 200, p_etiqueta uuid default null)
 returns table(id uuid, numero_id uuid, numero_nome text, numero_status text, lead_id uuid, lead_nome text, lead_status text, telefone text,
   nome_contato text, dono_id uuid, dono_nome text, dono_papel text, etapa text, ultima_mensagem_em timestamp with time zone, ultima_previa text,
   ultima_direcao text, aguardando_desde timestamp with time zone, nao_lidas integer, temperatura text, resumo_ia text, sugestoes_abertas integer,
   alertas_abertos integer, arquivada boolean, foto_url text, fixada_em timestamp with time zone, marcada_nao_lida boolean, etiquetas jsonb,
   anotacoes boolean)
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare u uuid := auth.uid(); equipe boolean := private.is_comercial(); b text := nullif(btrim(coalesce(p_busca, '')), '');
begin
  if u is null then raise exception 'Faça login' using errcode = '42501'; end if;
  return query
  select c.id, c.numero_id, n.nome, n.status, c.lead_id, l.nome, l.status_atendimento,
    case when equipe then c.telefone else private.telefone_mascarado(c.telefone) end, c.nome_contato, c.dono_id, private.conv_nome_usuario(c.dono_id), c.dono_papel, c.etapa,
    c.ultima_mensagem_em, case when equipe or c.ultima_mensagem_em >= private.conv_visivel_desde(c.id) then c.ultima_previa end,
    c.ultima_direcao, c.aguardando_desde,
    (select count(*)::int from public.mensagens m where m.conversa_id = c.id and m.direcao = 'entrada'
       and m.criado_em > lr.desde),
    c.temperatura, c.resumo_ia,
    (select count(*)::int from public.ia_sugestoes s where s.conversa_id = c.id and s.status = 'aberta'),
    (select count(*)::int from public.conv_alertas a where a.conversa_id = c.id and a.resolvido_em is null),
    c.arquivada, c.foto_url,
    case when not c.arquivada then fx.fixada_em end,
    coalesce(lr.marcada_nao_lida, false),
    case when equipe then coalesce((
      select jsonb_agg(jsonb_build_object('id', e.id, 'nome', e.nome, 'cor', e.cor) order by lower(e.nome))
      from public.conversa_etiquetas ce join public.conv_etiquetas e on e.id = ce.etiqueta_id
      where ce.conversa_id = c.id), '[]'::jsonb) end,
    c.anotacoes
  from public.conversas c
  join public.conv_numeros n on n.id = c.numero_id
  left join public.leads l on l.id = c.lead_id
  -- Leitura de quem está logado; o corretor só conta o que chegou depois que recebeu a conversa
  left join lateral (select r.marcada_nao_lida,
      greatest(coalesce(r.lida_em, '-infinity'::timestamptz),
               case when equipe then '-infinity'::timestamptz else private.conv_visivel_desde(c.id) end) as desde
    from (select 1) um left join public.conversa_leituras r on r.conversa_id = c.id and r.user_id = u) lr on true
  left join public.conversa_fixadas fx on equipe and fx.conversa_id = c.id
  where (equipe or c.dono_id = u)
    and (case p_filtro
          when 'minhas' then c.dono_id = u and not c.arquivada /* minhas_sem_arquivo */
          when 'sdr' then c.dono_papel = 'sdr' and not c.arquivada and not c.anotacoes
          when 'corretores' then c.dono_papel = 'corretor' and not c.arquivada
          when 'sem_resposta' then c.aguardando_desde is not null and not c.arquivada
          when 'nao_lidas' then not c.arquivada and (coalesce(lr.marcada_nao_lida, false) or exists (
            select 1 from public.mensagens m where m.conversa_id = c.id and m.direcao = 'entrada' and m.criado_em > lr.desde))
          when 'arquivadas' then c.arquivada
          else not c.arquivada end)
    and (p_etiqueta is null or (equipe and exists (
          select 1 from public.conversa_etiquetas ce where ce.conversa_id = c.id and ce.etiqueta_id = p_etiqueta)))
    and (b is null or c.nome_contato ilike '%' || b || '%' or l.nome ilike '%' || b || '%'
         or equipe and c.telefone like '%' || regexp_replace(b, '\D', '', 'g') || '%' and length(regexp_replace(b, '\D', '', 'g')) >= 4)
  order by (fx.fixada_em is not null and not c.arquivada) desc, fx.fixada_em desc nulls last, c.ultima_mensagem_em desc nulls last
  limit least(greatest(coalesce(p_limite, 200), 1), 500);
end $function$;
revoke all on function public.conversas_listar(text, text, integer, uuid) from public, anon;
grant execute on function public.conversas_listar(text, text, integer, uuid) to authenticated, service_role;

notify pgrst, 'reload schema';
