-- MeMude Conversas — revisão de confiabilidade (16/12). Cada troca de trecho confere antes que o trecho existe.
--
-- ENVIO (nada de mensagem repetida para o cliente)
--  1. Erro tardio não vale: se o WhatsApp já confirmou (o eco ligou o wa_id), a mensagem fica enviada.
--  2. Sem resposta do WhatsApp (tempo esgotado): pode ter saído. Fica pendente esperando a confirmação; as filas não
--     reenviam na hora (a recuperação decide em 10 min olhando o wa_id) e a varredura marca erro em 5 min sem eco.
--  3. O eco do WhatsApp também confirma mensagem que já tinha sido marcada com erro.
--  4. Mensagens automáticas da visita: recuperação igual à das programadas (enviada se tem wa_id; senão apaga a
--     bolha pendente e volta para a fila com limite de tentativas).
--  5. Corrige as mensagens entregues que estavam com erro no chat.
-- DADOS
--  6. Dois webhooks do mesmo contato novo ao mesmo tempo: serializados (não criam lead duplicado nem falham).
--  7. Conversa nova não herda lead excluído; nem corretor como dono no número de qualificação (com número de pós-visita).
--  8. Lead excluído solta as conversas; lead criado ou restaurado liga as conversas sem lead do mesmo telefone.
--  9. No-show/cancelamento só tira a conversa do corretor daquela visita, e só se o lead não tiver outra visita ativa;
--     a mensagem de no-show ao cliente não devolve a conversa ao corretor.
-- 10. Sugestões da IA abertas há mais de 7 dias expiram; contato que não é cliente fecha as sugestões dele.
-- 11. Mensagem de contato com LID ainda sem telefone fica guardada para ser processada quando o telefone aparecer.

-- 1 e 2: resultado do envio de uma mensagem
do $$
declare
  src text := pg_get_functiondef('public.conv_mensagem_resultado(uuid,text,text)'::regprocedure);
  antes text := E'begin\n  update public.mensagens set\n';
  depois text := E'begin\n'
    || E'  -- O WhatsApp já confirmou (o eco ligou o wa_id): erro tardio não vale\n'
    || E'  if p_erro is not null and exists (select 1 from public.mensagens x where x.id = p_id and x.wa_id is not null) then\n'
    || E'    p_erro := null;\n'
    || E'  end if;\n'
    || E'  -- Sem resposta do WhatsApp: pode ter saído. Fica pendente esperando a confirmação (a varredura marca erro em 5 min)\n'
    || E'  if p_erro ~* ''(não respondeu|tempo esgotado)'' then\n'
    || E'    update public.mensagens set erro = null where id = p_id and status = ''pendente'';\n'
    || E'    return;\n'
    || E'  end if;\n'
    || E'  update public.mensagens set\n';
begin
  if position(antes in src) = 0 then raise exception 'conv_mensagem_resultado: trecho não encontrado'; end if;
  execute replace(src, antes, depois);
end $$;

-- 3 e 6 e 7: registro de mensagem (webhook)
do $$
declare
  src text := pg_get_functiondef('public.conv_registrar_mensagem(jsonb)'::regprocedure);
  trocas text[][] := array[
    -- 6: serializa por telefone (contato novo com duas mensagens ao mesmo tempo)
    array[E'  select * into c from public.conversas where numero_id = n.id and telefone_chave = v_chave for update;\n  if not found then',
          E'  perform pg_advisory_xact_lock(hashtext(''conv:'' || v_chave));\n  select * into c from public.conversas where numero_id = n.id and telefone_chave = v_chave for update;\n  if not found then'],
    -- 7: não herda lead excluído
    array[E'    v_lead := ant.lead_id;\n',
          E'    v_lead := (select l.id from public.leads l where l.id = ant.lead_id and l.deleted_at is null);\n'],
    -- 7: corretor não vira dono no número de qualificação quando existe o número de pós-visita
    array[E'      ant.dono_id, coalesce(ant.dono_papel, ''sdr''), coalesce(ant.etapa, ''novo''))',
          E'      case when ant.dono_papel = ''corretor'' and n.funcao <> ''pos_visita'' and private.conv_tem_pos() then null else ant.dono_id end,\n'
          || E'      case when ant.dono_papel = ''corretor'' and n.funcao <> ''pos_visita'' and private.conv_tem_pos() then ''sdr''\n'
          || E'           else coalesce(ant.dono_papel, ''sdr'') end, coalesce(ant.etapa, ''novo''))'],
    -- 3: o eco confirma também a mensagem marcada com erro
    array[E'update public.mensagens m set wa_id = v_wa, status = case when m.status = ''pendente'' then ''enviada'' else m.status end',
          E'update public.mensagens m set wa_id = v_wa, status = case when m.status in (''pendente'', ''erro'') then ''enviada'' else m.status end, erro = null'],
    array[E'and m2.wa_id is null and m2.status in (''pendente'', ''enviada'') and m2.criado_em > now() - interval ''3 minutes''',
          E'and m2.wa_id is null and m2.status in (''pendente'', ''enviada'', ''erro'') and m2.criado_em > now() - interval ''10 minutes''']
  ];
  i int;
