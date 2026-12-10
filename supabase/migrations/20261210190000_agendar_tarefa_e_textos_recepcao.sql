-- 10/12/2026: (1) "Agendar tarefa" em qualquer tela da equipe (ficha, conversa, visita, Hoje e Agenda);
--             (2) textos do Kit de recepção editáveis e salvos como padrão.

-- ===== 1) Agendar tarefa =====
create or replace function public.tarefa_agendar(
  p_titulo text, p_quando timestamptz, p_lead uuid default null, p_visita uuid default null,
  p_conversa uuid default null, p_dono uuid default null, p_observacao text default null)
returns uuid language plpgsql security definer set search_path to '' as $function$
declare
  ator uuid := private.f1_exigir_comercial();
  t text := btrim(coalesce(p_titulo, ''));
  v_obs text := nullif(left(btrim(coalesce(p_observacao, '')), 1000), '');
  v_lead uuid := p_lead;
  v_dono uuid := coalesce(p_dono, ator);
  v_id uuid;
begin
  if length(t) < 3 or length(t) > 200 then
    raise exception 'Escreva o que precisa fazer (3 a 200 caracteres)' using errcode = '22023';
  end if;
  if p_quando is null or p_quando < now() - interval '5 minutes' or p_quando > now() + interval '365 days' then
    raise exception 'Escolha uma data e um horário no futuro' using errcode = '22023';
  end if;
  if not exists (select 1 from public.user_roles r where r.user_id = v_dono and r.role in ('admin','sdr','closer')) then
    raise exception 'O responsável precisa ser da equipe comercial' using errcode = '22023';
  end if;
  if p_visita is not null then
    select coalesce(v_lead, v.lead_id) into v_lead from public.visitas v where v.id = p_visita and v.deleted_at is null;
    if not found then raise exception 'Visita não encontrada' using errcode = 'P0002'; end if;
  end if;
  if p_conversa is not null then
    select coalesce(v_lead, c.lead_id) into v_lead from public.conversas c where c.id = p_conversa;
    if not found then raise exception 'Conversa não encontrada' using errcode = 'P0002'; end if;
  end if;
  if v_lead is not null and not exists (select 1 from public.leads l where l.id = v_lead and l.deleted_at is null) then
    raise exception 'Lead não encontrado' using errcode = 'P0002';
  end if;

  insert into public.tarefas (tipo, titulo, visita_id, lead_id, dono_id, disponivel_em, vence_em, status, observacao)
  values ('atividade', t, p_visita, v_lead, v_dono, p_quando, p_quando + interval '1 hour', 'pendente', v_obs)
  returning id into v_id;
  return v_id;
end $function$;

revoke all on function public.tarefa_agendar(text, timestamptz, uuid, uuid, uuid, uuid, text) from public, anon;
grant execute on function public.tarefa_agendar(text, timestamptz, uuid, uuid, uuid, uuid, text) to authenticated;

-- ===== 2) Textos do Kit de recepção salvos pela equipe =====
-- empreendimento_id null = vale para todos (pergunta de qualificação e Minha Casa, Minha Vida).
create table if not exists public.recepcao_textos (
  id uuid primary key default gen_random_uuid(),
  empreendimento_id uuid references public.empreendimentos(id) on delete cascade,
  mensagem text not null check (mensagem in ('apresentacao', 'empreendimento', 'localizacao', 'qualificacao', 'mcmv')),
  texto text not null check (length(btrim(texto)) between 2 and 4000),
  editado_por uuid references auth.users(id) on delete set null,
  editado_em timestamptz not null default now(),
  unique nulls not distinct (empreendimento_id, mensagem)
);
alter table public.recepcao_textos enable row level security;
revoke all on table public.recepcao_textos from public, anon, authenticated;
grant select on table public.recepcao_textos to authenticated;
grant all on table public.recepcao_textos to service_role;
drop policy if exists recepcao_textos_ler on public.recepcao_textos;
create policy recepcao_textos_ler on public.recepcao_textos for select to authenticated using ((select private.is_comercial()));
comment on table public.recepcao_textos is 'Kit de recepção: textos editados e salvos como padrão pela equipe (por empreendimento ou para todos).';

create or replace function public.recepcao_texto_salvar(p_empreendimento uuid, p_mensagem text, p_texto text)
returns void language plpgsql security definer set search_path to '' as $function$
declare ator uuid := private.f1_exigir_comercial(); v_texto text := btrim(coalesce(p_texto, ''));
begin
  if p_mensagem not in ('apresentacao', 'empreendimento', 'localizacao', 'qualificacao', 'mcmv') then
    raise exception 'Mensagem desconhecida' using errcode = '22023';
  end if;
  if length(v_texto) < 2 or length(v_texto) > 4000 then
    raise exception 'O texto precisa ter de 2 a 4000 caracteres' using errcode = '22023';
  end if;
  -- Qualificação e MCMV são iguais para todos; as outras dependem do empreendimento
  if p_mensagem in ('qualificacao', 'mcmv') then
    p_empreendimento := null;
  elsif p_empreendimento is null or not exists (select 1 from public.empreendimentos e where e.id = p_empreendimento) then
    raise exception 'Escolha o empreendimento' using errcode = '22023';
  end if;
  insert into public.recepcao_textos (empreendimento_id, mensagem, texto, editado_por, editado_em)
  values (p_empreendimento, p_mensagem, v_texto, ator, now())
  on conflict (empreendimento_id, mensagem) do update set texto = excluded.texto, editado_por = excluded.editado_por, editado_em = now();
end $function$;

create or replace function public.recepcao_texto_restaurar(p_empreendimento uuid, p_mensagem text)
returns void language plpgsql security definer set search_path to '' as $function$
begin
  perform private.f1_exigir_comercial();
  delete from public.recepcao_textos
   where mensagem = p_mensagem
     and empreendimento_id is not distinct from (case when p_mensagem in ('qualificacao', 'mcmv') then null else p_empreendimento end);
end $function$;

revoke all on function public.recepcao_texto_salvar(uuid, text, text) from public, anon;
revoke all on function public.recepcao_texto_restaurar(uuid, text) from public, anon;
grant execute on function public.recepcao_texto_salvar(uuid, text, text) to authenticated;
grant execute on function public.recepcao_texto_restaurar(uuid, text) to authenticated;
