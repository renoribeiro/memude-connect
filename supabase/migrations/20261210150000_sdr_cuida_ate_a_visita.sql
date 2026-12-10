-- A SDR cuida do cliente até a visita; o closer entra depois dela (10/12/2026).
-- Responsável por momento:
--   * até a visita (confirmações D-2, D-1 e D0, lembretes ao cliente): a SDR que agendou;
--   * na hora (cliente não entrou na sala online): a SDR e o closer são avisados;
--   * depois: o closer registra o resultado (chamado manual), cuida do no-show e do fechamento;
--     não gostou / desistiu voltam para a SDR; gostou / quer mais opções seguem com o corretor (regras de 03/12, sem mudança).
-- Novo: quando o cliente responde confirmando um lembrete ("sim", "confirmo", "estarei lá"), a confirmação é marcada sozinha.

-- 1) Tarefa "Confirmar visita de hoje (D0)" passa para a SDR que agendou
create or replace function private.f1_tarefas_confirmacao(p_visita uuid)
returns void language plpgsql security definer set search_path to '' as $function$
declare
  v public.visitas;
  cfg public.fase1_config;
  tz constant text := 'America/Fortaleza';
  hoje date := (now() at time zone 'America/Fortaleza')::date;
  inicio timestamptz;
  agenda uuid;
  closer uuid;
  lead_nome text;
begin
  select * into v from public.visitas where id = p_visita;
  select * into cfg from public.fase1_config where id;
  select nome into lead_nome from public.leads where id = v.lead_id;
  inicio := private.f1_inicio(v.data_visita, v.horario_visita);
  agenda := coalesce(private.f1_dono_agendamento(coalesce(v.criado_por, (select auth.uid()))), cfg.responsaveis[1]);
  closer := coalesce(cfg.closer_user_id, agenda);

  if v.data_visita - 2 >= hoje then
    perform private.f1_tarefa('confirmacao_d2', 'Confirmar visita (D-2) — ' || lead_nome, v.id, v.lead_id, agenda,
      ((v.data_visita - 2)::timestamp at time zone tz),
      greatest((((v.data_visita - 2) + time '20:00') at time zone tz), now() + interval '1 hour'));
  end if;
  if v.data_visita - 1 >= hoje then
    perform private.f1_tarefa('confirmacao_d1', 'Confirmar visita (D-1) — ' || lead_nome, v.id, v.lead_id, agenda,
      ((v.data_visita - 1)::timestamp at time zone tz),
      greatest((((v.data_visita - 1) + time '20:00') at time zone tz), now() + interval '1 hour'));
  end if;
  -- Até a visita é da SDR (antes: closer)
  perform private.f1_tarefa('confirmacao_d0', 'Confirmar visita de hoje (D0) — ' || lead_nome, v.id, v.lead_id, agenda,
    (v.data_visita::timestamp at time zone tz),
    greatest(inicio - make_interval(hours => cfg.prazo_d0_horas_antes), least(now() + interval '30 minutes', inicio)));
  -- Depois da visita é do closer
  perform private.f1_tarefa('registrar_resultado', 'Registrar se a visita aconteceu — ' || lead_nome, v.id, v.lead_id, closer,
    inicio, inicio + make_interval(hours => cfg.prazo_resultado_horas));
end $function$;

-- As D0 que já estão abertas vão para a SDR que agendou
update public.tarefas t
   set dono_id = coalesce(private.f1_dono_agendamento(v.criado_por), (select c.responsaveis[1] from public.fase1_config c where c.id))
  from public.visitas v
 where t.visita_id = v.id and t.tipo = 'confirmacao_d0' and t.status = 'pendente';

-- 2) Mensagens do dia (cliente e corretor) e de 30 min antes saem em nome da SDR que agendou
update public.message_templates
   set metadata = jsonb_set(metadata, '{quem}', '"agendador"'), updated_at = now()
 where metadata->>'chave' in ('d0_cliente', 'm30_cliente', 'd0_corretor');

