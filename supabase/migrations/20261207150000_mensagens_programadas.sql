-- MeMude Conversas — "Programar mensagem": o texto digitado sai na data e hora escolhidas, como uma mensagem normal
-- de quem programou (mesma assinatura, mesmo registro em mensagens, mesmos limites por número e por pessoa).
--
-- Fila: public.mensagens_programadas. Escrita só pelas funções abaixo (SECURITY DEFINER). Quem envia é a Edge Function
-- conversas-programadas, chamada pelo pg_cron só quando há mensagem vencida (migração 20261207150100), ou pelo botão
-- "Enviar agora" / "Tentar de novo" (JWT de quem programou).
--
-- Regras
--   * Programar: quem pode responder a conversa (equipe em qualquer uma; corretor só nas dele). Texto só (v1).
--   * Horário: no futuro e até 30 dias. Até 10 programadas por conversa e 200 por pessoa.
--   * Editar / Enviar agora / Tentar de novo: só quem programou. Cancelar: quem programou ou a equipe comercial.
--   * Na hora de enviar: se quem programou perdeu o acesso (desativado, corretor inativo, conversa transferida) ou a
--     conversa mudou de responsável, a mensagem é cancelada com o motivo e a pessoa recebe um aviso.
--   * Número desconectado: continua na fila e tenta de novo a cada 5 min (não conta como tentativa).
--   * Limite de envio (40/min por número, 20/min por pessoa, em conv_mensagem_saida): espera 1 min (não conta tentativa).
--   * Falha no WhatsApp: até 3 tentativas (5 e 10 min depois); depois fica "Não enviada" com "Tentar de novo".
--   * O limite de 40 conversas novas por dia por número vale na abertura da conversa (conversa_iniciar); a mensagem
--     programada só existe em conversa já aberta, então não conta como conversa nova.

-- ============================================================
-- Tabela
-- ============================================================
create table if not exists public.mensagens_programadas (
  id uuid primary key default gen_random_uuid(),
  conversa_id uuid not null references public.conversas(id) on delete cascade,
  autor_id uuid not null references auth.users(id) on delete cascade,
  texto text not null check (length(btrim(texto)) between 1 and 4000),
  enviar_em timestamptz not null,               -- horário escolhido (o que aparece na tela)
  tentar_em timestamptz not null,               -- próxima tentativa (= enviar_em; muda com novas tentativas)
  status text not null default 'agendada' check (status in ('agendada', 'enviando', 'enviada', 'cancelada', 'erro')),
  tentativas int not null default 0,
  erro text,
  mensagem_id uuid references public.mensagens(id) on delete set null,
  dono_ao_programar uuid,                       -- responsável pela conversa quando foi programada
  reivindicada_em timestamptz,
  enviada_em timestamptz,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  cancelado_por uuid,
  motivo text
);

create index if not exists mensagens_programadas_fila_idx on public.mensagens_programadas (tentar_em) where status = 'agendada';
create index if not exists mensagens_programadas_conversa_idx on public.mensagens_programadas (conversa_id)
  where status in ('agendada', 'enviando', 'erro');
create index if not exists mensagens_programadas_autor_idx on public.mensagens_programadas (autor_id)
  where status in ('agendada', 'enviando', 'erro');

alter table public.mensagens_programadas enable row level security;
revoke all on public.mensagens_programadas from public, anon, authenticated;
grant select on public.mensagens_programadas to authenticated;
drop policy if exists "Mensagens programadas de conversa visível" on public.mensagens_programadas;
create policy "Mensagens programadas de conversa visível" on public.mensagens_programadas for select to authenticated
  using (private.conv_pode_ver(conversa_id));

-- Tempo real: a faixa de programadas atualiza sozinha (a RLS acima decide quem recebe o evento)
do $$ begin
  begin alter publication supabase_realtime add table public.mensagens_programadas; exception when duplicate_object then null; end;
end $$;

-- ============================================================
-- Apoio (privadas)
-- ============================================================

