-- 07/12/2026: o chip 85 99754-1983, que estava na instância "[TESTE] SDR", foi conectado no "MeMude Pós-visita".
-- 1) As conversas desse chip passam para o número Pós-visita (o WhatsApp é o mesmo: o histórico continua e o cliente que
--    responder cai na mesma conversa). O "[TESTE] SDR" fica desativado (instância desconectada; nada é apagado).
-- 2) Ninguém fica sem número: se o número do tipo pedido não está conectado, usa o que estiver conectado.
-- 3) Cliente que já tem conversa recebe pela conversa que ele conhece (não abre conversa nova por outro número).
-- 4) A msg3 só avisa "o corretor vai falar pelo número X" quando ela sai por um número diferente do pós-visita.

-- ---------- 1) Conversas do chip passam para o Pós-visita ----------
do $do$
declare teste uuid; pos uuid; movidas int;
begin
  select id into teste from public.conv_numeros where instancia = 'conversas-teste-sdr-75cd';
  select id into pos from public.conv_numeros where instancia = 'conversas-memude-pos-visita-7ad9';
  if teste is null or pos is null then return; end if;
  if (select telefone from public.conv_numeros where id = teste) is distinct from (select telefone from public.conv_numeros where id = pos) then
    raise exception 'Os dois números não são o mesmo chip; nada foi movido';
  end if;
  update public.conversas c set numero_id = pos
  where c.numero_id = teste
    and not exists (select 1 from public.conversas d where d.numero_id = pos and d.telefone_chave = c.telefone_chave);
  get diagnostics movidas = row_count;
  if exists (select 1 from public.conversas where numero_id = teste) then
    raise exception 'Há conversas repetidas nos dois números; revisar antes de mover';
  end if;
  update public.conv_numeros set ativo = false where id = teste;
  raise notice '% conversas movidas para o Pós-visita', movidas;
end $do$;

-- ---------- 2) Número conectado: o do tipo pedido; se não houver, qualquer um conectado ----------
create or replace function private.conv_numero_escolher(p_alvo text)
returns uuid language sql stable security definer set search_path to '' as $$
  select n.id from public.conv_numeros n
  where n.ativo and n.status = 'aberto'
  order by private.conv_numero_serve(n.funcao, p_alvo) desc, (n.funcao = p_alvo) desc, (n.papel = 'principal') desc, n.criado_em
  limit 1;
$$;
revoke all on function private.conv_numero_escolher(text) from public, anon, authenticated;

-- Conversa do pós-visita: só em número do tipo pós-visita (nunca cai num número de qualificação)
create or replace function private.conv_garantir_pos(p_lead uuid, p_dono uuid, p_motivo text, p_ator uuid)
returns uuid language plpgsql security definer set search_path to '' as $$
declare
  l public.leads; n uuid; v_id uuid; q public.conversas;
begin
  select * into l from public.leads where id = p_lead and deleted_at is null;
  if l.id is null or l.telefone_chave is null or p_dono is null then return null; end if;

  select c.id into v_id from public.conversas c join public.conv_numeros x on x.id = c.numero_id
    where x.funcao = 'pos_visita' and x.ativo and x.telefone is not null and (c.lead_id = l.id or c.telefone_chave = l.telefone_chave)
    order by (x.status = 'aberto') desc, c.ultima_mensagem_em desc nulls last limit 1;
  if v_id is not null then
    perform private.conv_trocar_dono(v_id, p_dono, 'corretor', p_motivo, p_ator);
    update public.conversas set arquivada = false, lead_id = coalesce(lead_id, l.id),
      etapa = case when etapa in ('novo', 'em_atendimento') then 'visita_marcada' else etapa end
    where id = v_id;
    return v_id;
  end if;

  select x.id into n from public.conv_numeros x where x.ativo and x.funcao = 'pos_visita' and x.telefone is not null
    order by (x.status = 'aberto') desc, (x.papel = 'principal') desc, x.criado_em limit 1;
  if n is null then return null; end if;

  select * into q from public.conversas c where c.lead_id = l.id or c.telefone_chave = l.telefone_chave
    order by c.ultima_mensagem_em desc nulls last limit 1;

  insert into public.conversas (numero_id, lead_id, telefone, telefone_chave, jid, nome_contato, dono_id, dono_papel, etapa,
    resumo_ia, temperatura, foto_url, foto_em)
  values (n, l.id, public.normalize_phone_canonical(l.telefone), l.telefone_chave,
    public.normalize_phone_canonical(l.telefone) || '@s.whatsapp.net', coalesce(q.nome_contato, l.nome), p_dono, 'corretor',
    'visita_marcada', q.resumo_ia, q.temperatura, q.foto_url, q.foto_em)
  on conflict (numero_id, telefone_chave) do update set dono_id = excluded.dono_id, dono_papel = 'corretor', arquivada = false
  returning id into v_id;
  insert into public.conversa_donos (conversa_id, dono_id, dono_papel, motivo, ator_id)
  values (v_id, p_dono, 'corretor', left(p_motivo, 200), p_ator);
  return v_id;
