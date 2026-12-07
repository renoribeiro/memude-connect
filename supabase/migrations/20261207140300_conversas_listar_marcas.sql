-- conversas_listar recriada por inteiro (a partir da definição em produção de 07/12/2026) com:
--   * marcada_nao_lida: a marca "não lida" de quem está logado (conversa_leituras); filtro novo 'nao_lidas'
--     (mensagem do cliente depois da última leitura OU marcada como não lida);
--   * fixada_em: conversas fixadas pela equipe vêm primeiro (mais recente fixada no topo), menos nas arquivadas;
--   * etiquetas: [{id, nome, cor}] da conversa; parâmetro novo p_etiqueta filtra por uma etiqueta.
-- Fixados e etiquetas são só da equipe: para o corretor parceiro voltam nulos, não mudam a ordem e o filtro por
-- etiqueta não traz nada. O resto (telefone mascarado ao corretor, prévia a partir de quando ele recebeu a conversa)
-- fica igual. A assinatura muda (4º parâmetro), então a função antiga é apagada e a nova recebe as mesmas permissões.
-- Chamadas antigas com 3 parâmetros continuam funcionando (p_etiqueta tem padrão nulo).

drop function if exists public.conversas_listar(text, text, integer);
drop function if exists public.conversas_listar(text, text, integer, uuid);

create function public.conversas_listar(p_filtro text default 'todas', p_busca text default null, p_limite integer default 200, p_etiqueta uuid default null)
 returns table(id uuid, numero_id uuid, numero_nome text, numero_status text, lead_id uuid, lead_nome text, lead_status text, telefone text,
   nome_contato text, dono_id uuid, dono_nome text, dono_papel text, etapa text, ultima_mensagem_em timestamp with time zone, ultima_previa text,
   ultima_direcao text, aguardando_desde timestamp with time zone, nao_lidas integer, temperatura text, resumo_ia text, sugestoes_abertas integer,
   alertas_abertos integer, arquivada boolean, foto_url text, fixada_em timestamp with time zone, marcada_nao_lida boolean, etiquetas jsonb)
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare u uuid := auth.uid(); equipe boolean := private.is_comercial(); b text := nullif(btrim(coalesce(p_busca, '')), '');
begin
  if u is null then raise exception 'Faça login' using errcode = '42501'; end if;
  return query
  select c.id, c.numero_id, n.nome, n.status, c.lead_id, l.nome, l.status_atendimento,
    case when equipe then c.telefone else private.telefone_mascarado(c.telefone) end, c.nome_contato, c.dono_id, private.conv_nome_usuario(c.dono_id), c.dono_papel, c.etapa,
    c.ultima_mensagem_em, case when equipe or c.ultima_mensagem_em >= private.conv_visivel_desde(c.id) then c.ultima_previa end,
    c.ultima_direcao, c.aguardando_desde,
    (select count(*)::int from public.mensagens m where m.conversa_id = c.id and m.direcao = 'entrada'
       and m.criado_em > coalesce(lr.lida_em, '-infinity'::timestamptz)),
    c.temperatura, c.resumo_ia,
    (select count(*)::int from public.ia_sugestoes s where s.conversa_id = c.id and s.status = 'aberta'),
    (select count(*)::int from public.conv_alertas a where a.conversa_id = c.id and a.resolvido_em is null),
    c.arquivada, c.foto_url,
    case when not c.arquivada then fx.fixada_em end,
    coalesce(lr.marcada_nao_lida, false),
    case when equipe then coalesce((
      select jsonb_agg(jsonb_build_object('id', e.id, 'nome', e.nome, 'cor', e.cor) order by lower(e.nome))
      from public.conversa_etiquetas ce join public.conv_etiquetas e on e.id = ce.etiqueta_id
      where ce.conversa_id = c.id), '[]'::jsonb) end
  from public.conversas c
  join public.conv_numeros n on n.id = c.numero_id
  left join public.leads l on l.id = c.lead_id
  left join lateral (select r.lida_em, r.marcada_nao_lida from public.conversa_leituras r where r.conversa_id = c.id and r.user_id = u) lr on true
  left join public.conversa_fixadas fx on equipe and fx.conversa_id = c.id
  where (equipe or c.dono_id = u)
    and (case p_filtro
          when 'minhas' then c.dono_id = u and not c.arquivada /* minhas_sem_arquivo */
          when 'sdr' then c.dono_papel = 'sdr' and not c.arquivada
          when 'corretores' then c.dono_papel = 'corretor' and not c.arquivada
          when 'sem_resposta' then c.aguardando_desde is not null and not c.arquivada
          when 'nao_lidas' then not c.arquivada and (coalesce(lr.marcada_nao_lida, false) or exists (
            select 1 from public.mensagens m where m.conversa_id = c.id and m.direcao = 'entrada'
              and m.criado_em > coalesce(lr.lida_em, '-infinity'::timestamptz)))
          when 'arquivadas' then c.arquivada
          else not c.arquivada end)
    and (p_etiqueta is null or (equipe and exists (
          select 1 from public.conversa_etiquetas ce where ce.conversa_id = c.id and ce.etiqueta_id = p_etiqueta)))
    and (b is null or c.nome_contato ilike '%' || b || '%' or l.nome ilike '%' || b || '%'
         or equipe and c.telefone like '%' || regexp_replace(b, '\D', '', 'g') || '%' and length(regexp_replace(b, '\D', '', 'g')) >= 4)
  order by (fx.fixada_em is not null and not c.arquivada) desc, fx.fixada_em desc nulls last, c.ultima_mensagem_em desc nulls last
  limit least(greatest(coalesce(p_limite, 200), 1), 500);
end $function$;

revoke all on function public.conversas_listar(text, text, integer, uuid) from public, anon;
grant execute on function public.conversas_listar(text, text, integer, uuid) to authenticated, service_role;

-- Marcas da conversa aberta para o cabeçalho e a ficha (vale também quando ela não está no filtro da lista):
-- {fixada_em, marcada_nao_lida, etiquetas: [{id, nome, cor}]}. Só para a equipe.
create or replace function public.conversa_marcas(p_conversa uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare u uuid := private.f1_exigir_comercial();
begin
  if not exists (select 1 from public.conversas c where c.id = p_conversa) then
    raise exception 'Conversa não encontrada' using errcode = 'P0002';
  end if;
  return jsonb_build_object(
    'fixada_em', (select f.fixada_em from public.conversa_fixadas f join public.conversas c on c.id = f.conversa_id
                  where f.conversa_id = p_conversa and not c.arquivada),
    'marcada_nao_lida', coalesce((select r.marcada_nao_lida from public.conversa_leituras r where r.conversa_id = p_conversa and r.user_id = u), false),
    'etiquetas', coalesce((
      select jsonb_agg(jsonb_build_object('id', e.id, 'nome', e.nome, 'cor', e.cor) order by lower(e.nome))
      from public.conversa_etiquetas ce join public.conv_etiquetas e on e.id = ce.etiqueta_id
      where ce.conversa_id = p_conversa), '[]'::jsonb));
end $function$;

revoke all on function public.conversa_marcas(uuid) from public, anon;
grant execute on function public.conversa_marcas(uuid) to authenticated, service_role;
