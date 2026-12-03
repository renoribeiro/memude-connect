-- Funil único do cliente (pedido do Ramon, 03/12/2026).
-- Dois funis, e a etapa da conversa É a etapa deles (não existe mais um terceiro funil só da conversa):
--   * antes da visita: o funil de lead, com as etapas da planilha (leads.status_atendimento: NOVO, EM CONVERSA, ...);
--   * a partir da visita agendada: o funil do CRM Kanban ("Funil 2026": Reagendando, Visita Agendada, Visita Realizada,
--     Documentação, Doc Aprovada, Venda Realizada, meses, Bolsão...). O card anda sozinho com a visita, a venda e a IA.
-- conversas.etapa fica como chave resumida (para filtros e cores) e conversas.funil_etapa guarda o nome exato da etapa;
-- os dois são calculados a partir do lead/card e não podem mais divergir. A etapa "Proposta" deixa de existir.

alter table public.conversas add column if not exists funil_etapa text;
alter table public.conversas add column if not exists funil_fase text check (funil_fase in ('lead', 'kanban'));

update public.conversas set etapa = 'documentacao' where etapa = 'proposta';
alter table public.conversas drop constraint if exists conversas_etapa_check;
do $$
declare c text;
begin
  for c in select conname from pg_constraint where conrelid = 'public.conversas'::regclass and contype = 'c'
            and pg_get_constraintdef(oid) like '%etapa%' loop
    execute format('alter table public.conversas drop constraint %I', c);
  end loop;
end $$;
alter table public.conversas add constraint conversas_etapa_check
  check (etapa in ('novo', 'em_atendimento', 'visita_marcada', 'visitou', 'documentacao', 'vendido', 'perdido'));

-- 1) Onde o cliente está ----------------------------------------------------------------------------------------
create or replace function private.funil_pipeline()
returns uuid language sql stable security definer set search_path to '' as $$
  select id from public.crm_pipelines where is_default order by created_at, id limit 1
$$;

create or replace function private.funil_card(p_lead uuid)
returns table(card_id uuid, stage_id uuid, nome text, posicao integer, venda_id uuid, concluida boolean)
language sql stable security definer set search_path to '' as $$
  select k.id, s.id, s.nome, s.posicao, k.venda_id,
         (k.completed_at is not null or k.venda_id is not null or s.id = p.completed_stage_id)
  from public.crm_leads k
  join public.crm_stages s on s.id = k.stage_id
  join public.crm_pipelines p on p.id = k.pipeline_id
  where k.lead_id = p_lead and k.pipeline_id = private.funil_pipeline() and k.archived_at is null
  order by k.updated_at desc nulls last, k.created_at desc
  limit 1
$$;

-- Chave resumida da etapa (cores, filtros e o app do corretor) a partir do nome da etapa do Kanban ou do lead.
create or replace function private.funil_chave(p_fase text, p_nome text, p_concluida boolean)
returns text language sql immutable set search_path to '' as $$
  select case
    when p_fase = 'kanban' then case
      when p_concluida then 'vendido'
      when private.f1_norm(p_nome) = 'visita agendada' then 'visita_marcada'
      when private.f1_norm(p_nome) = 'visita realizada' then 'visitou'
      when private.f1_norm(p_nome) = 'reagendando' then 'em_atendimento'
      when private.f1_norm(p_nome) in ('documentacao', 'doc aprovada', 'documentacao aprovada') then 'documentacao'
      when private.f1_norm(p_nome) like 'venda%' then 'vendido'
      when private.f1_norm(p_nome) in ('janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto',
                                       'setembro', 'outubro', 'novembro', 'dezembro') then 'vendido'
      when private.f1_norm(p_nome) like 'bols%' then 'perdido'
      else 'visitou' end
    else case upper(coalesce(p_nome, 'NOVO'))
      when 'NOVO' then 'novo'
      when 'VISITA AGENDADA' then 'visita_marcada'
      when 'NÃO INTERESSADO' then 'perdido'
      when 'SEM RENDA' then 'perdido'
      else 'em_atendimento' end
  end
