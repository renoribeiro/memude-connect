-- 14/12/2026
-- (A) "✅ +1 VISITA AGENDADA ✅" (MSG 4 — grupo) sai sozinha no grupo da equipe quando a visita fica agendada
--     (corretor definido). Reagendamento manda "🔄 VISITA REAGENDADA 🔄". Uma vez por visita; tenta de novo se o chip estiver fora.
-- (B) Conversas não criam lead de quem não é cliente: corretor, equipe, fornecedor, parceiro/stakeholder ou outro.
--     Reconhece pelo cadastro (telefone de corretor, da equipe ou dos chips), pela marcação manual no painel da conversa
--     e pela IA das conversas (com trecho que comprova). Quem não é cliente sai de Leads (vai para a lixeira, restaurável).

-- ===================== (A) Mensagem de visita no grupo =====================
alter table public.fase1_config add column if not exists grupo_visita_auto boolean not null default true;

create table if not exists public.visita_grupo_avisos (
  id bigint generated always as identity primary key,
  visita_id uuid not null references public.visitas(id) on delete cascade,
  status text not null default 'pendente' check (status in ('pendente', 'enviando', 'enviado', 'erro', 'cancelado')),
  template text,
  tentativas integer not null default 0,
  erro text,
  criado_em timestamptz not null default now(),
  enviado_em timestamptz,
  unique (visita_id)
);
create index if not exists visita_grupo_avisos_pendentes on public.visita_grupo_avisos (criado_em) where status in ('pendente', 'enviando');
alter table public.visita_grupo_avisos enable row level security;
revoke all on table public.visita_grupo_avisos from public, anon, authenticated;
grant all on table public.visita_grupo_avisos to service_role;
grant select on table public.visita_grupo_avisos to authenticated;
drop policy if exists visita_grupo_avisos_ler on public.visita_grupo_avisos;
create policy visita_grupo_avisos_ler on public.visita_grupo_avisos for select to authenticated using ((select private.is_comercial()));

-- Chama o envio na hora (pg_net, assíncrono); se falhar, a checagem dos chips (a cada 5 min) tenta de novo
create or replace function private.grupo_visita_disparar()
returns void language sql security definer set search_path to '' as $function$
  select net.http_post(
    url := 'https://oxybasvtphosdmlmrfnb.supabase.co/functions/v1/relatorios-automaticos',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-internal-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'internal_function_secret')),
    body := '{"aviso":"visita_grupo","acao":"enviar"}'::jsonb,
    timeout_milliseconds := 60000);
$function$;

create or replace function private.visita_grupo_fila()
returns trigger language plpgsql security definer set search_path to '' as $function$
begin
  if not coalesce(new.fase1, false) or new.deleted_at is not null or new.corretor_id is null
     or new.status not in ('agendada', 'confirmada') then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status in ('agendada', 'confirmada') and old.corretor_id is not null then
    return new; -- já estava agendada: não repete
  end if;
  if not coalesce((select c.grupo_visita_auto from public.fase1_config c where c.id), true) then
    return new;
  end if;
  insert into public.visita_grupo_avisos (visita_id) values (new.id) on conflict (visita_id) do nothing;
  if found then perform private.grupo_visita_disparar(); end if;
  return new;
end $function$;

drop trigger if exists visitas_grupo_aviso on public.visitas;
create trigger visitas_grupo_aviso after insert or update of status, corretor_id on public.visitas
  for each row execute function private.visita_grupo_fila();

-- Pega os avisos a enviar (o texto é montado com o mesmo motor das mensagens automáticas)
create or replace function public.visita_grupo_reivindicar(p_limite integer default 10)
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare r public.visita_grupo_avisos; v public.visitas; reag boolean; tpl text; chave text; texto text; saida jsonb := '[]'::jsonb;
begin
  update public.visita_grupo_avisos set status = 'pendente' where status = 'enviando' and criado_em < now() - interval '10 minutes';
  for r in update public.visita_grupo_avisos set status = 'enviando', tentativas = tentativas + 1
      where id in (select id from public.visita_grupo_avisos where status = 'pendente' order by criado_em
                   limit least(greatest(p_limite, 1), 20) for update skip locked)
      returning * loop
    select * into v from public.visitas where id = r.visita_id;
    -- Visita desmarcada, excluída ou antiga demais (mais de 2 dias na fila): não anuncia
    if v.id is null or v.deleted_at is not null or v.status not in ('agendada', 'confirmada', 'realizada') or r.criado_em < now() - interval '2 days' then
      update public.visita_grupo_avisos set status = 'cancelado' where id = r.id;
      continue;
    end if;
    reag := exists (select 1 from public.visit_cycles vc where vc.visita_id = v.id and vc.previous_visita_id is not null);
    chave := case when reag then 'reagendada_grupo' else 'msg4' end;
    select content into tpl from public.message_templates where metadata->>'chave' = chave and is_active limit 1;
    if tpl is null then
      update public.visita_grupo_avisos set status = 'cancelado', template = chave, erro = 'Modelo desativado em Mensagens' where id = r.id;
      continue;
    end if;
    texto := private.vma_render(tpl, v.id);
    update public.visita_grupo_avisos set template = chave where id = r.id;
    saida := saida || jsonb_build_object('id', r.id, 'visita_id', v.id, 'template', chave, 'texto', texto, 'tentativas', r.tentativas);
  end loop;
  return saida;