-- Texto e horário válidos; devolve o texto sem espaços nas pontas.
create or replace function private.mp_validar(p_texto text, p_enviar_em timestamptz)
returns text language plpgsql immutable set search_path to '' as $$
declare t text := btrim(coalesce(p_texto, ''));
begin
  if t = '' then raise exception 'Escreva a mensagem' using errcode = '22023'; end if;
  if length(t) > 4000 then raise exception 'A mensagem passa de 4.000 caracteres' using errcode = '22023'; end if;
  if p_enviar_em is null then raise exception 'Escolha a data e a hora' using errcode = '22023'; end if;
  return t;
end $$;

create or replace function private.mp_validar_horario(p_enviar_em timestamptz)
returns void language plpgsql stable set search_path to '' as $$
begin
  if p_enviar_em <= now() then raise exception 'Escolha um horário no futuro' using errcode = '22023'; end if;
  if p_enviar_em > now() + interval '30 days' then raise exception 'Programe para no máximo 30 dias' using errcode = '22023'; end if;
end $$;

-- Por que a mensagem de p_autor não pode mais sair nesta conversa (null = pode).
-- Não usa auth.uid(): roda também no envio automático (chave do servidor).
create or replace function private.mp_motivo_bloqueio(p_autor uuid, p_conversa uuid, p_dono_antes uuid)
returns text language plpgsql stable security definer set search_path to '' as $$
declare c public.conversas; equipe boolean; ativo boolean; corretor_status text;
begin
  select * into c from public.conversas where id = p_conversa;
  if c.id is null then return 'A conversa não existe mais.'; end if;
  select coalesce(bool_and(coalesce(p.is_active, true)), true) into ativo from public.profiles p where p.user_id = p_autor;
  if not ativo then return 'Quem programou foi desativado no Connect.'; end if;
  equipe := exists (select 1 from public.user_roles r where r.user_id = p_autor and r.role in ('admin', 'sdr', 'closer'));
  if c.dono_id is distinct from p_dono_antes and c.dono_id is distinct from p_autor then
    return 'A conversa mudou de responsável depois que a mensagem foi programada.';
  end if;
  if not equipe then
    if c.dono_id is distinct from p_autor then return 'A conversa não está mais com quem programou.'; end if;
    select co.status::text into corretor_status from public.corretores co where co.id = private.conv_user_corretor(p_autor);
    if corretor_status is null or corretor_status <> 'ativo' then return 'O corretor que programou está inativo.'; end if;
  end if;
  return null;
end $$;

-- Aviso (sino e, se p_push, notificação no aparelho) para quem programou.
create or replace function private.mp_avisar(r public.mensagens_programadas, p_titulo text, p_motivo text, p_abrir_conversa boolean, p_push boolean)
returns void language plpgsql security definer set search_path to '' as $$
declare equipe boolean := exists (select 1 from public.user_roles x where x.user_id = r.autor_id and x.role in ('admin', 'sdr', 'closer'));
begin
  perform private.notificar(array[r.autor_id], 'info', p_titulo,
    p_motivo || ' Mensagem: "' || left(r.texto, 120) || case when length(r.texto) > 120 then '…' else '' end || '"',
    null, null, jsonb_build_object('tipo', 'mensagem_programada', 'conversa_id', r.conversa_id, 'mensagem_programada_id', r.id),
    case when equipe then '/conversas?c=' || r.conversa_id when p_abrir_conversa then '/app/c/' || r.conversa_id else '/app' end,
    p_push);
end $$;

-- ============================================================
-- Funções do navegador (authenticated)
-- ============================================================