$$;

create or replace function private.funil_situacao(p_lead uuid)
returns table(fase text, etapa text, chave text, card_id uuid)
language plpgsql stable security definer set search_path to '' as $$
declare k record; st text;
begin
  select * into k from private.funil_card(p_lead);
  if k.card_id is not null then
    return query select 'kanban'::text, k.nome, private.funil_chave('kanban', k.nome, k.concluida), k.card_id;
    return;
  end if;
  select coalesce(nullif(btrim(l.status_atendimento), ''), 'NOVO') into st from public.leads l where l.id = p_lead;
  return query select 'lead'::text, coalesce(st, 'NOVO'), private.funil_chave('lead', st, false), null::uuid;
end $$;

-- Copia a situação para as conversas do cliente (menos a que está sendo gravada agora, se houver).
create or replace function private.funil_sincronizar(p_lead uuid)
returns void language plpgsql security definer set search_path to '' as $$
declare s record; exceto uuid := nullif(current_setting('memude.funil_exceto', true), '')::uuid;
begin
  if p_lead is null then return; end if;
  select * into s from private.funil_situacao(p_lead);
  update public.conversas c set etapa = s.chave, funil_etapa = s.etapa, funil_fase = s.fase
   where c.lead_id = p_lead and (exceto is null or c.id <> exceto)
     and (c.etapa, c.funil_etapa, c.funil_fase) is distinct from (s.chave, s.etapa, s.fase);
end $$;

create or replace function private.funil_crm_gatilho()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then perform private.funil_sincronizar(old.lead_id); end if;
  if tg_op in ('INSERT', 'UPDATE') and (tg_op = 'INSERT' or new.lead_id is distinct from old.lead_id) then
    perform private.funil_sincronizar(new.lead_id);
  end if;
  return null;
exception when others then
  raise warning 'funil (crm): %', sqlerrm;
  return null;
end $$;
drop trigger if exists crm_leads_funil on public.crm_leads;
create trigger crm_leads_funil after insert or update of stage_id, archived_at, completed_at, venda_id, lead_id, pipeline_id or delete
  on public.crm_leads for each row execute function private.funil_crm_gatilho();

create or replace function private.funil_lead_gatilho()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
  perform private.funil_sincronizar(new.id);
  return null;
exception when others then
  raise warning 'funil (lead): %', sqlerrm;
  return null;
end $$;
drop trigger if exists leads_funil on public.leads;
create trigger leads_funil after update of status_atendimento on public.leads
  for each row when (old.status_atendimento is distinct from new.status_atendimento)
  execute function private.funil_lead_gatilho();

-- 2) Mudar de etapa ---------------------------------------------------------------------------------------------
-- Aplica uma chave resumida vinda de quem ainda fala a "língua antiga" (IA, primeira mensagem, pós-visita, sugestões).
-- p_so_frente: só avança (IA e automações). Devolve o nome da etapa nova, ou null se nada mudou.
create or replace function private.funil_aplicar_chave(p_lead uuid, p_chave text, p_so_frente boolean, p_ator uuid default null)
returns text language plpgsql security definer set search_path to '' as $$
declare k record; st text; alvo record; novo text;
begin
  if p_lead is null then return null; end if;
  select * into k from private.funil_card(p_lead);
  if k.card_id is not null then
    if k.concluida then return null; end if;
    if p_chave = 'documentacao' then
      select s.id, s.nome, s.posicao into alvo from public.crm_stages s
       where s.pipeline_id = private.funil_pipeline() and private.f1_norm(s.nome) = 'documentacao' limit 1;
    elsif p_chave = 'perdido' and not p_so_frente then
      select s.id, s.nome, s.posicao into alvo from public.crm_stages s
       where s.pipeline_id = private.funil_pipeline() and private.f1_norm(s.nome) like 'bols%' order by s.posicao limit 1;
    else
      return null;
    end if;
    if alvo.id is null or alvo.id = k.stage_id then return null; end if;
    if p_so_frente and alvo.posicao <= k.posicao then return null; end if;
    update public.crm_leads set stage_id = alvo.id, moved_at = now(), updated_at = now(),
      posicao = coalesce((select max(posicao) + 1 from public.crm_leads where stage_id = alvo.id), 0)
     where id = k.card_id;
    novo := alvo.nome;
  else
    select coalesce(nullif(btrim(l.status_atendimento), ''), 'NOVO') into st from public.leads l where l.id = p_lead;
    novo := case
      when p_chave = 'em_atendimento' and st = 'NOVO' then 'EM CONVERSA'
      when p_chave = 'novo' and not p_so_frente then 'NOVO'
      when p_chave = 'perdido' and not p_so_frente then 'NÃO INTERESSADO'
    end;
    if novo is null or novo = st then return null; end if;
    update public.leads set status_atendimento = novo where id = p_lead;
  end if;
  return novo;
