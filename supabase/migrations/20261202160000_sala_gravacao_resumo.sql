-- Sala MeMude (etapa 2): gravação do áudio com aceite do cliente, transcrição em português e resumo pela IA.
--
-- * O cliente marca o aceite na página da sala antes de entrar (fica registrado com data e hora).
--   Sem aceite, nada é gravado.
-- * Com aceite, ao entrar a página pede ao servidor para gravar só o áudio e transcrever (Daily, português).
-- * Ao fechar a presença, a visita fica "aguardando" o processamento: a função sala-presenca busca a
--   transcrição, a IA escreve o resumo, o closer recebe aviso e a transcrição na Daily é apagada.
-- * O áudio fica guardado na Daily por 90 dias e depois é apagado (gravacao_apagada_em).

alter table public.visita_sala
  add column if not exists sala_id text,
  add column if not exists aceite_gravacao_em timestamptz,
  add column if not exists gravacao_iniciada_em timestamptz,
  add column if not exists gravacao_id text,
  add column if not exists gravacao_minutos integer,
  add column if not exists gravacao_apagada_em timestamptz,
  add column if not exists transcricao text,
  add column if not exists resumo text,
  add column if not exists processamento text check (processamento in ('aguardando', 'pronto', 'sem_gravacao', 'erro')),
  add column if not exists processamento_tentativas integer not null default 0,
  add column if not exists processado_em timestamptz;

-- Página da sala: informa se o cliente já aceitou a gravação
do $$
declare def text;
begin
  def := pg_get_functiondef('public.sala_por_token(text)'::regprocedure);
  if position('aceite_gravacao_em' in def) = 0 then
    def := replace(def, '''sala_nome'', s.sala_nome, ''sala_url'', s.sala_url);',
      '''sala_nome'', s.sala_nome, ''sala_url'', s.sala_url, ''sala_id'', s.sala_id, ''aceite_gravacao_em'', s.aceite_gravacao_em);');
    if position('aceite_gravacao_em' in def) = 0 then raise exception 'sala_por_token: trecho não encontrado'; end if;
    execute def;
  end if;
end $$;

-- Fechamento da presença: com aceite, a visita entra na fila de processamento
do $$
declare def text;
begin
  def := pg_get_functiondef('public.sala_aplicar_presenca(uuid,jsonb,boolean)'::regprocedure);
  if position('processamento' in def) = 0 then
    def := replace(def,
      'update public.visita_sala set encerrada_em = now(), resultado_automatico = resultado where visita_id = p_visita;',
      'update public.visita_sala set encerrada_em = now(), resultado_automatico = resultado,'
      || ' processamento = case when s.aceite_gravacao_em is not null and s.gravacao_iniciada_em is not null then ''aguardando'' else ''sem_gravacao'' end'
      || ' where visita_id = p_visita;');
    if position('processamento' in def) = 0 then raise exception 'sala_aplicar_presenca: trecho não encontrado'; end if;
    execute def;
  end if;
end $$;

-- O pg_cron também chama quando há gravação para processar ou áudio vencido para apagar
create or replace function private.sala_tem_pendentes()
returns boolean language sql stable security definer set search_path to '' as $$
  select exists (
    select 1 from public.visita_sala s join public.visitas v on v.id = s.visita_id
     where s.encerrada_em is null and v.deleted_at is null and v.online
       and v.status in ('aguardando_corretor', 'agendada', 'confirmada')
       and private.f1_inicio(v.data_visita, v.horario_visita) between now() - interval '6 hours' and now() - interval '10 minutes')
  or exists (select 1 from public.visita_sala where processamento = 'aguardando')
  or exists (select 1 from public.visita_sala where gravacao_id is not null and gravacao_apagada_em is null
               and encerrada_em < now() - interval '90 days')
$$;

-- Funções do servidor ------------------------------------------------------------------------------------
create or replace function public.sala_atualizar(p_visita uuid, p_campos jsonb)
returns void language plpgsql security definer set search_path to '' as $$
begin
  if (select auth.role()) <> 'service_role' then raise exception 'Acesso restrito ao servidor' using errcode = '42501'; end if;
  update public.visita_sala set
    sala_id = coalesce(p_campos->>'sala_id', sala_id),
    aceite_gravacao_em = case when (p_campos->>'aceite')::boolean then coalesce(aceite_gravacao_em, now()) else aceite_gravacao_em end,
    gravacao_iniciada_em = case when (p_campos->>'gravando')::boolean then coalesce(gravacao_iniciada_em, now()) else gravacao_iniciada_em end,
    gravacao_id = coalesce(p_campos->>'gravacao_id', gravacao_id),
    gravacao_minutos = coalesce((p_campos->>'gravacao_minutos')::int, gravacao_minutos),
    gravacao_apagada_em = case when (p_campos->>'gravacao_apagada')::boolean then now() else gravacao_apagada_em end,
    transcricao = coalesce(p_campos->>'transcricao', transcricao),
    resumo = coalesce(p_campos->>'resumo', resumo),
    processamento = coalesce(p_campos->>'processamento', processamento),
    processamento_tentativas = processamento_tentativas + coalesce((p_campos->>'tentativa')::int, 0),
    processado_em = case when p_campos->>'processamento' in ('pronto', 'sem_gravacao', 'erro') then now() else processado_em end,
    atualizado_em = now()
  where visita_id = p_visita;