create or replace function public.mensagem_programada_criar(p_conversa uuid, p_texto text, p_enviar_em timestamptz)
returns uuid language plpgsql security definer set search_path to '' as $$
declare u uuid := private.conv_exigir_ver(p_conversa); c public.conversas; n public.conv_numeros; t text; v_motivo text; v_id uuid;
begin
  if not private.conv_pode_responder(p_conversa) then
    raise exception 'Só quem atende esta conversa pode programar mensagens' using errcode = '42501';
  end if;
  t := private.mp_validar(p_texto, p_enviar_em);
  perform private.mp_validar_horario(p_enviar_em);
  select * into c from public.conversas where id = p_conversa for update;
  select * into n from public.conv_numeros where id = c.numero_id;
  if n.id is null or not n.ativo then raise exception 'O número desta conversa foi desativado' using errcode = '22023'; end if;
  v_motivo := private.mp_motivo_bloqueio(u, p_conversa, c.dono_id);
  if v_motivo is not null then raise exception '%', v_motivo using errcode = '42501'; end if;
  if (select count(*) from public.mensagens_programadas where conversa_id = p_conversa and status in ('agendada', 'enviando', 'erro')) >= 10 then
    raise exception 'Esta conversa já tem 10 mensagens programadas. Envie ou cancele alguma antes.' using errcode = '22023';
  end if;
  if (select count(*) from public.mensagens_programadas where autor_id = u and status in ('agendada', 'enviando', 'erro')) >= 200 then
    raise exception 'Você já tem 200 mensagens programadas. Envie ou cancele algumas antes.' using errcode = '22023';
  end if;
  insert into public.mensagens_programadas (conversa_id, autor_id, texto, enviar_em, tentar_em, dono_ao_programar)
  values (p_conversa, u, t, p_enviar_em, p_enviar_em, c.dono_id)
  returning id into v_id;
  return v_id;
end $$;

-- Lê a programada travada e confere que é de quem está logado (editar, enviar agora).
create or replace function private.mp_minha_editavel(p_id uuid)
returns public.mensagens_programadas language plpgsql security definer set search_path to '' as $$
declare u uuid := auth.uid(); r public.mensagens_programadas;
begin
  if u is null then raise exception 'Faça login' using errcode = '42501'; end if;
  select * into r from public.mensagens_programadas where id = p_id for update;
  if r.id is null or not private.conv_pode_ver(r.conversa_id) then
    raise exception 'Mensagem programada não encontrada' using errcode = 'P0002';
  end if;
  if r.autor_id <> u then raise exception 'Só quem programou pode alterar esta mensagem' using errcode = '42501'; end if;
  if r.status = 'enviando' then raise exception 'A mensagem já está saindo. Aguarde um instante.' using errcode = '22023'; end if;
  if r.status not in ('agendada', 'erro') then raise exception 'Esta mensagem não está mais programada' using errcode = '22023'; end if;
  if not private.conv_pode_responder(r.conversa_id) then
    raise exception 'Só quem atende esta conversa pode enviar' using errcode = '42501';
  end if;
  return r;
end $$;

create or replace function public.mensagem_programada_editar(p_id uuid, p_texto text, p_enviar_em timestamptz)
returns void language plpgsql security definer set search_path to '' as $$
declare r public.mensagens_programadas := private.mp_minha_editavel(p_id); t text;
begin
  t := private.mp_validar(p_texto, p_enviar_em);
  perform private.mp_validar_horario(p_enviar_em);
  update public.mensagens_programadas set texto = t, enviar_em = p_enviar_em, tentar_em = p_enviar_em, status = 'agendada',
    tentativas = 0, erro = null, atualizado_em = now()
  where id = r.id;
end $$;

-- "Enviar agora" e "Tentar de novo": volta para a fila já vencida (a Edge Function envia em seguida).
create or replace function public.mensagem_programada_enviar_agora(p_id uuid)
returns void language plpgsql security definer set search_path to '' as $$
declare r public.mensagens_programadas := private.mp_minha_editavel(p_id);
begin
  update public.mensagens_programadas set status = 'agendada', enviar_em = least(enviar_em, now()), tentar_em = now(),
    tentativas = 0, erro = null, atualizado_em = now()
  where id = r.id;
end $$;

