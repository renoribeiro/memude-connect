-- Segurança do app do corretor (auditoria de 04/12/2026, itens C1, C2, A1–A3, M1–M4, B6, B13).
-- Regra de ouro: o corretor nunca vê o telefone do cliente, nem na tela nem fora dela (console, tempo real, API).

-- C1a) Telefone e jid da conversa: só funções do servidor leem. A API (e o tempo real, que respeita permissão por
--      coluna) entrega todas as outras colunas. A equipe lê o telefone por conversa_telefone().
revoke select on public.conversas from anon, authenticated;
grant select (id, numero_id, lead_id, nome_contato, dono_id, dono_papel, etapa, ultima_mensagem_em, ultima_previa,
  ultima_direcao, aguardando_desde, resumo_ia, temperatura, ia_pendente_desde, ia_analisada_em, arquivada, criada_em,
  ia_falta, foto_url, foto_em, arquivada_em, funil_etapa, funil_fase) on public.conversas to authenticated;

create or replace function public.conversa_telefone(p_conversa uuid)
returns text language plpgsql stable security definer set search_path to '' as $$
begin
  if not private.is_comercial() then raise exception 'Acesso restrito à equipe comercial' using errcode = '42501'; end if;
  return (select telefone from public.conversas where id = p_conversa);
end $$;
revoke all on function public.conversa_telefone(uuid) from public, anon;
grant execute on function public.conversa_telefone(uuid) to authenticated;

