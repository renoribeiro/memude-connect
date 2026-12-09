-- Endereço do encontro nas mensagens da visita (09/12/2026, caso Lara: decorado em outro endereço).
-- O campo "Local" pode trazer o tipo (Decorado, Stand de vendas…) ou o próprio endereço do encontro.
--   * Local com número  → é o endereço do encontro (vale mais que o endereço do empreendimento);
--   * Local sem número  → é o tipo do lugar; o endereço é o do campo Endereço.
-- A linha "Local:" das mensagens vira duas: "Local: <tipo> · <empreendimento>" e "Endereço: <endereço do encontro>".

create or replace function private.vma_render(p_conteudo text, p_visita uuid)
returns text language plpgsql stable security definer set search_path to '' as $function$
declare link_sala text; v public.visitas; l public.leads; e public.empreendimentos; corretor text; endereco text; local text; t text; linha text;
  saida text[] := '{}'; manual boolean; tipo text; encontro text;
begin
  select * into v from public.visitas where id = p_visita;
  select * into l from public.leads where id = v.lead_id;
  select * into e from public.empreendimentos where id = v.empreendimento_id;
  manual := private.visita_manual(v.id);
  select nullif(trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), '') into corretor
    from public.corretores c join public.profiles p on p.id = c.profile_id where c.id = v.corretor_id;
  endereco := nullif(concat_ws(' – ', nullif(trim(v.meeting_address), ''),
    case when v.meeting_neighborhood is not null and position(lower(v.meeting_neighborhood) in lower(coalesce(v.meeting_address, ''))) = 0
      then nullif(trim(v.meeting_neighborhood), '') end), '');
  -- Local com número é o endereço do encontro; sem número é o tipo do lugar
  if nullif(trim(v.local_nome), '') ~ '\d' then
    tipo := null; encontro := trim(v.local_nome);
  else
    tipo := nullif(trim(v.local_nome), ''); encontro := endereco;
  end if;
  local := nullif(concat_ws(' – ', tipo, encontro), '');
  t := p_conteudo;
  if v.online then
    if not manual then
      select 'https://core.memudecore.com.br/sala/' || s.token_cliente into link_sala from public.visita_sala s where s.visita_id = v.id;
    end if;
    t := replace(t, 'estará no local combinado com antecedência para te receber',
                    case when manual then 'vai te atender na videochamada' else 'vai te receber na sala online' end);
    t := replace(t, 'estará no local com antecedência para te receber',
                    case when manual then 'vai te atender na videochamada' else 'vai te receber na sala online' end);
    t := replace(t, 'que atuam diretamente no local e possuem', 'que possuem');
    t := replace(t, 'Será um prazer te receber!', 'Será um prazer te atender!');
  end if;
  t := replace(t, '[LINK DA AVALIAÇÃO]', coalesce((select 'https://core.memudecore.com.br/avaliar/' || a.token
    from public.visita_avaliacoes a where a.visita_id = v.id), '—'));
  t := replace(t, '[DATA]', to_char(v.data_visita, 'DD/MM/YYYY'));
  t := replace(t, '[HORÁRIO]', to_char(v.horario_visita, 'HH24:MI'));
  t := replace(t, '[LOCAL]', coalesce(local, '—'));
  t := replace(t, '[ENDEREÇO]', coalesce(encontro, '—'));
  t := replace(t, '[EMPREENDIMENTO]', coalesce(e.nome, 'empreendimento'));
  t := replace(t, '[LINK DO EMPREENDIMENTO]', coalesce('https://memude.com.br/?p=' || e.wp_post_id, '—'));
  t := replace(t, '[NOME DO CLIENTE]', coalesce(l.nome, '—'));
  t := replace(t, '[PERFIL DO CLIENTE]', coalesce(v.customer_profile, '—'));
  t := replace(t, '[NOME DO CORRETOR]', coalesce(corretor, '—'));
  t := replace(t, '[ORIGEM DO LEAD]', coalesce(l.fonte, '—'));
  t := replace(t, ' (—)', '');
  foreach linha in array string_to_array(t, E'\n') loop
    if v.online and linha ~ '^Local:' then
      if manual then
        saida := saida || 'Local: online, por videochamada. O corretor vai te enviar o link da reunião.'::text;
      else
        saida := saida || 'Local: online, por videochamada (não precisa instalar nada)'::text;
        if link_sala is not null then saida := saida || ('Link da sala: ' || link_sala); end if;
      end if;
      continue;
    end if;
    -- Presencial: o lugar e o endereço do encontro em linhas separadas (sem "Stand" fixo)
    if not v.online and linha ~ '^Local:' then
      saida := saida || ('Local: ' || concat_ws(' · ', tipo, e.nome));
      if encontro is not null then saida := saida || ('Endereço: ' || encontro); end if;
      continue;
    end if;
    if linha !~ ':\s*—\s*$' then saida := saida || linha; end if;
  end loop;
  return array_to_string(saida, E'\n');
end $function$;