-- 3) Confirmação pela resposta do cliente
create or replace function private.cliente_confirmando(p_texto text)
returns boolean language sql immutable set search_path to '' as $function$
  select private.texto_simples(p_texto) ~ (
    '^(sim|s|ss|siim|simm|confirmo|confirmado|confirmada|confirmadissimo|confirmadissima|confirmadinho|ok|okay|okk|certo|certinho'
    || '|combinado|combinadissimo|beleza|blz|perfeito|fechado|claro|com certeza|pode confirmar|pode contar|estarei|estaremos'
    || '|vou sim|irei|iremos|vamos sim|estou indo|to indo|ta confirmado|esta confirmado|tudo certo|ta certo|positivo)( |$)'
  ) or private.texto_simples(p_texto) ~ '(^| )(confirmad|estarei la|estaremos la|pode contar comigo|nos vemos)';
$function$;

-- O "Confirmou" da tela e a confirmação automática fazem a mesma coisa
create or replace function private.visita_confirmar_exec(p_visita_id uuid, p_etapa text, p_confirmou boolean, p_observacao text, p_ator uuid)
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare
  v public.visitas;
begin
  perform set_config('memude.fase1', '1', true);
  if p_etapa not in ('d2','d1','d0') then raise exception 'Etapa de confirmação inválida' using errcode = '22023'; end if;
  v := private.f1_visita(p_visita_id);
  if v.status not in ('agendada','confirmada') then
    raise exception 'Só é possível confirmar visitas agendadas' using errcode = '22023';
  end if;
  if p_confirmou then
    update public.visit_cycles set client_confirmed = true, broker_confirmed = true, confirmation_overdue = false, updated_at = now()
    where visita_id = v.id;
    if v.status = 'agendada' then
      perform private.f1_status(v.id, 'confirmada', p_ator, p_observacao, jsonb_build_object('etapa', upper(p_etapa)));
    end if;
  end if;
  perform private.f1_evento(v.id, 'f1_confirmacao', jsonb_build_object('etapa', upper(p_etapa),
    'confirmou', p_confirmou, 'observacao', p_observacao, 'automatica', p_ator is null), p_ator);
  perform private.f1_fechar_tarefas(v.id, array['confirmacao_' || p_etapa], 'concluida', p_ator,
    case when p_confirmou then coalesce(p_observacao, 'Cliente confirmou') else coalesce('Sem confirmação: ' || p_observacao, 'Cliente não confirmou') end);
  return jsonb_build_object('visita_id', v.id, 'status', case when p_confirmou then 'confirmada' else v.status end);
end $function$;

create or replace function public.visita_confirmar(p_visita_id uuid, p_etapa text, p_confirmou boolean default true, p_observacao text default null)
returns jsonb language plpgsql security definer set search_path to '' as $function$
begin
  return private.visita_confirmar_exec(p_visita_id, p_etapa, p_confirmou, p_observacao, private.f1_exigir_comercial());
end $function$;

-- Cliente respondeu "sim / confirmo / estarei lá" a um lembrete: marca a confirmação que está aberta.
-- Só vale se o Connect mandou ao cliente a confirmação (MSG 1) ou um lembrete nas últimas 36 h,
-- e nunca quando a resposta fala em desmarcar ou remarcar.
create or replace function private.confirmacao_por_resposta()
returns trigger language plpgsql security definer set search_path to '' as $function$
declare
  texto text; conv public.conversas; v record; t record;