end $$;

-- Gravação direta em conversas.etapa (código antigo): vira movimento no funil, e a conversa mostra o funil.
create or replace function private.funil_conversa_gatilho()
returns trigger language plpgsql security definer set search_path to '' as $$
declare s record;
begin
  if new.lead_id is null then
    if tg_op = 'INSERT' and new.etapa is null then new.etapa := 'novo'; end if;
    new.funil_etapa := null; new.funil_fase := null;
    return new;
  end if;
  perform set_config('memude.funil_exceto', new.id::text, true);
  if tg_op = 'UPDATE' and new.etapa is distinct from old.etapa and new.lead_id is not distinct from old.lead_id then
    perform private.funil_aplicar_chave(new.lead_id, new.etapa, true, null);
  end if;
  select * into s from private.funil_situacao(new.lead_id);
  perform set_config('memude.funil_exceto', '', true);
  new.etapa := s.chave; new.funil_etapa := s.etapa; new.funil_fase := s.fase;
  return new;
exception when others then
  perform set_config('memude.funil_exceto', '', true);
  raise warning 'funil (conversa): %', sqlerrm;
  return new;
end $$;
drop trigger if exists conversas_funil on public.conversas;
create trigger conversas_funil before insert or update of etapa, lead_id on public.conversas
  for each row execute function private.funil_conversa_gatilho();

-- Para a tela: a etapa atual e as opções do funil certo.
create or replace function public.conversa_funil(p_conversa uuid)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare u uuid := private.conv_exigir_ver(p_conversa); lid uuid; s record; opcoes jsonb;
begin
  select lead_id into lid from public.conversas where id = p_conversa;
  if lid is null then
    return jsonb_build_object('fase', null, 'etapa', null, 'opcoes', '[]'::jsonb,
      'pode_mover', private.conv_pode_responder(p_conversa));
  end if;
  select * into s from private.funil_situacao(lid);
  if s.fase = 'kanban' then
    select coalesce(jsonb_agg(jsonb_build_object('nome', st.nome, 'cor', st.cor,
             'bloqueada', st.id = p.completed_stage_id) order by st.posicao), '[]'::jsonb)
      into opcoes
      from public.crm_stages st join public.crm_pipelines p on p.id = st.pipeline_id
     where st.pipeline_id = private.funil_pipeline();
  else
    select jsonb_agg(jsonb_build_object('nome', x, 'cor', null, 'bloqueada', false) order by o)
      into opcoes
      from unnest(array['NOVO', 'EM CONVERSA', 'INTERESSADO', 'VISITA AGENDADA', 'INVESTIDOR', 'CORRETOR', 'SEM RENDA', 'NÃO INTERESSADO'])
           with ordinality t(x, o);
  end if;
  return jsonb_build_object('fase', s.fase, 'etapa', s.etapa, 'chave', s.chave, 'card_id', s.card_id,
    'lead_id', lid, 'opcoes', opcoes, 'pode_mover', private.conv_pode_responder(p_conversa));
end $$;