end $function$;

create or replace function public.visita_grupo_resultado(p_id bigint, p_erro text default null)
returns void language sql security definer set search_path to '' as $function$
  update public.visita_grupo_avisos set
    status = case when p_erro is null then 'enviado' when tentativas >= 6 then 'erro' else 'pendente' end,
    enviado_em = case when p_erro is null then now() end,
    erro = left(p_erro, 300)
  where id = p_id;
$function$;

revoke all on function private.grupo_visita_disparar() from public, anon, authenticated;
revoke all on function public.visita_grupo_reivindicar(integer) from public, anon, authenticated;
revoke all on function public.visita_grupo_resultado(bigint, text) from public, anon, authenticated;
grant execute on function public.visita_grupo_reivindicar(integer) to service_role;
grant execute on function public.visita_grupo_resultado(bigint, text) to service_role;

-- ===================== (B) Quem não é cliente =====================
create table if not exists public.contatos_tipo (
  telefone_chave text primary key,
  tipo text not null check (tipo in ('cliente', 'corretor', 'equipe', 'fornecedor', 'parceiro', 'outro')),
  origem text not null check (origem in ('manual', 'ia')),
  motivo text,
  marcado_por uuid references auth.users(id) on delete set null,
  marcado_em timestamptz not null default now()
);
alter table public.contatos_tipo enable row level security;
revoke all on table public.contatos_tipo from public, anon, authenticated;
grant all on table public.contatos_tipo to service_role;
grant select on table public.contatos_tipo to authenticated;
drop policy if exists contatos_tipo_ler on public.contatos_tipo;
create policy contatos_tipo_ler on public.contatos_tipo for select to authenticated using ((select private.is_comercial()));

-- Tipo do contato: marcação (manual vale sobre a IA) ou cadastro (corretor, equipe, chips). null = cliente/desconhecido.
create or replace function private.contato_tipo(p_chave text)
returns table (tipo text, origem text, motivo text) language sql stable security definer set search_path to '' as $function$
  select x.tipo, x.origem, x.motivo from (
    select t.tipo, t.origem, t.motivo, 1 ordem from public.contatos_tipo t where t.telefone_chave = p_chave
    union all
    select 'corretor', 'cadastro', 'Telefone de corretor cadastrado: ' || coalesce(nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), 'corretor'), 2
      from public.corretores c left join public.profiles p on p.id = c.profile_id
     where p_chave is not null and (public.normalize_phone_key(c.whatsapp) = p_chave or public.normalize_phone_key(c.telefone) = p_chave
                                     or public.normalize_phone_key(p.phone) = p_chave)
    union all
    select 'equipe', 'cadastro', 'Telefone de ' || coalesce(nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), 'alguém da equipe'), 3
      from public.profiles p
     where p_chave is not null and public.normalize_phone_key(p.phone) = p_chave
       and exists (select 1 from public.user_roles r where r.user_id = p.user_id and r.role in ('admin', 'sdr', 'closer'))
    union all
    select 'equipe', 'cadastro', 'Número da MeMude (' || n.nome || ')', 4
      from public.conv_numeros n where p_chave is not null and public.normalize_phone_key(n.telefone) = p_chave
  ) x order by x.ordem limit 1
$function$;

create or replace function private.contato_nao_cliente(p_chave text)
returns boolean language sql stable security definer set search_path to '' as $function$
  select coalesce((select t.tipo <> 'cliente' from private.contato_tipo(p_chave) t), false)
$function$;