begin
  if NEW.direcao <> 'entrada' then return NEW; end if;
  texto := btrim(coalesce(nullif(NEW.transcricao, ''), NEW.texto, ''));
  if texto = '' or length(texto) > 160 then return NEW; end if;
  if tg_op = 'UPDATE' and coalesce(nullif(OLD.transcricao, ''), OLD.texto) is not distinct from coalesce(nullif(NEW.transcricao, ''), NEW.texto) then
    return NEW;
  end if;
  if private.cliente_desmarcando(texto) or not private.cliente_confirmando(texto) then return NEW; end if;
  select * into conv from public.conversas where id = NEW.conversa_id;
  if conv.lead_id is null then return NEW; end if;

  select vi.id into v from public.visitas vi
   where vi.lead_id = conv.lead_id and vi.deleted_at is null and vi.status in ('agendada', 'confirmada')
     and private.f1_inicio(vi.data_visita, vi.horario_visita) between now() - interval '1 hour' and now() + interval '4 days'
     and exists (select 1 from public.visita_mensagens_auto a where a.visita_id = vi.id and a.status = 'enviada'
                 and a.template in ('msg1', 'd3_cliente', 'd1_cliente', 'd0_cliente', 'm30_cliente')
                 and a.enviada_em > now() - interval '36 hours')
   order by vi.data_visita, vi.horario_visita limit 1;
  if v.id is null then return NEW; end if;

  for t in select tipo from public.tarefas
            where visita_id = v.id and status = 'pendente' and tipo in ('confirmacao_d2', 'confirmacao_d1', 'confirmacao_d0')
              and disponivel_em <= now() loop
    perform private.visita_confirmar_exec(v.id, replace(t.tipo, 'confirmacao_', ''), true,
      'Cliente confirmou pelo WhatsApp: "' || left(texto, 80) || '"', null);
  end loop;
  return NEW;
exception when others then
  raise warning 'confirmação pela resposta do cliente não registrada: %', sqlerrm;
  return NEW;
end $function$;

drop trigger if exists confirmacao_por_resposta on public.mensagens;
create trigger confirmacao_por_resposta after insert or update of transcricao on public.mensagens
for each row when (NEW.direcao = 'entrada') execute function private.confirmacao_por_resposta();

-- 4) Na hora da visita: "cliente não entrou na sala online" também avisa a SDR que agendou
do $do$
declare src text;
begin
  src := pg_get_functiondef('public.sala_aplicar_presenca(uuid,jsonb,boolean)'::regprocedure);
  if position('sdr_na_hora' in src) = 0 then
    src := replace(src,
      $a$    perform private.notificar(array_remove(array[closer], null), 'system_alert',
      'Cliente não entrou na sala online',$a$,
      $a$    perform private.notificar(array_remove(array[closer, private.f1_dono_agendamento(v.criado_por)], null), 'system_alert', /* sdr_na_hora */
      'Cliente não entrou na sala online',$a$);
    if position('sdr_na_hora' in src) = 0 then raise exception 'sala_aplicar_presenca: trecho não encontrado'; end if;
    execute src;
  end if;
end $do$;

-- 5) Alerta da IA "cliente sem interesse / sem renda": antes da visita a conversa é da SDR, então o alerta vai para ela
create or replace function private.conv_alerta_responsavel_dono()
returns trigger language plpgsql security definer set search_path to '' as $function$
declare c public.conversas;
begin
  if NEW.tipo = 'confirmar_ia' and NEW.conversa_id is not null then
    select * into c from public.conversas where id = NEW.conversa_id;
    if c.dono_id is not null and c.dono_papel = 'sdr' then
      NEW.responsavel_id := c.dono_id;
    end if;
  end if;
  return NEW;
end $function$;

drop trigger if exists conv_alerta_responsavel_dono on public.conv_alertas;
create trigger conv_alerta_responsavel_dono before insert on public.conv_alertas
for each row execute function private.conv_alerta_responsavel_dono();

-- Alertas da IA ainda abertos de conversas da SDR passam para ela
update public.conv_alertas a set responsavel_id = c.dono_id
  from public.conversas c
 where a.conversa_id = c.id and a.tipo = 'confirmar_ia' and a.resolvido_em is null
   and c.dono_papel = 'sdr' and c.dono_id is not null and a.responsavel_id is distinct from c.dono_id;