-- C1b) conversa_preparar_envio deixa de devolver telefone e jid (a Edge Function conversas-enviar lê com a chave do servidor).
do $$
declare def text;
begin
  def := pg_get_functiondef('public.conversa_preparar_envio(uuid)'::regprocedure);
  if position('''telefone'', c.telefone' in def) > 0 then
    def := replace(def, $a$'instancia', n.instancia, 'jid', c.jid, 'telefone', c.telefone, 'autor_id'$a$, $a$'instancia', n.instancia, 'autor_id'$a$);
    if position('c.telefone' in def) > 0 then raise exception 'conversa_preparar_envio: trecho não encontrado'; end if;
    execute def;
  end if;
end $$;

-- C1c) Leads: o corretor deixa de ler a tabela leads (ela tem telefone e e-mail). O que ele precisa vem por funções.
--      A3: some também a regra antiga que deixava o corretor designado editar e apagar o lead.
drop policy if exists "Conversas: dono da conversa vê o lead" on public.leads;
drop policy if exists "Consolidated leads access policy" on public.leads;

-- Quem pode ver dados (sem telefone) do cliente: equipe, dono de conversa dele ou corretor de uma visita dele.
create or replace function private.pode_ver_cliente(p_lead uuid)
returns boolean language sql stable security definer set search_path to '' as $$
  select private.is_comercial()
    or exists (select 1 from public.conversas c where c.lead_id = p_lead and c.dono_id = (select auth.uid()))
    or exists (select 1 from public.visitas v where v.lead_id = p_lead and v.deleted_at is null
               and v.corretor_id = private.conv_user_corretor((select auth.uid())))
$$;

-- Resumo do lead de uma conversa (o que a ficha do app mostra), sem telefone e sem e-mail.
create or replace function public.conversa_lead_resumo(p_conversa uuid)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare u uuid := private.conv_exigir_ver(p_conversa); lid uuid;
begin
  select lead_id into lid from public.conversas where id = p_conversa;
  if lid is null then return null; end if;
  return (select jsonb_build_object('id', l.id, 'nome', l.nome, 'status_atendimento', l.status_atendimento,
            'qualificacao', l.qualificacao, 'empreendimento_id', l.empreendimento_id, 'fonte', l.fonte,
            'observacoes', l.observacoes, 'empreendimentos', case when e.id is null then null else jsonb_build_object('nome', e.nome) end)
          from public.leads l left join public.empreendimentos e on e.id = l.empreendimento_id
          where l.id = lid and l.deleted_at is null);
end $$;
revoke all on function public.conversa_lead_resumo(uuid) from public, anon;
grant execute on function public.conversa_lead_resumo(uuid) to authenticated;

-- Perfil do cliente (ficha única): resumo da IA, qualificação e a conversa mais recente.
create or replace function public.cliente_perfil(p_lead uuid)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  if (select auth.uid()) is null or not private.pode_ver_cliente(p_lead) then
    raise exception 'Sem acesso a este cliente' using errcode = '42501';
  end if;
  return (select jsonb_build_object('perfil_ia', l.perfil_ia, 'perfil_falta', l.perfil_falta, 'perfil_temperatura', l.perfil_temperatura,
            'perfil_ia_em', l.perfil_ia_em, 'qualificacao', l.qualificacao, 'status_atendimento', l.status_atendimento,
            'conversa_id', (select c.id from public.conversas c where c.lead_id = l.id
                            and (private.is_comercial() or c.dono_id = (select auth.uid()))
                            order by c.ultima_mensagem_em desc nulls last limit 1))
          from public.leads l where l.id = p_lead);
end $$;
revoke all on function public.cliente_perfil(uuid) from public, anon;
grant execute on function public.cliente_perfil(uuid) to authenticated;

-- C2) Visitas do app: só as do corretor logado (a equipe não recebe as de todo mundo no app), com o nome do cliente.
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
revoke all on function public.corretor_minhas_visitas(date, date, text[], boolean) from public, anon;
grant execute on function public.corretor_minhas_visitas(date, date, text[], boolean) to authenticated;

-- A1) O corretor não altera visitas direto: tudo passa pelas funções (aceite, como foi a visita etc.).
drop policy if exists "Corretores update assigned visitas" on public.visitas;

-- A2) O corretor edita só os próprios dados de contato; status, roleta, notas e métricas ficam com a gestão.
create or replace function private.corretores_proteger_campos()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
  -- current_user = 'authenticated' só em alteração direta pela API (funções do sistema rodam como dono)
  if current_user = 'authenticated' and not private.is_comercial() then
    if (new.profile_id, new.status, new.nota_media, new.total_visitas, new.data_avaliacao, new.deleted_at, new.total_accepts,
        new.total_rejects, new.avg_response_time_minutes, new.rating_score, new.rating_detalhe, new.rating_calculado_em,
        new.sugerir_em_visitas, new.created_at)
       is distinct from
       (old.profile_id, old.status, old.nota_media, old.total_visitas, old.data_avaliacao, old.deleted_at, old.total_accepts,
        old.total_rejects, old.avg_response_time_minutes, old.rating_score, old.rating_detalhe, old.rating_calculado_em,
        old.sugerir_em_visitas, old.created_at) then
      raise exception 'Só a equipe da MeMude altera status, roleta e avaliação do corretor' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists corretores_proteger_campos on public.corretores;
create trigger corretores_proteger_campos before update on public.corretores
  for each row execute function private.corretores_proteger_campos();

-- M1) Sugestão da IA: quem não é da equipe aceita o valor sugerido, sem trocar por outro.
do $$
declare def text;
begin
  def := pg_get_functiondef('public.ia_sugestao_decidir(uuid,boolean,jsonb)'::regprocedure);
  if position('v := coalesce(p_valor, s.conteudo);' in def) > 0 then
    def := replace(def, 'v := coalesce(p_valor, s.conteudo);',
      'v := case when private.is_comercial() then coalesce(p_valor, s.conteudo) else s.conteudo end;');
    execute def;
  end if;
end $$;

-- M2) Corretor só abre conversa com cliente de visita ativa ou realizada nos últimos 30 dias.
do $$
declare def text;
begin
  def := pg_get_functiondef('public.conversa_iniciar(uuid,uuid)'::regprocedure);
  if position('/* so_visita_aceita */' in def) > 0 and position('visita_recente' in def) = 0 then
    def := replace(def, $a$v.status in ('agendada', 'confirmada', 'realizada') /* so_visita_aceita */$a$,
      $a$(v.status in ('agendada', 'confirmada') or (v.status = 'realizada' and v.data_visita >= current_date - 30 /* visita_recente */)) /* so_visita_aceita */$a$);
    if position('visita_recente' in def) = 0 then raise exception 'conversa_iniciar: trecho não encontrado'; end if;
    execute def;
  end if;
end $$;

-- M3) Usuário desativado: perde o link da agenda e as notificações; o link antigo para de abrir.
create or replace function private.perfil_desativado_limpar()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if coalesce(new.is_active, true) = false and coalesce(old.is_active, true) = true and new.user_id is not null then
    delete from public.agenda_links where user_id = new.user_id;
    delete from public.push_inscricoes where user_id = new.user_id;
  end if;
  return null;
end $$;
drop trigger if exists profiles_desativado_limpar on public.profiles;
create trigger profiles_desativado_limpar after update of is_active on public.profiles
  for each row execute function private.perfil_desativado_limpar();

delete from public.agenda_links a using public.profiles p where p.user_id = a.user_id and p.is_active = false;
delete from public.push_inscricoes s using public.profiles p where p.user_id = s.user_id and p.is_active = false;

do $$
declare def text;
begin
  def := pg_get_functiondef('public.agenda_feed(text)'::regprocedure);
  if position('perfil_inativo' in def) = 0 then
    def := replace(def, $a$  if u is null then return null; end if;$a$,
      $a$  if u is null then return null; end if;
  if exists (select 1 from public.profiles pr where pr.user_id = u and pr.is_active = false) then return null; end if; /* perfil_inativo */$a$);
    if position('perfil_inativo' in def) = 0 then raise exception 'agenda_feed: trecho não encontrado'; end if;
    execute def;
  end if;
end $$;

-- M4) Arquivos da conversa: o corretor só baixa os que aparecem para ele (o período da SDR continua oculto).
drop policy if exists "Conversas: ler mídia de conversa visível" on storage.objects;
create policy "Conversas: ler mídia de conversa visível" on storage.objects for select to authenticated using (
  bucket_id = 'conversas' and (
    ((storage.foldername(name))[1] = 'saida' and (storage.foldername(name))[2] = (select auth.uid())::text)
    or ((storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$'
        and private.conv_pode_ver(((storage.foldername(name))[1])::uuid)
        and (private.is_comercial() or exists (
          select 1 from public.mensagens m
          where m.conversa_id = ((storage.foldername(name))[1])::uuid and m.midia_path = name
            and m.criado_em >= private.conv_visivel_desde(((storage.foldername(name))[1])::uuid))))));

-- C1d) Textos de notificação e alerta: sem nome, aparece "Cliente", nunca o número.
do $$
declare def text;
begin
  def := pg_get_functiondef('private.conv_verificar_alertas()'::regprocedure);
  if position('c.nome_contato, c.telefone)' in def) > 0 then
    execute replace(def, 'c.nome_contato, c.telefone)', 'c.nome_contato, ''Cliente'')');
  end if;
  def := pg_get_functiondef('public.conv_registrar_mensagem(jsonb)'::regprocedure);
  if position('c.nome_contato, c.telefone),' in def) > 0 then
    execute replace(def, 'c.nome_contato, c.telefone),', 'c.nome_contato, ''Cliente''),');
  end if;
end $$;

-- B6) Notificação: um aparelho já inscrito por outra pessoa não troca de dono.
create or replace function public.push_inscrever(p_endpoint text, p_p256dh text, p_auth text, p_user_agent text default null::text)
returns void language plpgsql security definer set search_path to '' as $function$
declare u uuid := auth.uid();
begin
  if u is null then raise exception 'Faça login' using errcode = '42501'; end if;
  if p_endpoint !~ '^https://' or length(p_endpoint) > 1000 then raise exception 'Inscrição inválida' using errcode = '22023'; end if;
  if coalesce(length(p_p256dh), 0) not between 40 and 200 or coalesce(length(p_auth), 0) not between 10 and 100 then
    raise exception 'Inscrição inválida' using errcode = '22023';
  end if;
  -- no máximo 5 aparelhos por pessoa: o mais antigo sai
  delete from public.push_inscricoes where id in (
    select id from public.push_inscricoes where user_id = u and endpoint <> p_endpoint order by criado_em desc offset 4);
  insert into public.push_inscricoes (user_id, endpoint, p256dh, auth, user_agent)
  values (u, p_endpoint, p_p256dh, p_auth, left(p_user_agent, 300))
  on conflict (endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth, user_agent = excluded.user_agent
    where public.push_inscricoes.user_id = excluded.user_id;
end $function$;

-- B13) Busca de conversa pelo telefone (conversa_iniciar).
create index if not exists conversas_telefone_chave_idx on public.conversas (telefone_chave);

notify pgrst, 'reload schema';