-- Tira de Leads (lixeira) os leads do telefone que não têm histórico; os com visita, card ativo ou venda ficam.
create or replace function private.contato_tirar_leads(p_chave text, p_rotulo text, p_ator uuid, p_so_automaticos boolean)
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare v_ids uuid[]; v_mantidos int;
begin
  perform set_config('memude.fase1', '1', true);
  with alvo as (
    select l.id from public.leads l
     where l.telefone_chave = p_chave and l.deleted_at is null
       and (not p_so_automaticos or (l.origem = 'conversas' and l.created_by is null))
       and not exists (select 1 from public.visitas v where v.lead_id = l.id and v.deleted_at is null)
       and not exists (select 1 from public.crm_leads c where c.lead_id = l.id and c.archived_at is null)
       and not exists (select 1 from public.vendas s where s.lead_id = l.id)),
  x as (update public.leads l set deleted_at = now() from alvo where l.id = alvo.id returning l.id)
  select coalesce(array_agg(id), '{}') into v_ids from x;
  select count(*) into v_mantidos from public.leads l where l.telefone_chave = p_chave and l.deleted_at is null;
  if cardinality(v_ids) > 0 then
    update public.tarefas set status = 'cancelada', concluida_em = now(), observacao = coalesce(observacao, 'Contato não é cliente')
     where lead_id = any (v_ids) and status = 'pendente' and visita_id is null;
    update public.conversas set lead_id = null where lead_id = any (v_ids);
    insert into public.lead_eventos (lead_id, tipo, campo, de, para, ator_id)
    select id, 'alteracao', 'Situação', 'Ativo', left('Não é cliente: ' || p_rotulo, 200), p_ator from unnest(v_ids) id;
  end if;
  return jsonb_build_object('removidos', cardinality(v_ids), 'mantidos', v_mantidos);
end $function$;

-- Volta como cliente: restaura o lead tirado por "não é cliente" (ou cria um) e liga as conversas do telefone
create or replace function private.contato_voltar_cliente(p_chave text, p_conversa uuid, p_ator uuid)
returns uuid language plpgsql security definer set search_path to '' as $function$
declare v_lead uuid; c public.conversas;
begin
  perform set_config('memude.fase1', '1', true);
  select l.id into v_lead from public.leads l where l.telefone_chave = p_chave and l.deleted_at is null
   order by l.telefone_chave_conflito, l.created_at limit 1;
  if v_lead is null then
    select l.id into v_lead from public.leads l
     where l.telefone_chave = p_chave and l.deleted_at is not null
       and exists (select 1 from public.lead_eventos e where e.lead_id = l.id and e.para like 'Não é cliente:%')
     order by l.deleted_at desc limit 1;
    if v_lead is not null then
      update public.leads set deleted_at = null, updated_at = now() where id = v_lead;
      insert into public.lead_eventos (lead_id, tipo, campo, de, para, ator_id) values (v_lead, 'alteracao', 'Situação', 'Não é cliente', 'Ativo (é cliente)', p_ator);
    end if;
  end if;
  if v_lead is null then
    select * into c from public.conversas where id = p_conversa;
    insert into public.leads (nome, telefone, fonte, status_atendimento, origem, data_entrada)
    values (coalesce(nullif(btrim(c.nome_contato), ''), 'Contato ' || right(c.telefone, 4)), c.telefone, 'Outros', 'NOVO', 'conversas',
            (now() at time zone 'America/Fortaleza')::date)
    returning id into v_lead;
  end if;
  update public.conversas set lead_id = v_lead where telefone_chave = p_chave and lead_id is null and not anotacoes;
  return v_lead;
end $function$;

-- Painel da conversa: que tipo de contato é e de onde veio a informação
create or replace function public.contato_tipo_da_conversa(p_conversa uuid)
returns jsonb language plpgsql stable security definer set search_path to '' as $function$
declare c public.conversas; t record;
begin
  perform private.f1_exigir_comercial();
  select * into c from public.conversas where id = p_conversa;
  if not found then raise exception 'Conversa não encontrada' using errcode = 'P0002'; end if;
  select * into t from private.contato_tipo(c.telefone_chave);
  return jsonb_build_object('tipo', coalesce(t.tipo, 'cliente'), 'origem', t.origem, 'motivo', t.motivo);
end $function$;

-- Marcação manual (vale sobre a IA e o cadastro)
create or replace function public.contato_marcar_tipo(p_conversa uuid, p_tipo text)
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare ator uuid := private.f1_exigir_comercial(); c public.conversas; r jsonb := '{}'::jsonb; v_lead uuid;
  rotulo text := case p_tipo when 'corretor' then 'Corretor' when 'equipe' then 'Equipe MeMude' when 'fornecedor' then 'Fornecedor'
                             when 'parceiro' then 'Parceiro' when 'outro' then 'Outro' else 'Cliente' end;
begin
  if p_tipo not in ('cliente', 'corretor', 'equipe', 'fornecedor', 'parceiro', 'outro') then raise exception 'Tipo inválido' using errcode = '22023'; end if;
  select * into c from public.conversas where id = p_conversa;
  if not found then raise exception 'Conversa não encontrada' using errcode = 'P0002'; end if;
  if c.anotacoes then raise exception 'A conversa de anotações não tem tipo de contato' using errcode = '22023'; end if;
  insert into public.contatos_tipo (telefone_chave, tipo, origem, motivo, marcado_por, marcado_em)
  values (c.telefone_chave, p_tipo, 'manual', 'Marcado por ' || coalesce(private.conv_nome_usuario(ator), 'equipe'), ator, now())
  on conflict (telefone_chave) do update set tipo = excluded.tipo, origem = 'manual', motivo = excluded.motivo, marcado_por = ator, marcado_em = now();
  if p_tipo = 'cliente' then
    v_lead := private.contato_voltar_cliente(c.telefone_chave, c.id, ator);
    r := jsonb_build_object('tipo', 'cliente', 'lead_id', v_lead);
  else
    r := private.contato_tirar_leads(c.telefone_chave, rotulo, ator, false) || jsonb_build_object('tipo', p_tipo);
  end if;
  return r;