create or replace function public.conversa_mover_funil(p_conversa uuid, p_etapa text)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare u uuid := private.conv_exigir_ver(p_conversa); lid uuid; s record; alvo record; antes text;
begin
  if not private.conv_pode_responder(p_conversa) then raise exception 'Sem permissão' using errcode = '42501'; end if;
  select lead_id into lid from public.conversas where id = p_conversa;
  if lid is null then raise exception 'Vincule a conversa a um lead primeiro' using errcode = '22023'; end if;
  select * into s from private.funil_situacao(lid);
  antes := s.etapa;
  if s.fase = 'kanban' then
    select st.id, st.nome, (st.id = p.completed_stage_id) as concluida into alvo
      from public.crm_stages st join public.crm_pipelines p on p.id = st.pipeline_id
     where st.pipeline_id = private.funil_pipeline() and st.nome = p_etapa limit 1;
    if alvo.id is null then raise exception 'Etapa inválida' using errcode = '22023'; end if;
    if alvo.concluida and not exists (select 1 from public.crm_leads where id = s.card_id and venda_id is not null) then
      raise exception 'Para marcar como vendido, registre a venda no CRM (botão VENDIDO)' using errcode = '22023';
    end if;
    update public.crm_leads set stage_id = alvo.id, moved_at = now(), updated_at = now(),
      posicao = coalesce((select max(posicao) + 1 from public.crm_leads where stage_id = alvo.id), 0)
     where id = s.card_id and stage_id is distinct from alvo.id;
  else
    if p_etapa not in ('NOVO', 'EM CONVERSA', 'INTERESSADO', 'VISITA AGENDADA', 'INVESTIDOR', 'CORRETOR', 'SEM RENDA', 'NÃO INTERESSADO') then
      raise exception 'Etapa inválida' using errcode = '22023';
    end if;
    update public.leads set status_atendimento = p_etapa where id = lid and status_atendimento is distinct from p_etapa;
  end if;
  if antes is distinct from p_etapa then
    insert into public.lead_eventos (lead_id, tipo, campo, de, para, observacao, ator_id)
    values (lid, 'alteracao', case when s.fase = 'kanban' then 'Etapa no CRM' else 'Status do lead' end, antes, p_etapa,
            'Alterado pela tela de conversas', u);
  end if;
  return public.conversa_funil(p_conversa);
end $$;

revoke all on function public.conversa_funil(uuid) from public, anon;
revoke all on function public.conversa_mover_funil(uuid, text) from public, anon;
grant execute on function public.conversa_funil(uuid) to authenticated;
grant execute on function public.conversa_mover_funil(uuid, text) to authenticated;

-- Chave antiga (sugestão aceita da IA, telas antigas): mesmo caminho do funil.
create or replace function public.conversa_mover_etapa(p_conversa uuid, p_etapa text)
returns void language plpgsql security definer set search_path to '' as $$
declare u uuid := private.conv_exigir_ver(p_conversa); lid uuid;
begin
  if not private.conv_pode_responder(p_conversa) then raise exception 'Sem permissão' using errcode = '42501'; end if;
  if p_etapa not in ('novo', 'em_atendimento', 'visita_marcada', 'visitou', 'documentacao', 'vendido', 'perdido') then
    raise exception 'Etapa inválida' using errcode = '22023';
  end if;
  select lead_id into lid from public.conversas where id = p_conversa;
  if lid is null then
    update public.conversas set etapa = p_etapa where id = p_conversa;
    return;
  end if;
  if p_etapa = 'vendido' then
    raise exception 'Para marcar como vendido, registre a venda no CRM (botão VENDIDO)' using errcode = '22023';
  end if;
  if p_etapa in ('visita_marcada', 'visitou') then
    raise exception 'Essa etapa muda sozinha com a visita (agendar, aceite do corretor e resultado)' using errcode = '22023';
  end if;
  perform private.funil_aplicar_chave(lid, p_etapa, false, u);
  perform private.funil_sincronizar(lid);
end $$;

