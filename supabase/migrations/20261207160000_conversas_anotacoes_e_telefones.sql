-- MeMude Conversas — "Mensagens para mim" vira a conversa de anotações do número + telefones clicáveis no chat.
--
-- 1) Quando o número da MeMude manda mensagem para ele mesmo (WhatsApp "Mensagens para mim"), o webhook já grava como
--    uma conversa com o próprio telefone. Agora ela é marcada como ANOTAÇÕES:
--      - título "Anotações · <nome do número>";
--      - nunca tem lead, nunca tem dono (fica com a equipe; o corretor nunca vê), sem IA, sem etapa/funil;
--      - o Connect NÃO envia mensagens nela (decisão mais segura: nada sai por engano). Notas internas continuam valendo.
--    Tudo é garantido por gatilhos (sem mexer em conv_registrar_mensagem, conversa_transferir, etc.).
-- 2) conversa_por_telefone / conversa_iniciar_telefone: o número clicado numa mensagem abre a conversa existente
--    ou começa uma nova (mesma regra de limite diário de conversa_iniciar). Só a equipe comercial.

alter table public.conversas add column if not exists anotacoes boolean not null default false;
grant select (anotacoes) on public.conversas to authenticated;

-- ===== Gatilho: conversa de anotações =====
create or replace function private.conv_anotacoes_guarda()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_num public.conv_numeros;
begin
  if tg_op = 'UPDATE' and old.anotacoes and not new.anotacoes then
    raise exception 'A conversa de anotações do número não pode virar conversa de cliente' using errcode = '22023';
  end if;

  -- Conversa do número com ele mesmo ("Mensagens para mim")
  if not new.anotacoes then
    select * into v_num from public.conv_numeros where id = new.numero_id;
    if v_num.telefone is not null and new.telefone_chave is not null
       and public.normalize_phone_key(v_num.telefone) = new.telefone_chave then
      new.anotacoes := true;
    end if;
  end if;
  if not new.anotacoes then return new; end if;

  if v_num.id is null then select * into v_num from public.conv_numeros where id = new.numero_id; end if;
  if tg_op = 'UPDATE' and old.anotacoes then
    if new.lead_id is not null and old.lead_id is null then
      raise exception 'A conversa de anotações do número não tem cliente: não dá para vincular um lead' using errcode = '22023';
    end if;
    if new.dono_id is distinct from old.dono_id or new.dono_papel is distinct from old.dono_papel then
      raise exception 'A conversa de anotações do número fica com a equipe: não dá para assumir nem transferir' using errcode = '22023';
    end if;
  end if;

  new.lead_id := null;
  new.dono_id := null;
  new.dono_papel := 'sdr';
  new.nome_contato := 'Anotações · ' || coalesce(nullif(btrim(v_num.nome), ''), 'número da MeMude');
  new.etapa := 'novo';
  new.funil_etapa := null;
  new.funil_fase := null;
  new.ia_pendente_desde := null;
  new.ia_falta := null;
  new.resumo_ia := null;
  new.temperatura := null;
  new.aguardando_desde := null;
  return new;
end $$;

revoke all on function private.conv_anotacoes_guarda() from public, anon, authenticated;

drop trigger if exists conv_anotacoes_guarda on public.conversas;
create trigger conv_anotacoes_guarda
  before insert or update on public.conversas
  for each row execute function private.conv_anotacoes_guarda();

-- ===== Gatilho: o Connect não envia nada na conversa de anotações =====
-- (as mensagens que chegam do celular do número, origem 'celular', e as notas internas continuam entrando)
create or replace function private.conv_anotacoes_sem_envio()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  if new.direcao = 'saida' and new.origem is distinct from 'celular'
     and exists (select 1 from public.conversas c where c.id = new.conversa_id and c.anotacoes) then
    raise exception 'Esta é a conversa de anotações do número: o Connect não envia mensagens aqui. Use o WhatsApp do celular ou uma nota interna.'
      using errcode = '22023';
  end if;
  return new;
end $$;

revoke all on function private.conv_anotacoes_sem_envio() from public, anon, authenticated;

drop trigger if exists conv_anotacoes_sem_envio on public.mensagens;
create trigger conv_anotacoes_sem_envio
  before insert on public.mensagens
  for each row execute function private.conv_anotacoes_sem_envio();

-- Conversas que já existem com o próprio número (o gatilho completa os campos)
update public.conversas c set anotacoes = true
from public.conv_numeros n
where n.id = c.numero_id and not c.anotacoes and n.telefone is not null
  and c.telefone_chave = public.normalize_phone_key(n.telefone);

-- A IA já tinha analisado a conversa de anotações: as sugestões e alertas dela não valem
update public.ia_sugestoes s set status = 'substituida'
from public.conversas c where c.id = s.conversa_id and c.anotacoes and s.status = 'aberta';
update public.conv_alertas a set resolvido_em = now()
from public.conversas c where c.id = a.conversa_id and c.anotacoes and a.resolvido_em is null;

-- ===== Telefone clicado numa mensagem =====

