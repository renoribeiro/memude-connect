-- MSG 3C: quando o corretor aceita a visita, logo depois da passagem (MSG 3B), o cliente recebe a FOTO do perfil do
-- corretor com uma apresentação na voz dele ("Eu sou ..."). Sai em nome do corretor, pelo mesmo número/conversa da MSG 3B.
-- Sem foto no perfil, sai só o texto. Visita de chamado manual (corretor fala pelo WhatsApp dele) não recebe.

-- 1) Modelo (editável em Mensagens)
insert into public.message_templates (name, category, type, content, variables, is_active, is_system, metadata)
select 'Visita · MSG 3C — cliente (foto do corretor)', 'visit_confirmation', 'whatsapp',
  E'Olá! Eu sou [NOME CURTO DO CORRETOR], especialista MeMude no [EMPREENDIMENTO]. 😊\n\nVou conduzir a sua visita e te acompanhar em cada passo até a chave na mão. Qualquer dúvida, é só me chamar por aqui!',
  '["[NOME CURTO DO CORRETOR]", "[EMPREENDIMENTO]"]'::jsonb, true, true,
  '{"quem": "corretor", "chave": "msg3c", "fase1": true, "ordem": 2, "destino": "cliente", "momento": "aceite"}'::jsonb
where not exists (select 1 from public.message_templates where metadata->>'chave' = 'msg3c');

-- 2) Ligada nos Ajustes
update public.fase1_config set mensagens_auto_modelos = array_append(mensagens_auto_modelos, 'msg3c')
where id and not ('msg3c' = any (coalesce(mensagens_auto_modelos, '{}'::text[])));