end $function$;

-- IA das conversas: só marca se ninguém marcou à mão; só tira leads criados sozinhos pelas Conversas e sem histórico
create or replace function public.ia_marcar_nao_cliente(p_conversa uuid, p_tipo text, p_prova text)
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare c public.conversas;
  rotulo text := case p_tipo when 'corretor' then 'Corretor' when 'equipe' then 'Equipe MeMude' when 'fornecedor' then 'Fornecedor'
                             when 'parceiro' then 'Parceiro' else 'Outro' end;
begin
  if p_tipo not in ('corretor', 'equipe', 'fornecedor', 'parceiro', 'outro') then return jsonb_build_object('ignorado', 'tipo'); end if;
  select * into c from public.conversas where id = p_conversa;
  if not found or c.anotacoes then return jsonb_build_object('ignorado', 'conversa'); end if;
  if exists (select 1 from public.contatos_tipo t where t.telefone_chave = c.telefone_chave and t.origem = 'manual') then
    return jsonb_build_object('ignorado', 'marcado à mão');
  end if;
  insert into public.contatos_tipo (telefone_chave, tipo, origem, motivo, marcado_em)
  values (c.telefone_chave, p_tipo, 'ia', left('IA: "' || coalesce(p_prova, '') || '"', 300), now())
  on conflict (telefone_chave) do update set tipo = excluded.tipo, origem = 'ia', motivo = excluded.motivo, marcado_em = now()
  where public.contatos_tipo.origem = 'ia';
  return private.contato_tirar_leads(c.telefone_chave, rotulo || ' (IA)', null, true) || jsonb_build_object('tipo', p_tipo);
end $function$;

revoke all on function private.contato_tipo(text) from public, anon, authenticated;
revoke all on function private.contato_nao_cliente(text) from public, anon, authenticated;
revoke all on function private.contato_tirar_leads(text, text, uuid, boolean) from public, anon, authenticated;
revoke all on function private.contato_voltar_cliente(text, uuid, uuid) from public, anon, authenticated;
revoke all on function public.contato_tipo_da_conversa(uuid) from public, anon;
revoke all on function public.contato_marcar_tipo(uuid, text) from public, anon;
revoke all on function public.ia_marcar_nao_cliente(uuid, text, text) from public, anon, authenticated;
grant execute on function public.contato_tipo_da_conversa(uuid) to authenticated;
grant execute on function public.contato_marcar_tipo(uuid, text) to authenticated;
grant execute on function public.ia_marcar_nao_cliente(uuid, text, text) to service_role;

-- A IA não analisa conversa de quem não é cliente (economia; o resumo de vendas não faz sentido)
create or replace function public.conv_ia_proximas(p_limite integer default 8)
returns setof public.conversas language sql security definer set search_path to '' as $function$
  with alvo as (
    select id from public.conversas where ia_pendente_desde < now() - interval '60 seconds'
     order by ia_pendente_desde limit least(greatest(p_limite, 1), 20) for update skip locked),
  upd as (
    update public.conversas c set ia_pendente_desde = null, ia_analisada_em = now()
      from alvo where c.id = alvo.id returning c.*)
  select upd.* from upd where not private.contato_nao_cliente(upd.telefone_chave)
$function$;

-- Mensagem de quem não é cliente não cria lead (nos dois pontos em que a conversa criava)
do $do$
declare src text := pg_get_functiondef('public.conv_registrar_mensagem(jsonb)'::regprocedure); antes text;
begin
  antes := src;
  src := replace(src, 'if v_lead is null and v_dir = ''entrada'' then',
                      'if v_lead is null and v_dir = ''entrada'' and not private.contato_nao_cliente(v_chave) /* nao_cliente */ then');
  src := regexp_replace(src, 'if v_lead is null then(\s+perform set_config\(''memude\.fase1'')',
                      'if v_lead is null and not private.contato_nao_cliente(v_chave) /* nao_cliente */ then\1');
  if src = antes or (length(src) - length(replace(src, '/* nao_cliente */', ''))) / length('/* nao_cliente */') <> 2 then
    raise exception 'conv_registrar_mensagem: trechos não encontrados';
  end if;
  execute src;
end $do$;