end $$;
revoke all on function private.conv_garantir_pos(uuid, uuid, text, uuid) from public, anon, authenticated;

-- ---------- 3) Iniciar conversa: a equipe reaproveita a conversa que o cliente já tem ----------
do $do$
declare src text;
begin
  src := pg_get_functiondef('public.conversa_iniciar(uuid,uuid)'::regprocedure);
  if position('conversa_existente_qualquer_numero' in src) = 0 then
    src := replace(src,
      $a$      and (case when p_numero is not null then c.numero_id = p_numero else private.conv_numero_serve(nn.funcao, alvo) end)
    order by c.ultima_mensagem_em desc nulls last limit 1) x;$a$,
      $a$      and (case when p_numero is not null then c.numero_id = p_numero
                when not equipe then private.conv_numero_serve(nn.funcao, alvo) else true end) /* conversa_existente_qualquer_numero */
    order by (p_numero is null and private.conv_numero_serve(nn.funcao, alvo)) desc, c.ultima_mensagem_em desc nulls last limit 1) x;$a$);
    if position('conversa_existente_qualquer_numero' in src) = 0 then raise exception 'conversa_iniciar: trecho não encontrado'; end if;
    execute src;
  end if;
end $do$;

-- ---------- Mensagens automáticas: pela conversa que o cliente já tem ----------
do $do$
declare src text;
begin
  src := pg_get_functiondef('private.vma_conversa(uuid,uuid,text)'::regprocedure);
  if position('conversa_que_o_cliente_conhece' in src) = 0 then
    src := replace(src,
      $a$    where (c.lead_id = l.id or c.telefone_chave = l.telefone_chave) and x.ativo and x.status = 'aberto'
      and private.conv_numero_serve(x.funcao, 'qualificacao')
    order by (x.funcao = 'qualificacao') desc,$a$,
      $a$    where (c.lead_id = l.id or c.telefone_chave = l.telefone_chave) and x.ativo and x.status = 'aberto' /* conversa_que_o_cliente_conhece */
    order by private.conv_numero_serve(x.funcao, 'qualificacao') desc, (x.funcao = 'qualificacao') desc,$a$);
    if position('conversa_que_o_cliente_conhece' in src) = 0 then raise exception 'vma_conversa: trecho não encontrado'; end if;
    execute src;
  end if;
end $do$;

-- ---------- 4) msg3: aviso do número do corretor só quando sai por outro número ----------
do $do$
declare src text;
begin
  src := pg_get_functiondef('public.vma_reivindicar(integer)'::regprocedure);
  if position('aviso_so_em_outro_numero' in src) = 0 then
    -- tira o aviso de antes da escolha da conversa...
    src := replace(src,
      $a$      if r.template = 'msg3' and private.conv_tem_pos() then
        select private.conv_telefone_legivel(x.telefone) into pos_tel from public.conv_numeros x
          where x.ativo and x.funcao = 'pos_visita' order by (x.status = 'aberto') desc, (x.papel = 'principal') desc, x.criado_em limit 1;
        texto := texto || E'\n\n' || case when pos_tel is not null
          then 'Ele vai falar com você pelo nosso número de atendimento da visita: ' || pos_tel || '. Pode salvar o contato!'
          else 'Ele vai falar com você pelo nosso número de atendimento da visita.' end;
      end if;
$a$, '');
    -- ...e põe depois, quando já se sabe por qual número a mensagem sai
    src := replace(src,
      $a$      if n.status <> 'aberto' then raise exception 'Número desconectado'; end if;$a$,
      $a$      if n.status <> 'aberto' then raise exception 'Número desconectado'; end if;
      if r.template = 'msg3' and private.conv_tem_pos() and n.funcao <> 'pos_visita' then /* aviso_so_em_outro_numero */
        select private.conv_telefone_legivel(x.telefone) into pos_tel from public.conv_numeros x
          where x.ativo and x.funcao = 'pos_visita' order by (x.status = 'aberto') desc, (x.papel = 'principal') desc, x.criado_em limit 1;
        texto := texto || E'\n\n' || case when pos_tel is not null
          then 'Ele vai falar com você pelo nosso número de atendimento da visita: ' || pos_tel || '. Pode salvar o contato!'
          else 'Ele vai falar com você pelo nosso número de atendimento da visita.' end;
      end if;$a$);
    if position('aviso_so_em_outro_numero' in src) = 0 or position('if r.template = ''msg3'' and private.conv_tem_pos() then' in src) > 0 then
      raise exception 'vma_reivindicar: trecho não encontrado';
    end if;
    execute src;
  end if;
end $do$;