begin
  for i in 1..array_length(trocas, 1) loop
    if position(trocas[i][1] in src) = 0 then raise exception 'conv_registrar_mensagem: trecho % não encontrado', i; end if;
    src := replace(src, trocas[i][1], trocas[i][2]);
  end loop;
  execute src;
end $$;

-- 1, 2 e 4: resultado das mensagens automáticas da visita
do $$
declare
  src text := pg_get_functiondef('public.vma_resultado(uuid,text,text)'::regprocedure);
  corpo text := (select prosrc from pg_proc where oid = 'public.vma_resultado(uuid,text,text)'::regprocedure);
  novo text := $body$
declare r public.visita_mensagens_auto; v_wa text;
begin
  select * into r from public.visita_mensagens_auto where id = p_id for update;
  if not found then return; end if;
  -- O WhatsApp já confirmou (o eco ligou o wa_id): erro tardio não vale
  if p_erro is not null and r.mensagem_id is not null then
    select m.wa_id into v_wa from public.mensagens m where m.id = r.mensagem_id and m.wa_id is not null;
    if v_wa is not null then p_erro := null; p_wa_id := coalesce(p_wa_id, v_wa); end if;
  end if;
  if p_erro is null then
    if r.mensagem_id is not null then perform public.conv_mensagem_resultado(r.mensagem_id, p_wa_id, null); end if;
    update public.visita_mensagens_auto set status = 'enviada', enviada_em = now(), erro = null where id = p_id;
    return;
  end if;
  if r.status <> 'enviando' then return; end if;
  -- Sem resposta do WhatsApp: pode ter saído. Espera a confirmação; a recuperação (vma_reivindicar) decide em 10 min
  if p_erro ~* '(não respondeu|tempo esgotado)' then
    update public.visita_mensagens_auto set erro = left(p_erro, 300), reivindicada_em = now() where id = p_id;
    return;
  end if;
  if r.tentativas >= 3 then
    -- Última tentativa: a bolha fica com erro no chat (dá para "Tentar de novo")
    if r.mensagem_id is not null then perform public.conv_mensagem_resultado(r.mensagem_id, null, p_erro); end if;
    update public.visita_mensagens_auto set status = 'erro', erro = left(p_erro, 300) where id = p_id;
  else
    -- Vai tentar de novo sozinha: tira a bolha pendente para não ficar duplicada no chat
    if r.mensagem_id is not null then
      delete from public.mensagens where id = r.mensagem_id and wa_id is null and status in ('pendente', 'erro');
    end if;
    update public.visita_mensagens_auto set status = 'agendada', mensagem_id = null,
      enviar_em = now() + interval '10 minutes', erro = left(p_erro, 300) where id = p_id;
  end if;
end $body$;
begin
  if corpo is null or position(corpo in src) = 0 then raise exception 'vma_resultado: corpo não encontrado'; end if;
  execute replace(src, corpo, novo);
end $$;

-- 4: recuperação das automáticas presas em "enviando"
do $$
declare
  src text := pg_get_functiondef('public.vma_reivindicar(integer)'::regprocedure);
  antes text := E'  update public.visita_mensagens_auto set status = ''agendada'' where status = ''enviando'' and reivindicada_em < now() - interval ''10 minutes'';\n';
  depois text := E'  -- Recuperação: saiu (tem wa_id) = enviada; não saiu = apaga a bolha pendente e volta para a fila (até 3 tentativas)\n'
    || E'  update public.visita_mensagens_auto a set status = ''enviada'', enviada_em = coalesce(a.enviada_em, now()), erro = null\n'
    || E'    from public.mensagens m\n'
    || E'   where a.status = ''enviando'' and a.reivindicada_em < now() - interval ''10 minutes'' and m.id = a.mensagem_id and m.wa_id is not null;\n'
    || E'  delete from public.mensagens m using public.visita_mensagens_auto a\n'
    || E'   where a.status = ''enviando'' and a.reivindicada_em < now() - interval ''10 minutes'' and m.id = a.mensagem_id\n'
    || E'     and m.wa_id is null and m.status in (''pendente'', ''erro'');\n'
    || E'  update public.visita_mensagens_auto set status = case when tentativas >= 3 then ''erro'' else ''agendada'' end, mensagem_id = null,\n'
    || E'    erro = coalesce(erro, ''O envio foi interrompido'')\n'
    || E'   where status = ''enviando'' and reivindicada_em < now() - interval ''10 minutes'';\n';