-- A IA avança o funil (só para frente). Uso do servidor.
create or replace function public.funil_mover_ia(p_lead uuid, p_chave text)
returns text language plpgsql security definer set search_path to '' as $$
begin
  if (select auth.role()) <> 'service_role' then
    raise exception 'Acesso restrito ao servidor' using errcode = '42501';
  end if;
  if p_chave not in ('em_atendimento', 'documentacao') then return null; end if;
  return private.funil_aplicar_chave(p_lead, p_chave, true, null);
end $$;
revoke all on function public.funil_mover_ia(uuid, text) from public, anon, authenticated;
grant execute on function public.funil_mover_ia(uuid, text) to service_role;

-- 3) O card do Kanban anda sozinho também quando a visita não acontece ---------------------------------------------
-- (o robô antigo fazia isso; com ele em stand-by, só a ida para Visita Agendada/Realizada estava automática)
--   no-show, remarcada ou cancelada pela equipe  -> Reagendando   (se o card ainda está em Visita Agendada)
--   visitou e não gostou                         -> Reagendando   (a SDR busca outra opção e marca nova visita)
--   desistiu e não visitou                       -> Bolsão
create or replace function private.funil_card_por_visita(p_visita uuid, p_alvo text, p_de text[])
returns void language plpgsql security definer set search_path to '' as $
declare v public.visitas; c_id uuid; atual text; alvo uuid;
begin
  select * into v from public.visitas where id = p_visita;
  if v.lead_id is null then return; end if;
  select k.id, private.f1_norm(s.nome) into c_id, atual
    from public.crm_leads k join public.crm_stages s on s.id = k.stage_id
   where k.pipeline_id = private.funil_pipeline() and k.lead_id = v.lead_id
     and k.archived_at is null and k.completed_at is null and k.venda_id is null
   order by (k.visita_id = v.id) desc nulls last, k.updated_at desc
   limit 1;
  if c_id is null or not (atual = any (p_de)) then return; end if;
  -- Outra visita do cliente ainda marcada: o card fica onde está
  if p_alvo <> 'bols' and exists (select 1 from public.visitas o where o.lead_id = v.lead_id and o.id <> v.id and o.deleted_at is null
             and o.status in ('aguardando_corretor', 'agendada', 'confirmada')) then
    return;
  end if;
  select id into alvo from public.crm_stages
   where pipeline_id = private.funil_pipeline() and private.f1_norm(nome) like p_alvo || '%' order by posicao limit 1;
  if alvo is null then return; end if;
  update public.crm_leads set stage_id = alvo, moved_at = now(), updated_at = now(),
    posicao = coalesce((select max(posicao) + 1 from public.crm_leads where stage_id = alvo), 0)
   where id = c_id;
end $;

create or replace function private.visitas_funil_kanban()
returns trigger language plpgsql security definer set search_path to '' as $
begin
  if new.resultado_cliente = 'desistiu' and old.resultado_cliente is distinct from 'desistiu' then
    perform private.funil_card_por_visita(new.id, 'bols', array['visita agendada', 'reagendando', 'visita realizada']);
  elsif new.resultado_cliente = 'nao_gostou' and old.resultado_cliente is distinct from 'nao_gostou' then
    perform private.funil_card_por_visita(new.id, 'reagendando', array['visita realizada']);
  elsif new.status is distinct from old.status and new.status in ('no_show', 'reagendada', 'cancelada')
        and new.resultado_cliente is distinct from 'desistiu' then
    perform private.funil_card_por_visita(new.id, 'reagendando', array['visita agendada']);
  end if;
  return null;
exception when others then
  raise warning 'funil (visita): %', sqlerrm;
  return null;
end $;
drop trigger if exists visitas_funil_kanban on public.visitas;
create trigger visitas_funil_kanban after update of status, resultado_cliente on public.visitas
  for each row execute function private.visitas_funil_kanban();

-- 4) Acerta todas as conversas agora --------------------------------------------------------------------------
select private.funil_sincronizar(l.lead_id) from (select distinct lead_id from public.conversas where lead_id is not null) l;
