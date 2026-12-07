-- Conversas: etiquetas da equipe (como as etiquetas do WhatsApp Business).
-- A equipe comercial (admin, sdr, closer) cria até 12 etiquetas (nome + cor de uma paleta fixa da marca) e aplica
-- várias numa conversa. As etiquetas são da equipe inteira. O corretor parceiro NÃO vê nem edita etiquetas:
-- as tabelas só abrem para a equipe (RLS) e conversas_listar só devolve etiquetas para a equipe.
-- Toda escrita passa pelas funções abaixo (SECURITY DEFINER); o usuário logado só tem SELECT, filtrado pela RLS.
-- Sem tempo real nestas tabelas de propósito: o DELETE do tempo real não passa pela RLS e mostraria ids a quem
-- não é da equipe. A lista da equipe se atualiza a cada mudança de conversa (tempo real de conversas) e ao etiquetar.

create table if not exists public.conv_etiquetas (
  id uuid primary key default gen_random_uuid(),
  nome text not null,
  cor text not null default 'lilas',
  criado_em timestamptz not null default now(),
  criado_por uuid references auth.users(id) on delete set null,
  constraint conv_etiquetas_nome_ck check (char_length(btrim(nome)) between 1 and 24),
  -- Paleta fixa (ver CORES_ETIQUETA em src/lib/conversas/etiquetas.ts)
  constraint conv_etiquetas_cor_ck check (cor in ('lilas', 'roxo', 'contorno', 'rosa', 'verde', 'amarelo', 'cinza'))
);
create unique index if not exists conv_etiquetas_nome_uk on public.conv_etiquetas (lower(nome));

create table if not exists public.conversa_etiquetas (
  conversa_id uuid not null references public.conversas(id) on delete cascade,
  etiqueta_id uuid not null references public.conv_etiquetas(id) on delete cascade,
  criado_em timestamptz not null default now(),
  criado_por uuid references auth.users(id) on delete set null,
  primary key (conversa_id, etiqueta_id)
);
create index if not exists conversa_etiquetas_etiqueta_idx on public.conversa_etiquetas (etiqueta_id);

alter table public.conv_etiquetas enable row level security;
alter table public.conversa_etiquetas enable row level security;

drop policy if exists "Conversas: etiquetas só da equipe" on public.conv_etiquetas;
create policy "Conversas: etiquetas só da equipe" on public.conv_etiquetas for select to authenticated
  using ((select private.is_comercial()));
drop policy if exists "Conversas: etiquetas das conversas só da equipe" on public.conversa_etiquetas;
create policy "Conversas: etiquetas das conversas só da equipe" on public.conversa_etiquetas for select to authenticated
  using ((select private.is_comercial()));

revoke all on public.conv_etiquetas, public.conversa_etiquetas from public, anon, authenticated;
grant select on public.conv_etiquetas, public.conversa_etiquetas to authenticated;
grant all on public.conv_etiquetas, public.conversa_etiquetas to service_role;

-- Etiquetas da equipe com quantas conversas usam cada uma (janela "Gerenciar etiquetas" e filtro da lista)
create or replace function public.conv_etiquetas_listar()
 returns table(id uuid, nome text, cor text, conversas integer)
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
begin
  perform private.f1_exigir_comercial();
  return query
  select e.id, e.nome, e.cor, (select count(*)::int from public.conversa_etiquetas ce where ce.etiqueta_id = e.id)
  from public.conv_etiquetas e
  order by lower(e.nome);
end $function$;

-- Cria (p_id nulo) ou renomeia/troca a cor. Até 12 etiquetas, nomes sem repetir (maiúsculas não contam).
create or replace function public.conv_etiqueta_salvar(p_id uuid, p_nome text, p_cor text)
 returns uuid
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  u uuid := private.f1_exigir_comercial();
  v_nome text := btrim(regexp_replace(coalesce(p_nome, ''), '\s+', ' ', 'g'));
  v_id uuid;
begin
  if v_nome = '' then raise exception 'Dê um nome para a etiqueta' using errcode = '22023'; end if;
  if char_length(v_nome) > 24 then raise exception 'O nome da etiqueta pode ter até 24 letras' using errcode = '22023'; end if;
  if p_cor is null or p_cor not in ('lilas', 'roxo', 'contorno', 'rosa', 'verde', 'amarelo', 'cinza') then
    raise exception 'Escolha uma cor da lista' using errcode = '22023';
  end if;
  -- Uma criação por vez (o limite de 12 não estoura com dois cliques ao mesmo tempo)
  perform pg_advisory_xact_lock(hashtext('public.conv_etiquetas'));
  if exists (select 1 from public.conv_etiquetas e where lower(e.nome) = lower(v_nome) and e.id is distinct from p_id) then
    raise exception 'Já existe uma etiqueta com esse nome' using errcode = '23505';
  end if;
  if p_id is null then
    if (select count(*) from public.conv_etiquetas) >= 12 then
      raise exception 'A equipe já tem 12 etiquetas. Exclua ou renomeie uma antes de criar outra.' using errcode = '23514';
    end if;
    insert into public.conv_etiquetas (nome, cor, criado_por) values (v_nome, p_cor, u) returning id into v_id;
  else
    update public.conv_etiquetas set nome = v_nome, cor = p_cor where id = p_id returning id into v_id;
    if v_id is null then raise exception 'Etiqueta não encontrada' using errcode = 'P0002'; end if;
  end if;
  return v_id;
end $function$;

-- Exclui a etiqueta e tira ela de todas as conversas (cascata)
create or replace function public.conv_etiqueta_excluir(p_id uuid)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  perform private.f1_exigir_comercial();
  delete from public.conv_etiquetas where id = p_id;
  if not found then raise exception 'Etiqueta não encontrada' using errcode = 'P0002'; end if;
end $function$;

-- Põe (p_aplicar = true) ou tira a etiqueta de uma conversa
create or replace function public.conversa_etiquetar(p_conversa uuid, p_etiqueta uuid, p_aplicar boolean default true)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare u uuid := private.f1_exigir_comercial();
begin
  if not exists (select 1 from public.conversas c where c.id = p_conversa) then
    raise exception 'Conversa não encontrada' using errcode = 'P0002';
  end if;
  if coalesce(p_aplicar, true) then
    if not exists (select 1 from public.conv_etiquetas e where e.id = p_etiqueta) then
      raise exception 'Etiqueta não encontrada' using errcode = 'P0002';
    end if;
    insert into public.conversa_etiquetas (conversa_id, etiqueta_id, criado_por) values (p_conversa, p_etiqueta, u)
    on conflict (conversa_id, etiqueta_id) do nothing;
  else
    delete from public.conversa_etiquetas where conversa_id = p_conversa and etiqueta_id = p_etiqueta;
  end if;
end $function$;

revoke all on function public.conv_etiquetas_listar() from public, anon;
revoke all on function public.conv_etiqueta_salvar(uuid, text, text) from public, anon;
revoke all on function public.conv_etiqueta_excluir(uuid) from public, anon;
revoke all on function public.conversa_etiquetar(uuid, uuid, boolean) from public, anon;
grant execute on function public.conv_etiquetas_listar(), public.conv_etiqueta_salvar(uuid, text, text),
  public.conv_etiqueta_excluir(uuid), public.conversa_etiquetar(uuid, uuid, boolean) to authenticated, service_role;
