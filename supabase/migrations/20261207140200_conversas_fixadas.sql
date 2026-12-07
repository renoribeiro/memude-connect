-- Conversas: fixar conversa no topo da lista (como no WhatsApp), valendo para a equipe inteira
-- (igual aos fixados do número compartilhado). Limite: 5 conversas fixadas ao mesmo tempo.
-- Por que 5 e não 3 como no WhatsApp: os fixados aqui são da equipe toda e somam todos os números da MeMude
-- (o WhatsApp limita 3 por aparelho); 5 ainda cabe na primeira tela do celular sem empurrar para baixo
-- quem está esperando resposta.
-- Só no Connect: a Evolution API v2.3.7 não repassa o "fixado" do celular (o evento chats.update chega só com
-- remoteJid/instanceId, e o modelo Chat não tem esse campo), então fixar no celular não aparece aqui e vice-versa.
-- O corretor parceiro não vê nem mexe nos fixados (RLS só da equipe; conversas_listar só ordena por fixado para a equipe).

create table if not exists public.conversa_fixadas (
  conversa_id uuid primary key references public.conversas(id) on delete cascade,
  fixada_em timestamptz not null default now(),
  fixada_por uuid references auth.users(id) on delete set null
);

alter table public.conversa_fixadas enable row level security;
drop policy if exists "Conversas: fixadas só da equipe" on public.conversa_fixadas;
create policy "Conversas: fixadas só da equipe" on public.conversa_fixadas for select to authenticated
  using ((select private.is_comercial()));

revoke all on public.conversa_fixadas from public, anon, authenticated;
grant select on public.conversa_fixadas to authenticated;
grant all on public.conversa_fixadas to service_role;

-- Fixa (p_fixar = true) ou desafixa. Conversa arquivada não pode ser fixada (e perde o fixado ao ser arquivada:
-- fixados de conversas arquivadas são limpos aqui e não contam para o limite nem aparecem no topo da lista).
create or replace function public.conversa_fixar(p_conversa uuid, p_fixar boolean default true)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare u uuid := private.f1_exigir_comercial(); v_arquivada boolean;
begin
  select c.arquivada into v_arquivada from public.conversas c where c.id = p_conversa;
  if not found then raise exception 'Conversa não encontrada' using errcode = 'P0002'; end if;
  if not coalesce(p_fixar, true) then
    delete from public.conversa_fixadas where conversa_id = p_conversa;
    return;
  end if;
  if v_arquivada then raise exception 'Tire a conversa das arquivadas antes de fixar' using errcode = '22023'; end if;
  if exists (select 1 from public.conversa_fixadas f where f.conversa_id = p_conversa) then return; end if;
  -- Um fixado por vez (o limite não estoura com dois cliques ao mesmo tempo)
  perform pg_advisory_xact_lock(hashtext('public.conversa_fixadas'));
  delete from public.conversa_fixadas f using public.conversas c where c.id = f.conversa_id and c.arquivada;
  if (select count(*) from public.conversa_fixadas) >= 5 then
    raise exception 'Dá para fixar até 5 conversas. Desafixe uma antes.' using errcode = '23514';
  end if;
  insert into public.conversa_fixadas (conversa_id, fixada_por) values (p_conversa, u)
  on conflict (conversa_id) do nothing;
end $function$;

revoke all on function public.conversa_fixar(uuid, boolean) from public, anon;
grant execute on function public.conversa_fixar(uuid, boolean) to authenticated, service_role;