/** Conversa mais recente com este telefone (qualquer número da MeMude), ou null. Só a equipe. */
create or replace function public.conversa_por_telefone(p_telefone text)
returns uuid
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_chave text;
begin
  perform private.f1_exigir_comercial();
  v_chave := public.normalize_phone_key(p_telefone);
  if v_chave is null then raise exception 'Telefone inválido' using errcode = '22023'; end if;
  return (select c.id from public.conversas c where c.telefone_chave = v_chave
          order by c.ultima_mensagem_em desc nulls last limit 1);
end $$;

revoke all on function public.conversa_por_telefone(text) from public, anon;
grant execute on function public.conversa_por_telefone(text) to authenticated;

/**
 * Começa (ou reabre) a conversa com um telefone. Se há lead com o telefone, usa conversa_iniciar (mesmas regras);
 * senão cria a conversa sem lead: o lead nasce sozinho quando o cliente responder (conv_registrar_mensagem).
 */
create or replace function public.conversa_iniciar_telefone(p_telefone text, p_nome text default null, p_numero uuid default null)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  u uuid := private.f1_exigir_comercial();
  v_chave text := public.normalize_phone_key(p_telefone);
  v_tel text := public.normalize_phone_canonical(p_telefone);
  v_nome text := nullif(left(btrim(regexp_replace(coalesce(p_nome, ''), '[*_~`[:cntrl:]]', '', 'g')), 80), '');
  v_lead uuid;
  v_id uuid;
  v_papel text;
  v_alvo text := case when private.has_role(private.f1_exigir_comercial(), 'closer'::public.app_role) then 'pos_visita' else 'qualificacao' end;
  n public.conv_numeros;
  hoje timestamptz := (date_trunc('day', now() at time zone 'America/Fortaleza')) at time zone 'America/Fortaleza';
begin
  if v_chave is null or v_tel is null or length(regexp_replace(v_tel, '\D', '', 'g')) < 10 then
    raise exception 'Telefone inválido' using errcode = '22023';
  end if;

  -- Número da própria MeMude: abre as anotações dele, se houver
  if exists (select 1 from public.conv_numeros x where x.telefone is not null and public.normalize_phone_key(x.telefone) = v_chave) then
    select c.id into v_id from public.conversas c where c.telefone_chave = v_chave and c.anotacoes
      order by c.ultima_mensagem_em desc nulls last limit 1;
    if v_id is not null then return v_id; end if;
    raise exception 'Este é um número da MeMude' using errcode = '22023';
  end if;

  select l.id into v_lead from public.leads l where l.telefone_chave = v_chave and l.deleted_at is null
    order by l.telefone_chave_conflito, l.created_at limit 1;
  if v_lead is not null then return public.conversa_iniciar(v_lead, p_numero); end if;

  -- Dois números: reaproveita a conversa que já existe (de preferência no número do tipo certo); senão a SDR começa pela
  -- qualificação e o closer pelo pós-visita (mesma regra de conversa_iniciar)
  select c.id into v_id from public.conversas c join public.conv_numeros nn on nn.id = c.numero_id
    where c.telefone_chave = v_chave and (p_numero is null or c.numero_id = p_numero)
    order by (p_numero is null and private.conv_numero_serve(nn.funcao, v_alvo)) desc, c.ultima_mensagem_em desc nulls last limit 1;
  if v_id is not null then return v_id; end if;

  if p_numero is not null then
    select * into n from public.conv_numeros where id = p_numero and ativo and status = 'aberto';
  else
    select * into n from public.conv_numeros where id = private.conv_numero_escolher(v_alvo);
  end if;
  if n.id is null then raise exception 'Nenhum número conectado. Conecte um em Conversas → Números.' using errcode = '22023'; end if;
  if (select count(*) from public.conversa_donos d join public.conversas c on c.id = d.conversa_id
      where c.numero_id = n.id and d.motivo = 'Iniciada pela equipe' and d.criado_em >= hoje) >= 40 then
    raise exception 'Limite de 40 conversas novas por dia neste número (protege contra bloqueio). Tente amanhã ou use outro número.' using errcode = '22023';
  end if;

  v_papel := case when private.has_role(u, 'closer'::public.app_role) then 'closer' else 'sdr' end;
  insert into public.conversas (numero_id, lead_id, telefone, telefone_chave, jid, nome_contato, dono_id, dono_papel, etapa, ultima_mensagem_em)
  values (n.id, null, v_tel, v_chave, v_tel || '@s.whatsapp.net', v_nome, u, v_papel, 'em_atendimento', now())
  on conflict (numero_id, telefone_chave) do nothing
  returning id into v_id;
  if v_id is null then
    select c.id into v_id from public.conversas c where c.numero_id = n.id and c.telefone_chave = v_chave;
    return v_id;
  end if;
  insert into public.conversa_donos (conversa_id, dono_id, dono_papel, motivo, ator_id)
  values (v_id, u, v_papel, 'Iniciada pela equipe', u);
  return v_id;
end $$;

revoke all on function public.conversa_iniciar_telefone(text, text, uuid) from public, anon;
grant execute on function public.conversa_iniciar_telefone(text, text, uuid) to authenticated;
