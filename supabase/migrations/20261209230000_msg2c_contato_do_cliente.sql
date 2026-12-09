-- MSG 2C (09/12/2026): no chamado manual, depois que o corretor diz SIM, ele recebe sozinho o contato
-- do cliente (WhatsApp + link para conversar) e o perfil, com os dados da visita.
-- Novas variáveis: [TELEFONE DO CLIENTE] e [WHATSAPP DO CLIENTE] (link wa.me).

-- 1) Modelo
insert into public.message_templates (name, category, type, content, variables, is_active, is_system, metadata)
select 'Visita · MSG 2C — corretor (contato do cliente)', 'visit_confirmation', 'whatsapp',
$t$📇 *CONTATO DO CLIENTE* 📇

👤 Cliente: [NOME DO CLIENTE]
📱 WhatsApp: [TELEFONE DO CLIENTE]
💬 Conversar: [WHATSAPP DO CLIENTE]
🏠 Perfil: [PERFIL DO CLIENTE]

*Empreendimento:* [EMPREENDIMENTO]
📅 *Data:* [DATA]
⏰ *Horário:* [HORÁRIO]
📍 *Local:* [LOCAL]

━━━━━━━━━━━━━━━━━━━━━━━━

Chame o cliente no WhatsApp para se apresentar e confirmar a visita. Ele já sabe que você vai entrar em contato.$t$,
'[]'::jsonb, true, true,
'{"quem": "agendador", "chave": "msg2c", "fase1": true, "ordem": 2, "destino": "corretor", "momento": "aceite"}'::jsonb
where not exists (select 1 from public.message_templates where metadata->>'chave' = 'msg2c');

-- 2) Variáveis do telefone do cliente no texto
do $do$
declare src text;
begin
  src := pg_get_functiondef('private.vma_render(text,uuid)'::regprocedure);
  if position('[TELEFONE DO CLIENTE]' in src) = 0 then
    src := replace(src,
      $a$  t := replace(t, '[PERFIL DO CLIENTE]', coalesce(v.customer_profile, '—'));$a$,
      $a$  t := replace(t, '[PERFIL DO CLIENTE]', coalesce(v.customer_profile, '—'));
  t := replace(t, '[TELEFONE DO CLIENTE]', coalesce(nullif(trim(l.telefone_exibicao), ''), private.conv_telefone_legivel(l.telefone), '—'));
  t := replace(t, '[WHATSAPP DO CLIENTE]', coalesce('https://wa.me/' || nullif(regexp_replace(public.normalize_phone_canonical(l.telefone), '\D', '', 'g'), ''), '—'));$a$);
    if position('[TELEFONE DO CLIENTE]' in src) = 0 then raise exception 'vma_render: trecho não encontrado'; end if;
    execute src;
  end if;
end $do$;

-- 3) Envio: a MSG 2C vai para a conversa do corretor (como a 2A e a 2B) e só se ele ainda for o corretor da visita
do $do$
declare src text;
begin
  src := pg_get_functiondef('public.vma_reivindicar(integer)'::regprocedure);
  if position('msg2c' in src) = 0 then
    src := replace(src, $a$when r.template = 'msg2b' then$a$, $a$when r.template in ('msg2b', 'msg2c') then$a$);
    src := replace(src, $a$conv := case when r.template in ('msg2a', 'msg2b')$a$, $a$conv := case when r.template in ('msg2a', 'msg2b', 'msg2c')$a$);
    if (length(src) - length(replace(src, 'msg2c', ''))) / 5 <> 2 then raise exception 'vma_reivindicar: trecho não encontrado'; end if;
    execute src;
  end if;
end $do$;

-- 4) Programa a 2C junto com a 2B quando o corretor aceita no chamado manual
create or replace function private.chamado_manual_mensagens()
returns trigger language plpgsql security definer set search_path to '' as $function$
begin
  if NEW.canal is distinct from 'whatsapp' then return NEW; end if;
  if TG_OP = 'INSERT' and NEW.resposta is null then
    perform private.vma_agendar(NEW.visita_id, 'msg2a:' || NEW.corretor_id, 'msg2a', now(), true);
  elsif TG_OP = 'UPDATE' and NEW.resposta = 'aceitou' and OLD.resposta is distinct from 'aceitou' then
    perform private.vma_agendar(NEW.visita_id, 'msg2b:' || NEW.corretor_id, 'msg2b', now() + interval '20 seconds', false);
    perform private.vma_agendar(NEW.visita_id, 'msg2c:' || NEW.corretor_id, 'msg2c', now() + interval '40 seconds', false);
  end if;
  return NEW;
exception when others then
  raise warning 'chamado manual: mensagem ao corretor não programada: %', sqlerrm;
  return NEW;
end $function$;

-- 5) Liga a 2C nos envios automáticos
update public.fase1_config set mensagens_auto_modelos = (
  select array_agg(distinct m order by m) from unnest(coalesce(mensagens_auto_modelos, '{}'::text[]) || array['msg2c']) m)
where id;

-- 6) Pop-up do chamado manual mostra a 2C (e a 2B)
do $do$
declare src text;
begin
  src := pg_get_functiondef('public.visita_guia_manual(uuid)'::regprocedure);
  if position('msg2c' in src) = 0 then
    src := replace(src, $a$in ('msg1', 'msg2a', 'msg2b', 'msg3', 'msg4', 'd1_corretor')$a$, $a$in ('msg1', 'msg2a', 'msg2b', 'msg2c', 'msg3', 'msg4', 'd1_corretor')$a$);
    if position('msg2c' in src) = 0 then raise exception 'visita_guia_manual: trecho não encontrado'; end if;
    execute src;
  end if;
end $do$;