create or replace function public.mensagem_programada_cancelar(p_id uuid)
returns void language plpgsql security definer set search_path to '' as $$
declare u uuid := auth.uid(); r public.mensagens_programadas; quem text;
begin
  if u is null then raise exception 'Faça login' using errcode = '42501'; end if;
  select * into r from public.mensagens_programadas where id = p_id for update;
  if r.id is null or not private.conv_pode_ver(r.conversa_id) then
    raise exception 'Mensagem programada não encontrada' using errcode = 'P0002';
  end if;
  if r.autor_id <> u and not private.is_comercial() then
    raise exception 'Só quem programou ou a equipe pode cancelar' using errcode = '42501';
  end if;
  if r.status = 'enviando' then raise exception 'A mensagem já está saindo. Não dá mais para cancelar.' using errcode = '22023'; end if;
  if r.status not in ('agendada', 'erro') then raise exception 'Esta mensagem não está mais programada' using errcode = '22023'; end if;
  quem := coalesce(private.conv_nome_usuario(u), 'Equipe');
  update public.mensagens_programadas set status = 'cancelada', cancelado_por = u, atualizado_em = now(),
    motivo = case when r.autor_id = u then 'Cancelada por quem programou' else 'Cancelada por ' || quem end
  where id = r.id;
  if r.autor_id <> u then
    perform private.mp_avisar(r, 'Mensagem programada cancelada', quem || ' cancelou a sua mensagem programada.', true, false);
  end if;
end $$;

-- Programadas pendentes da conversa (agendadas, saindo e não enviadas), com o nome de quem programou.
create or replace function public.mensagens_programadas_listar(p_conversa uuid)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare u uuid := private.conv_exigir_ver(p_conversa); equipe boolean := private.is_comercial();
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', p.id, 'conversa_id', p.conversa_id, 'texto', p.texto, 'enviar_em', p.enviar_em, 'tentar_em', p.tentar_em,
      'status', p.status, 'tentativas', p.tentativas, 'erro', p.erro, 'autor_id', p.autor_id,
      'autor_nome', private.conv_nome_usuario(p.autor_id), 'criado_em', p.criado_em,
      'pode_editar', p.autor_id = u, 'pode_cancelar', p.autor_id = u or equipe) order by p.enviar_em, p.criado_em)
    from public.mensagens_programadas p
    where p.conversa_id = p_conversa and p.status in ('agendada', 'enviando', 'erro')), '[]'::jsonb);
end $$;

revoke all on function public.mensagem_programada_criar(uuid, text, timestamptz) from public, anon;
revoke all on function public.mensagem_programada_editar(uuid, text, timestamptz) from public, anon;
revoke all on function public.mensagem_programada_enviar_agora(uuid) from public, anon;
revoke all on function public.mensagem_programada_cancelar(uuid) from public, anon;
revoke all on function public.mensagens_programadas_listar(uuid) from public, anon;
grant execute on function public.mensagem_programada_criar(uuid, text, timestamptz) to authenticated;
grant execute on function public.mensagem_programada_editar(uuid, text, timestamptz) to authenticated;
grant execute on function public.mensagem_programada_enviar_agora(uuid) to authenticated;
grant execute on function public.mensagem_programada_cancelar(uuid) to authenticated;
grant execute on function public.mensagens_programadas_listar(uuid) to authenticated;

