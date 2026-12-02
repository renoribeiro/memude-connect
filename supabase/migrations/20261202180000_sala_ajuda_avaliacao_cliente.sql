-- Sala MeMude: "Preciso de ajuda" do corretor (closer entra na sala) e avaliação do atendimento pelo cliente (0 a 5).
--
-- Ajuda: cada visita online ganha um terceiro link, da equipe (/sala/<código>). O corretor toca em "Preciso de ajuda"
-- durante a chamada; o closer recebe aviso urgente (com som no celular) que abre direto a sala.
--
-- Avaliação: quando a visita vira "realizada", nasce a avaliação com link pessoal (/avaliar/<código>). A mensagem
-- automática de agradecimento (realizada_cliente, 1 h depois do início e em horário comercial) leva o link.
-- O cliente dá nota de 0 a 5 ao atendimento do corretor; a média vai para a "Nota média" do corretor.

-- 1) Link da equipe e pedido de ajuda --------------------------------------------------------------------
alter table public.visita_sala
  add column if not exists token_equipe text unique default encode(extensions.gen_random_bytes(18), 'hex'),
  add column if not exists ajuda_pedida_em timestamptz;
update public.visita_sala set token_equipe = encode(extensions.gen_random_bytes(18), 'hex') where token_equipe is null;
alter table public.visita_sala alter column token_equipe set not null;

do $$
declare def text;
begin
  def := pg_get_functiondef('public.sala_por_token(text)'::regprocedure);
  if position('token_equipe' in def) = 0 then
    def := replace(def,
      E'    select * into s from public.visita_sala where token_corretor = p_token;\n    if not found then return null; end if;\n    papel := ''corretor'';',
      E'    select * into s from public.visita_sala where token_corretor = p_token;\n    if found then papel := ''corretor'';\n    else\n'
      || E'      select * into s from public.visita_sala where token_equipe = p_token;\n      if not found then return null; end if;\n      papel := ''equipe'';\n    end if;');
    if position('token_equipe' in def) = 0 then raise exception 'sala_por_token: trecho não encontrado'; end if;
    execute def;
  end if;

  def := pg_get_functiondef('public.visita_sala_links(uuid)'::regprocedure);
  if position('token_equipe' in def) = 0 then
    def := replace(def, '''corretor'', base || s.token_corretor,' || E'\n', '''corretor'', base || s.token_corretor, ''equipe'', base || s.token_equipe,' || E'\n');
    if position('token_equipe' in def) = 0 then raise exception 'visita_sala_links: trecho não encontrado'; end if;
    execute def;
  end if;
end $$;

-- Pedido de ajuda (só servidor): avisa o closer com link direto para a sala. No máximo um aviso a cada 2 minutos.
create or replace function public.sala_pedir_ajuda(p_visita uuid)
returns boolean language plpgsql security definer set search_path to '' as $$
declare s public.visita_sala; v public.visitas; cfg public.fase1_config; lead_nome text; corretor_nome text;
begin
  if (select auth.role()) <> 'service_role' then raise exception 'Acesso restrito ao servidor' using errcode = '42501'; end if;
  select * into s from public.visita_sala where visita_id = p_visita for update;
  if s.ajuda_pedida_em is not null and s.ajuda_pedida_em > now() - interval '2 minutes' then return false; end if;
  select * into v from public.visitas where id = p_visita;
  select * into cfg from public.fase1_config where id;
  select nome into lead_nome from public.leads where id = v.lead_id;
  select nullif(trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), '') into corretor_nome
    from public.corretores c join public.profiles p on p.id = c.profile_id where c.id = v.corretor_id;
  update public.visita_sala set ajuda_pedida_em = now() where visita_id = p_visita;
  perform private.notificar(array_remove(array[coalesce(cfg.closer_user_id, v.criado_por)], null), 'system_alert',
    'URGENTE: corretor pediu ajuda na sala online',
    coalesce(corretor_nome, 'O corretor') || ' pediu ajuda agora, na visita online com ' || coalesce(lead_nome, 'o cliente') || '. Toque para entrar na sala.',
    v.lead_id, v.id, jsonb_build_object('popup', true, 'urgente', true), '/sala/' || s.token_equipe, true);
  return true;
end $$;
revoke all on function public.sala_pedir_ajuda(uuid) from public, anon, authenticated;
grant execute on function public.sala_pedir_ajuda(uuid) to service_role;

-- 2) Avaliação do atendimento pelo cliente ---------------------------------------------------------------
create table if not exists public.visita_avaliacoes (
  visita_id uuid primary key references public.visitas(id) on delete cascade,
  corretor_id uuid references public.corretores(id) on delete set null,
  lead_id uuid references public.leads(id) on delete set null,
  token text not null unique default encode(extensions.gen_random_bytes(18), 'hex'),
  nota smallint check (nota between 0 and 5),
  comentario text check (char_length(comentario) <= 1000),
  respondida_em timestamptz,
  criado_em timestamptz not null default now()
);
comment on table public.visita_avaliacoes is 'Nota de 0 a 5 que o cliente dá ao atendimento do corretor depois da visita.';
create index if not exists visita_avaliacoes_corretor_idx on public.visita_avaliacoes (corretor_id) where nota is not null;