-- 3) Funções (troca de trechos conferida: se algum trecho não existir, a migração inteira falha)
do $do$
declare d text; antes text; depois text; trocas text[][]; i int; f text;
begin
  -- vma_render: [NOME CURTO DO CORRETOR] = primeiro + último nome
  f := 'private.vma_render';
  d := pg_get_functiondef(f::regproc);
  antes := $a$  t := replace(t, '[NOME DO CORRETOR]', coalesce(corretor, '—'));$a$;
  depois := $a$  t := replace(t, '[NOME CURTO DO CORRETOR]', coalesce(nullif(concat_ws(' ', split_part(corretor, ' ', 1),
    nullif(regexp_replace(corretor, '^.*\s', ''), split_part(corretor, ' ', 1))), ''), '—'));
  t := replace(t, '[NOME DO CORRETOR]', coalesce(corretor, '—'));$a$;
  if position(antes in d) = 0 then raise exception 'vma_render: trecho não encontrado'; end if;
  execute replace(d, antes, depois);

  -- vma_programar: agenda a MSG 3C 20 s depois da MSG 3B (e cancela a de outro corretor)
  f := 'private.vma_programar';
  d := pg_get_functiondef(f::regproc);
  trocas := array[
    array[$a$template in ('msg3', 'msg3b', 'remarcada_cliente')
        and chave not in ('msg3:' || v.corretor_id, 'msg3b:' || v.corretor_id, 'remarcada:' || v.corretor_id);$a$,
          $a$template in ('msg3', 'msg3b', 'msg3c', 'remarcada_cliente')
        and chave not in ('msg3:' || v.corretor_id, 'msg3b:' || v.corretor_id, 'msg3c:' || v.corretor_id, 'remarcada:' || v.corretor_id);$a$],
    array[$a$        perform private.vma_agendar(v.id, 'msg3b:' || v.corretor_id, 'msg3b', private.vma_comercial(base) + interval '20 seconds', false);
      end if;$a$,
          $a$        perform private.vma_agendar(v.id, 'msg3b:' || v.corretor_id, 'msg3b', private.vma_comercial(base) + interval '20 seconds', false);
        perform private.vma_agendar(v.id, 'msg3c:' || v.corretor_id, 'msg3c', private.vma_comercial(base) + interval '40 seconds', false);
      end if;$a$],
    array[$a$      perform private.vma_agendar(v.id, 'msg3b:' || v.corretor_id, 'msg3b', private.vma_comercial(base) + interval '20 seconds', false);
    end if;$a$,
          $a$      perform private.vma_agendar(v.id, 'msg3b:' || v.corretor_id, 'msg3b', private.vma_comercial(base) + interval '20 seconds', false);
      perform private.vma_agendar(v.id, 'msg3c:' || v.corretor_id, 'msg3c', private.vma_comercial(base) + interval '40 seconds', false);
    end if;$a$]];
  for i in 1 .. array_length(trocas, 1) loop
    if position(trocas[i][1] in d) = 0 then raise exception 'vma_programar: trecho % não encontrado', i; end if;
    d := replace(d, trocas[i][1], trocas[i][2]);
  end loop;
  execute d;

  -- vma_reivindicar: MSG 3C sai em nome do corretor, como imagem quando há foto no perfil
  f := 'public.vma_reivindicar';
  d := pg_get_functiondef(f::regproc);
  trocas := array[
    array[$a$  pos_tel text;
begin$a$, $a$  pos_tel text; foto text; corretor_uid uuid;
begin$a$],
    array[$a$        when r.template in ('msg3', 'msg3b') then v.status in ('agendada', 'confirmada') and r.chave like '%:' || v.corretor_id
          and not (r.template = 'msg3b' and private.visita_manual(v.id)) /* msg3b_manual */$a$,
          $a$        when r.template in ('msg3', 'msg3b', 'msg3c') then v.status in ('agendada', 'confirmada') and r.chave like '%:' || v.corretor_id
          and not (r.template in ('msg3b', 'msg3c') and private.visita_manual(v.id)) /* msg3b_manual */$a$],
    array[$a$      autor := coalesce(autor, cfg.responsaveis[1]);$a$,
          $a$      autor := coalesce(autor, cfg.responsaveis[1]);
      foto := null; corretor_uid := null;
      if tpl.quem = 'corretor' then /* msg3c_corretor */
        select p.user_id, case when p.avatar_url ~ '/storage/v1/object/public/avatares/'
                 then nullif(split_part(regexp_replace(p.avatar_url, '^.*/storage/v1/object/public/avatares/', ''), '?', 1), '') end
          into corretor_uid, foto
          from public.corretores co join public.profiles p on p.id = co.profile_id where co.id = v.corretor_id;
        autor := coalesce(corretor_uid, autor);
      end if;$a$],
    array[$a$'autor_nome', private.conv_nome_usuario(autor), 'tipo', 'texto', 'texto', texto));$a$,
          $a$'autor_nome', private.conv_nome_usuario(autor), 'tipo', case when foto is not null then 'imagem' else 'texto' end, 'texto', texto));$a$],
    array[$a$saida := saida || jsonb_build_object('id', r.id, 'mensagem_id', msg, 'instancia', n.instancia, 'telefone', c.telefone,$a$,
          $a$saida := saida || jsonb_build_object('id', r.id, 'mensagem_id', msg, 'conversa_id', conv, 'foto', foto, 'instancia', n.instancia, 'telefone', c.telefone,$a$]];
  for i in 1 .. array_length(trocas, 1) loop
    if position(trocas[i][1] in d) = 0 then raise exception 'vma_reivindicar: trecho % não encontrado', i; end if;
    d := replace(d, trocas[i][1], trocas[i][2]);
  end loop;
  execute d;

  -- visita_guia_app: o guia da visita mostra o status da MSG 3C
  f := 'public.visita_guia_app';
  d := pg_get_functiondef(f::regproc);
  trocas := array[
    array[$a$'msg3', 'msg3b', 'd3_cliente'$a$, $a$'msg3', 'msg3b', 'msg3c', 'd3_cliente'$a$],
    array[$a$(t.chave not in ('msg3', 'msg3b', 'remarcada_cliente')$a$, $a$(t.chave not in ('msg3', 'msg3b', 'msg3c', 'remarcada_cliente')$a$]];
  for i in 1 .. array_length(trocas, 1) loop
    if position(trocas[i][1] in d) = 0 then raise exception 'visita_guia_app: trecho % não encontrado', i; end if;
    d := replace(d, trocas[i][1], trocas[i][2]);
  end loop;
  execute d;
end $do$;