revoke all on function private.mp_validar(text, timestamptz) from public, anon, authenticated;
revoke all on function private.mp_validar_horario(timestamptz) from public, anon, authenticated;
revoke all on function private.mp_motivo_bloqueio(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function private.mp_avisar(public.mensagens_programadas, text, text, boolean, boolean) from public, anon, authenticated;
revoke all on function private.mp_minha_editavel(uuid) from public, anon, authenticated;

-- ============================================================
-- Envio (só a Edge Function, com a chave do servidor)
-- ============================================================

-- Pega até p_limite mensagens vencidas (ou só p_id, no "Enviar agora"), confere acesso e número, grava a saída em
-- mensagens (conv_mensagem_saida: limites por número e por pessoa) e devolve o que a Edge Function deve mandar.
create or replace function public.mp_reivindicar(p_limite int default 10, p_id uuid default null)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  r public.mensagens_programadas; c public.conversas; n public.conv_numeros; v_motivo text; msg uuid; assinatura text;
  saida jsonb := '[]'::jsonb;
begin
  -- "Enviando" há mais de 10 minutos: a função caiu no meio. Se o WhatsApp confirmou, conta como enviada; senão volta.
  update public.mensagens_programadas p set status = 'enviada', enviada_em = coalesce(p.enviada_em, now()), erro = null, atualizado_em = now()
    from public.mensagens m
   where p.status = 'enviando' and p.reivindicada_em < now() - interval '10 minutes' and m.id = p.mensagem_id and m.wa_id is not null;
  delete from public.mensagens m using public.mensagens_programadas p
   where p.status = 'enviando' and p.reivindicada_em < now() - interval '10 minutes' and m.id = p.mensagem_id
     and m.wa_id is null and m.status in ('pendente', 'erro');
  update public.mensagens_programadas set status = case when tentativas >= 3 then 'erro' else 'agendada' end, mensagem_id = null,
    tentar_em = now(), erro = 'O envio foi interrompido', atualizado_em = now()
   where status = 'enviando' and reivindicada_em < now() - interval '10 minutes';

  for r in
    update public.mensagens_programadas set status = 'enviando', tentativas = tentativas + 1, reivindicada_em = now(), atualizado_em = now()
    where id in (select id from public.mensagens_programadas
                 where status = 'agendada' and tentar_em <= now() and (p_id is null or id = p_id)
                 order by tentar_em limit least(greatest(p_limite, 1), 20) for update skip locked)
    returning *
  loop
    begin
      select * into c from public.conversas where id = r.conversa_id;
      select * into n from public.conv_numeros where id = c.numero_id;
      v_motivo := private.mp_motivo_bloqueio(r.autor_id, r.conversa_id, r.dono_ao_programar);
      if v_motivo is null and (n.id is null or not n.ativo) then v_motivo := 'O número desta conversa foi desativado.'; end if;
      if v_motivo is not null then
        update public.mensagens_programadas set status = 'cancelada', motivo = v_motivo, erro = null, atualizado_em = now() where id = r.id;
        perform private.mp_avisar(r, 'Mensagem programada cancelada', v_motivo, false, true);
        continue;
      end if;
      -- Número desconectado: continua na fila (não conta como tentativa)
      if n.status <> 'aberto' then
        update public.mensagens_programadas set status = 'agendada', tentativas = greatest(r.tentativas - 1, 0),
          tentar_em = now() + interval '5 minutes', atualizado_em = now(),
          erro = 'O número "' || n.nome || '" está desconectado. A mensagem sai assim que reconectar.'
        where id = r.id;
        continue;
      end if;
      -- Mesmo registro e mesmos limites de uma mensagem normal (40/min por número, 20/min por pessoa)
      begin
        msg := public.conv_mensagem_saida(jsonb_build_object('conversa_id', r.conversa_id, 'autor_id', r.autor_id,
          'autor_nome', private.conv_nome_usuario(r.autor_id), 'tipo', 'texto', 'texto', r.texto));
      exception when sqlstate '22023' then
        update public.mensagens_programadas set status = 'agendada', tentativas = greatest(r.tentativas - 1, 0),
          tentar_em = now() + interval '1 minute', erro = left(sqlerrm, 300), atualizado_em = now()
        where id = r.id;
        continue;
      end;
      -- Mesma assinatura de conversa_preparar_envio
      assinatura := '*' || coalesce(split_part(private.conv_nome_usuario(r.autor_id), ' ', 1), 'Equipe') || ' · '
        || private.conv_rotulo_papel(r.autor_id) || '*';
      update public.mensagens_programadas set mensagem_id = msg where id = r.id;
      saida := saida || jsonb_build_object('id', r.id, 'mensagem_id', msg, 'instancia', n.instancia, 'telefone', c.telefone,
        'texto', assinatura || E'\n' || r.texto);
    exception when others then
      update public.mensagens_programadas set status = case when r.tentativas >= 3 then 'erro' else 'agendada' end,
        tentar_em = now() + make_interval(mins => 5 * r.tentativas), erro = left(sqlerrm, 300), atualizado_em = now()
      where id = r.id;
      if r.tentativas >= 3 then
        perform private.mp_avisar(r, 'Mensagem programada não enviada',
          'Tentamos 3 vezes e não conseguimos enviar. Abra a conversa e toque em "Tentar de novo".', true, true);
      end if;
    end;
  end loop;
  return saida;
end $$;

-- Resultado do envio. Falha: apaga a saída pendente (não fica bolha de erro no chat; a faixa mostra o estado) e
-- tenta de novo em 5 e 10 min; na 3ª falha fica "Não enviada" e quem programou recebe um aviso.
create or replace function public.mp_resultado(p_id uuid, p_wa_id text, p_erro text default null)
returns void language plpgsql security definer set search_path to '' as $$
declare r public.mensagens_programadas;
begin
  select * into r from public.mensagens_programadas where id = p_id for update;
  if r.id is null then return; end if;
  if p_erro is null then
    if r.mensagem_id is not null then perform public.conv_mensagem_resultado(r.mensagem_id, p_wa_id, null); end if;
    update public.mensagens_programadas set status = 'enviada', enviada_em = now(), erro = null, atualizado_em = now() where id = p_id;
    return;
  end if;
  if r.status <> 'enviando' then return; end if;
  if r.mensagem_id is not null then
    delete from public.mensagens where id = r.mensagem_id and wa_id is null and status in ('pendente', 'erro');
  end if;
  update public.mensagens_programadas set status = case when r.tentativas >= 3 then 'erro' else 'agendada' end, mensagem_id = null,
    tentar_em = now() + make_interval(mins => 5 * r.tentativas), erro = left(p_erro, 300), atualizado_em = now()
  where id = p_id;
  if r.tentativas >= 3 then
    perform private.mp_avisar(r, 'Mensagem programada não enviada',
      'Tentamos 3 vezes e o WhatsApp não confirmou. Abra a conversa e toque em "Tentar de novo".', true, true);
  end if;
end $$;

revoke all on function public.mp_reivindicar(int, uuid) from public, anon, authenticated;
revoke all on function public.mp_resultado(uuid, text, text) from public, anon, authenticated;
grant execute on function public.mp_reivindicar(int, uuid) to service_role;
grant execute on function public.mp_resultado(uuid, text, text) to service_role;

-- ============================================================
-- Conversa mudou de responsável: as programadas de quem não é o novo responsável são canceladas na hora
-- ============================================================
create or replace function private.mp_dono_mudou()
returns trigger language plpgsql security definer set search_path to '' as $$
declare r public.mensagens_programadas; v_motivo text := 'A conversa foi transferida antes do envio.';
begin
  if new.dono_id is not distinct from old.dono_id then return null; end if;
  for r in
    update public.mensagens_programadas set status = 'cancelada', motivo = v_motivo, atualizado_em = now()
    where conversa_id = new.id and status in ('agendada', 'erro') and autor_id is distinct from new.dono_id
    returning *
  loop
    -- Quem fez a transferência já está vendo a tela: aviso só no sino, sem notificação no aparelho
    perform private.mp_avisar(r, 'Mensagem programada cancelada', v_motivo, false, r.autor_id is distinct from (select auth.uid()));
  end loop;
  return null;
end $$;
revoke all on function private.mp_dono_mudou() from public, anon, authenticated;

drop trigger if exists conversas_mensagens_programadas on public.conversas;
create trigger conversas_mensagens_programadas after update of dono_id on public.conversas
  for each row execute function private.mp_dono_mudou();

notify pgrst, 'reload schema';