begin
  if position(antes in src) = 0 then raise exception 'vma_reivindicar: trecho não encontrado'; end if;
  execute replace(src, antes, depois);
end $$;

-- 1 e 2: resultado das mensagens programadas
do $$
declare
  src text := pg_get_functiondef('public.mp_resultado(uuid,text,text)'::regprocedure);
  a1 text := E'  if r.id is null then return; end if;\n';
  b1 text := E'  if r.id is null then return; end if;\n'
    || E'  -- O WhatsApp já confirmou (o eco ligou o wa_id): erro tardio não vale\n'
    || E'  if p_erro is not null and r.mensagem_id is not null\n'
    || E'     and exists (select 1 from public.mensagens m where m.id = r.mensagem_id and m.wa_id is not null) then\n'
    || E'    p_erro := null;\n'
    || E'  end if;\n';
  a2 text := E'  if r.status <> ''enviando'' then return; end if;\n';
  b2 text := E'  if r.status <> ''enviando'' then return; end if;\n'
    || E'  -- Sem resposta do WhatsApp: pode ter saído. Espera a confirmação; a recuperação (mp_reivindicar) decide em 10 min\n'
    || E'  if p_erro ~* ''(não respondeu|tempo esgotado)'' then\n'
    || E'    update public.mensagens_programadas set erro = left(p_erro, 300), reivindicada_em = now(), atualizado_em = now() where id = p_id;\n'
    || E'    return;\n'
    || E'  end if;\n';
begin
  if position(a1 in src) = 0 or position(a2 in src) = 0 then raise exception 'mp_resultado: trecho não encontrado'; end if;
  execute replace(replace(src, a1, b1), a2, b2);
end $$;

-- 2: varredura — mensagem do chat pendente há 5 min sem confirmação do WhatsApp vira erro (com "Tentar de novo")
create or replace function private.conv_varrer_envios()
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare n integer;
begin
  update public.mensagens m set status = 'erro',
    erro = 'O WhatsApp não confirmou o envio. Confira no celular do número antes de tentar de novo.'
  where m.direcao = 'saida' and m.status = 'pendente' and m.wa_id is null and m.criado_em < now() - interval '5 minutes'
    and not exists (select 1 from public.visita_mensagens_auto a where a.mensagem_id = m.id and a.status = 'enviando')
    and not exists (select 1 from public.mensagens_programadas p where p.mensagem_id = m.id and p.status = 'enviando');
  get diagnostics n = row_count;
  -- Mensagens de contato com LID que nunca ganharam telefone: guardadas por 7 dias
  delete from public.conv_lid_pendentes where criado_em < now() - interval '7 days';
  return n;
end $$;
revoke all on function private.conv_varrer_envios() from public, anon, authenticated;

-- 11: mensagens de LID ainda sem telefone (o webhook processa quando o telefone aparecer)
create table if not exists public.conv_lid_pendentes (
  id bigserial primary key,
  instancia text not null,
  lid text not null,
  payload jsonb not null,
  criado_em timestamptz not null default now()
);
create index if not exists conv_lid_pendentes_lid on public.conv_lid_pendentes (lid);
alter table public.conv_lid_pendentes enable row level security;
revoke all on public.conv_lid_pendentes from anon, authenticated;

select cron.schedule('conversas-envios', '*/5 * * * *', 'select private.conv_varrer_envios()');

-- 5: mensagens que o WhatsApp entregou (têm wa_id) mas estavam com erro no chat
update public.mensagens set status = 'enviada', erro = null where direcao = 'saida' and status = 'erro' and wa_id is not null;

-- 8: lead excluído solta as conversas; lead criado ou restaurado liga as conversas sem lead do mesmo telefone
create or replace function private.leads_ligar_conversas()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  if TG_OP = 'UPDATE' and OLD.deleted_at is null and NEW.deleted_at is not null then
    update public.conversas set lead_id = null where lead_id = NEW.id;
  elsif NEW.deleted_at is null and NEW.telefone_chave is not null and not coalesce(NEW.telefone_chave_conflito, false)
        and (TG_OP = 'INSERT' or OLD.deleted_at is not null) then
    update public.conversas set lead_id = NEW.id where telefone_chave = NEW.telefone_chave and lead_id is null and not anotacoes;
  end if;
  return NEW;