end $$;

create or replace function public.sala_para_processar()
returns table(visita_id uuid, sala_nome text, sala_id text, encerrada_em timestamptz, tentativas integer,
  lead_id uuid, cliente text, corretor text, empreendimento text)
language sql stable security definer set search_path to '' as $$
  select s.visita_id, s.sala_nome, s.sala_id, s.encerrada_em, s.processamento_tentativas, v.lead_id,
    l.nome, nullif(trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), ''), e.nome
    from public.visita_sala s
    join public.visitas v on v.id = s.visita_id
    left join public.leads l on l.id = v.lead_id
    left join public.corretores c on c.id = v.corretor_id
    left join public.profiles p on p.id = c.profile_id
    left join public.empreendimentos e on e.id = v.empreendimento_id
   where (select auth.role()) = 'service_role' and s.processamento = 'aguardando'
   order by s.encerrada_em
   limit 5
$$;

create or replace function public.sala_gravacoes_vencidas()
returns table(visita_id uuid, gravacao_id text)
language sql stable security definer set search_path to '' as $$
  select s.visita_id, s.gravacao_id from public.visita_sala s
   where (select auth.role()) = 'service_role' and s.gravacao_id is not null and s.gravacao_apagada_em is null
     and s.encerrada_em < now() - interval '90 days'
   limit 20
$$;

-- Resumo pronto: avisa o closer
create or replace function public.sala_avisar_resumo(p_visita uuid)
returns void language plpgsql security definer set search_path to '' as $$
declare s public.visita_sala; v public.visitas; cfg public.fase1_config; lead_nome text;
begin
  if (select auth.role()) <> 'service_role' then raise exception 'Acesso restrito ao servidor' using errcode = '42501'; end if;
  select * into s from public.visita_sala where visita_id = p_visita;
  select * into v from public.visitas where id = p_visita;
  select * into cfg from public.fase1_config where id;
  select nome into lead_nome from public.leads where id = v.lead_id;
  if s.resumo is null then return; end if;
  perform private.notificar(array_remove(array[coalesce(cfg.closer_user_id, v.criado_por)], null), 'info',
    'Resumo da visita online — ' || coalesce(lead_nome, 'cliente'), left(s.resumo, 400),
    v.lead_id, v.id, jsonb_build_object('popup', true), '/hoje?visita=' || v.id, true);
end $$;

revoke all on function public.sala_atualizar(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.sala_para_processar() from public, anon, authenticated;
revoke all on function public.sala_gravacoes_vencidas() from public, anon, authenticated;
revoke all on function public.sala_avisar_resumo(uuid) from public, anon, authenticated;
grant execute on function public.sala_atualizar(uuid, jsonb) to service_role;
grant execute on function public.sala_para_processar() to service_role;
grant execute on function public.sala_gravacoes_vencidas() to service_role;
grant execute on function public.sala_avisar_resumo(uuid) to service_role;

-- Connect: resumo, transcrição e se há áudio (equipe comercial); corretor vê o resumo da própria visita
create or replace function public.visita_sala_conteudo(p_visita uuid)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare s public.visita_sala; v public.visitas;
begin
  select * into v from public.visitas where id = p_visita and deleted_at is null;
  if not found then raise exception 'Visita não encontrada' using errcode = 'P0002'; end if;
  select * into s from public.visita_sala where visita_id = p_visita;
  if (select private.is_comercial()) then
    return jsonb_build_object('aceite_gravacao_em', s.aceite_gravacao_em, 'processamento', s.processamento,
      'resumo', s.resumo, 'transcricao', s.transcricao,
      'tem_audio', s.gravacao_id is not null and s.gravacao_apagada_em is null,
      'audio_apaga_em', case when s.gravacao_id is not null and s.gravacao_apagada_em is null then s.encerrada_em + interval '90 days' end);
  end if;
  if v.corretor_id is not distinct from private.conv_user_corretor((select auth.uid())) then
    return jsonb_build_object('processamento', s.processamento, 'resumo', s.resumo);
  end if;
  raise exception 'Sem acesso a esta visita' using errcode = '42501';
end $$;
revoke all on function public.visita_sala_conteudo(uuid) from public, anon;
grant execute on function public.visita_sala_conteudo(uuid) to authenticated;

-- Dados da gravação para a função que gera o link de ouvir (só servidor)
create or replace function public.sala_gravacao_da_visita(p_visita uuid)
returns text language sql stable security definer set search_path to '' as $$
  select s.gravacao_id from public.visita_sala s
   where (select auth.role()) = 'service_role' and s.visita_id = p_visita and s.gravacao_apagada_em is null
$$;
revoke all on function public.sala_gravacao_da_visita(uuid) from public, anon, authenticated;
grant execute on function public.sala_gravacao_da_visita(uuid) to service_role;