alter table public.visita_avaliacoes enable row level security;
drop policy if exists "Equipe comercial vê avaliações" on public.visita_avaliacoes;
create policy "Equipe comercial vê avaliações" on public.visita_avaliacoes
  for select to authenticated using ((select private.is_comercial()));
-- O cliente responde pelas funções abaixo (com o código do link), sem acesso à tabela.

-- Visita realizada: nasce a avaliação
create or replace function private.visita_criar_avaliacao()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if NEW.status = 'realizada' and NEW.status is distinct from OLD.status and NEW.deleted_at is null then
    insert into public.visita_avaliacoes (visita_id, corretor_id, lead_id) values (NEW.id, NEW.corretor_id, NEW.lead_id)
    on conflict (visita_id) do nothing;
  end if;
  return NEW;
end $$;
drop trigger if exists visita_criar_avaliacao on public.visitas;
create trigger visita_criar_avaliacao after update of status on public.visitas
  for each row execute function private.visita_criar_avaliacao();

-- Página pública /avaliar/<código>
create or replace function public.avaliacao_info(p_token text)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare a public.visita_avaliacoes; v public.visitas; corretor_nome text; emp text; lead_nome text;
begin
  if p_token !~ '^[a-f0-9]{36}$' then return null; end if;
  select * into a from public.visita_avaliacoes where token = p_token;
  if not found then return null; end if;
  select * into v from public.visitas where id = a.visita_id;
  select nullif(trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), '') into corretor_nome
    from public.corretores c join public.profiles p on p.id = c.profile_id where c.id = a.corretor_id;
  select nome into emp from public.empreendimentos where id = v.empreendimento_id;
  select nome into lead_nome from public.leads where id = a.lead_id;
  return jsonb_build_object('corretor', coalesce(corretor_nome, 'seu corretor'), 'empreendimento', emp,
    'cliente', split_part(btrim(coalesce(lead_nome, '')), ' ', 1), 'data', v.data_visita, 'online', v.online,
    'respondida', a.respondida_em is not null, 'nota', a.nota);
end $$;

create or replace function public.avaliacao_responder(p_token text, p_nota integer, p_comentario text default null)
returns void language plpgsql security definer set search_path to '' as $$
declare a public.visita_avaliacoes; media numeric;
begin
  if p_token !~ '^[a-f0-9]{36}$' then raise exception 'Link inválido' using errcode = 'P0002'; end if;
  if p_nota is null or p_nota not between 0 and 5 then raise exception 'Escolha uma nota de 0 a 5' using errcode = '22023'; end if;
  select * into a from public.visita_avaliacoes where token = p_token for update;
  if not found then raise exception 'Link inválido' using errcode = 'P0002'; end if;
  if a.respondida_em is not null and a.respondida_em < now() - interval '1 day' then
    raise exception 'Esta avaliação já foi enviada. Obrigado!' using errcode = '22023';
  end if;
  if a.criado_em < now() - interval '60 days' then raise exception 'O prazo para avaliar esta visita terminou.' using errcode = '22023'; end if;
  update public.visita_avaliacoes set nota = p_nota, comentario = nullif(btrim(left(coalesce(p_comentario, ''), 1000)), ''),
    respondida_em = now() where visita_id = a.visita_id;
  -- Nota média do corretor = média de todas as notas dos clientes
  if a.corretor_id is not null then
    select round(avg(nota)::numeric, 2) into media from public.visita_avaliacoes where corretor_id = a.corretor_id and nota is not null;
    update public.corretores set nota_media = coalesce(media, 0) where id = a.corretor_id;
  end if;
end $$;

revoke all on function public.avaliacao_info(text) from public;
revoke all on function public.avaliacao_responder(text, integer, text) from public;
grant execute on function public.avaliacao_info(text) to anon, authenticated;
grant execute on function public.avaliacao_responder(text, integer, text) to anon, authenticated;

-- Mensagem de agradecimento leva o link da avaliação
do $$
declare def text;
begin
  def := pg_get_functiondef('private.vma_render(text, uuid)'::regprocedure);
  if position('LINK DA AVALIAÇÃO' in def) = 0 then
    def := replace(def, E'  t := replace(t, ''[DATA]''',
      E'  t := replace(t, ''[LINK DA AVALIAÇÃO]'', coalesce((select ''https://core.memudecore.com.br/avaliar/'' || a.token\n'
      || E'    from public.visita_avaliacoes a where a.visita_id = v.id), ''—''));\n  t := replace(t, ''[DATA]''');
    if position('LINK DA AVALIAÇÃO' in def) = 0 then raise exception 'vma_render: trecho não encontrado'; end if;
    execute def;
  end if;
end $$;

update public.message_templates set content =
  E'*Obrigado pela visita ao [EMPREENDIMENTO]!*\n\nComo foi o atendimento do corretor [NOME DO CORRETOR]? Dê uma nota de 0 a 5, leva 10 segundos:\n[LINK DA AVALIAÇÃO]\n\nSeguimos à disposição para te auxiliar nos próximos passos da aquisição do seu imóvel.'
where metadata->>'chave' = 'realizada_cliente';

-- Agradecimento + avaliação passa a ir sozinho (junto com os modelos que já estavam ligados)
update public.fase1_config set mensagens_auto_modelos = array(select distinct unnest(mensagens_auto_modelos || array['realizada_cliente']))
where id and not ('realizada_cliente' = any (mensagens_auto_modelos));