exception when others then
  raise warning 'conversas do lead % não ligadas: %', NEW.id, sqlerrm;
  return NEW;
end $$;
drop trigger if exists leads_ligar_conversas on public.leads;
create trigger leads_ligar_conversas after insert or update of deleted_at on public.leads
  for each row execute function private.leads_ligar_conversas();

-- Conversas ligadas hoje a lead excluído: soltam (e ligam no lead ativo do mesmo telefone, se houver)
update public.conversas c set lead_id = (
  select l2.id from public.leads l2 where l2.telefone_chave = c.telefone_chave and l2.deleted_at is null
  order by l2.telefone_chave_conflito, l2.created_at limit 1)
from public.leads l where l.id = c.lead_id and l.deleted_at is not null;
-- Conversas sem lead com lead ativo (principal) do mesmo telefone
update public.conversas c set lead_id = l.id
from public.leads l
where c.lead_id is null and not c.anotacoes and l.telefone_chave = c.telefone_chave and l.deleted_at is null
  and not l.telefone_chave_conflito;

-- 9: no-show/cancelamento só tira a conversa do corretor daquela visita (e se não houver outra visita ativa)
do $$
declare
  src text := pg_get_functiondef('private.conv_dono_por_visita()'::regprocedure);
  a1 text := 'for c in select id, dono_papel from public.conversas where lead_id = NEW.lead_id loop';
  b1 text := 'for c in select id, dono_papel, dono_id from public.conversas where lead_id = NEW.lead_id loop';
  a2 text := E'    elsif NEW.status in (''no_show'', ''cancelada'') and c.dono_papel = ''corretor'' then\n';
  b2 text := E'    elsif NEW.status in (''no_show'', ''cancelada'') and c.dono_papel = ''corretor''\n'
    || E'      and (NEW.corretor_id is null or c.dono_id is not distinct from (select p.user_id from public.corretores co\n'
    || E'           join public.profiles p on p.id = co.profile_id where co.id = NEW.corretor_id))\n'
    || E'      and not exists (select 1 from public.visitas v2 where v2.lead_id = NEW.lead_id and v2.id <> NEW.id and v2.deleted_at is null\n'
    || E'                      and v2.status in (''aguardando_corretor'', ''agendada'', ''confirmada'')) then\n';
begin
  if position(a1 in src) = 0 or position(a2 in src) = 0 then raise exception 'conv_dono_por_visita: trecho não encontrado'; end if;
  execute replace(replace(src, a1, b1), a2, b2);
end $$;

do $$
declare
  src text := pg_get_functiondef('private.vma_conversa(uuid,uuid,text)'::regprocedure);
  a1 text := E'where co.id = v.corretor_id and v.status in (''agendada'', ''confirmada'', ''realizada'', ''no_show'');';
  b1 text := E'where co.id = v.corretor_id and v.status in (''agendada'', ''confirmada'', ''realizada'');';
begin
  if position(a1 in src) = 0 then raise exception 'vma_conversa: trecho não encontrado'; end if;
  execute replace(src, a1, b1);
end $$;

-- 10: sugestões da IA
do $$
declare
  src text := pg_get_functiondef('private.contato_tirar_leads(text,text,uuid,boolean)'::regprocedure);
  a1 text := E'    update public.conversas set lead_id = null where lead_id = any (v_ids);\n';
  b1 text := E'    update public.ia_sugestoes set status = ''substituida'' where lead_id = any (v_ids) and status = ''aberta'';\n'
    || E'    update public.conversas set lead_id = null where lead_id = any (v_ids);\n';
begin
  if position(a1 in src) = 0 then raise exception 'contato_tirar_leads: trecho não encontrado'; end if;
  execute replace(src, a1, b1);
end $$;
update public.ia_sugestoes set status = 'substituida' where status = 'aberta' and criada_em < now() - interval '7 days';
select cron.alter_job((select jobid from cron.job where jobname = 'ia-limpeza-sugestoes'), command := $cmd$
    update public.ia_sugestoes set status = 'substituida' where status = 'aberta' and criada_em < now() - interval '7 days';
    delete from public.ia_sugestoes where status in ('substituida', 'descartada') and criada_em < now() - interval '90 days';
  $cmd$);
