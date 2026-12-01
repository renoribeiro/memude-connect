-- Torre e Unidade da venda (sincronizadas com o MeMude Financeiro).
alter table public.vendas
  add column if not exists torre text,
  add column if not exists unidade text;

alter table public.vendas drop constraint if exists vendas_torre_unidade_tamanho;
alter table public.vendas add constraint vendas_torre_unidade_tamanho
  check (char_length(coalesce(torre, '')) <= 40 and char_length(coalesce(unidade, '')) <= 40);

comment on column public.vendas.torre is 'Torre/bloco da unidade vendida. Ex.: Torre 2, Bloco B.';
comment on column public.vendas.unidade is 'Unidade vendida. Ex.: Apto 1707, Casa 12.';

-- Vendas já lançadas: aproveita torre/apto escritos nas observações.
update public.vendas
   set torre = coalesce(torre, initcap(substring(observacoes from '(?i)\m((?:torre|bloco|quadra)\s*[0-9a-z]{1,5})\M'))),
       unidade = coalesce(unidade, 'Apto ' || substring(observacoes from '(?i)\m(?:apartamento|apto|ap)\.?\s*([0-9][0-9a-z-]{0,7})\M'))
 where observacoes is not null
   and (torre is null or unidade is null)
   and observacoes ~* '\m(torre|bloco|quadra|apartamento|apto)\M';

-- Venda concluída pelo funil do CRM também grava torre e unidade.
CREATE OR REPLACE FUNCTION public.complete_crm_sale(p_crm_lead_id uuid, p_sale jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE c public.crm_leads; destination uuid; sale_id uuid; amount numeric; commission numeric;
  tax numeric; direct boolean; broker uuid; property uuid; sale_date date; actor uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id=auth.uid() AND role='admin') THEN
    RAISE EXCEPTION 'Somente administradores podem registrar vendas' USING ERRCODE='42501';
  END IF;
  -- Same lock order as settings: pipeline then opportunity. Serializes retries and reconfiguration.
  SELECT p.completed_stage_id INTO destination FROM public.crm_pipelines p
    JOIN public.crm_leads cl ON cl.pipeline_id=p.id WHERE cl.id=p_crm_lead_id FOR UPDATE OF p;
  SELECT * INTO c FROM public.crm_leads WHERE id=p_crm_lead_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Oportunidade não encontrada'; END IF;
  IF c.venda_id IS NOT NULL THEN RETURN c.venda_id; END IF;
  IF c.archived_at IS NOT NULL THEN RAISE EXCEPTION 'Oportunidade arquivada'; END IF;
  IF destination IS NULL THEN RAISE EXCEPTION 'Configure a coluna de vendas concluídas neste funil'; END IF;
  amount := (p_sale->>'valor_imovel')::numeric;
  commission := (p_sale->>'comissao_percentual')::numeric;
  tax := (p_sale->>'imposto_percentual')::numeric;
  direct := coalesce((p_sale->>'is_venda_direta')::boolean,false);
  broker := nullif(p_sale->>'corretor_id','')::uuid;
  property := nullif(p_sale->>'empreendimento_id','')::uuid;
  sale_date := (p_sale->>'data_venda')::date;
  IF amount IS NULL OR amount <= 0 OR amount >= 1e12 OR amount::text IN ('NaN','Infinity','-Infinity')
    OR commission IS NULL OR NOT (commission BETWEEN 0 AND 100)
    OR tax IS NULL OR NOT (tax BETWEEN 0 AND 100) THEN RAISE EXCEPTION 'Valor ou percentuais inválidos'; END IF;
  IF property IS NULL OR NOT EXISTS (SELECT 1 FROM public.empreendimentos WHERE id=property AND ativo=true) THEN
    RAISE EXCEPTION 'Selecione um empreendimento ativo'; END IF;
  IF NOT direct AND (broker IS NULL OR NOT EXISTS
    (SELECT 1 FROM public.corretores WHERE id=broker AND status='ativo' AND deleted_at IS NULL)) THEN
    RAISE EXCEPTION 'Selecione o corretor ou marque Venda Direta'; END IF;
  IF sale_date IS NULL OR sale_date > (now() AT TIME ZONE 'America/Sao_Paulo')::date THEN
    RAISE EXCEPTION 'Informe uma data de venda válida, até hoje'; END IF;
  IF coalesce(p_sale->>'status','') NOT IN ('pendente','paga') THEN
    RAISE EXCEPTION 'A venda deve estar pendente ou paga'; END IF;
  SELECT id INTO actor FROM public.profiles WHERE user_id=auth.uid();
  INSERT INTO public.vendas(lead_id,empreendimento_id,corretor_id,valor_imovel,comissao_percentual,
    imposto_percentual,is_venda_direta,status,data_venda,data_pagamento,observacoes,created_by,comprovantes,percentual_corretor,
    torre,unidade)
  VALUES(c.lead_id,property,CASE WHEN direct THEN NULL ELSE broker END,round(amount,2),commission,tax,direct,
    (p_sale->>'status')::public.venda_status,sale_date,nullif(p_sale->>'data_pagamento','')::date,
    nullif(p_sale->>'observacoes',''),actor,
    ARRAY(SELECT jsonb_array_elements_text(coalesce(p_sale->'comprovantes','[]'::jsonb))),
    least(100, greatest(0, coalesce(nullif(p_sale->>'percentual_corretor','')::numeric, 50))),
    nullif(btrim(p_sale->>'torre'),''), nullif(btrim(p_sale->>'unidade'),'')) RETURNING id INTO sale_id;
  UPDATE public.crm_leads SET venda_id=sale_id,stage_id=destination,valor_estimado=round(amount,2),
    empreendimento_id=property,completed_at=now(),moved_at=now() WHERE id=c.id;
  IF NOT direct THEN UPDATE public.leads SET corretor_designado_id=broker WHERE id=c.lead_id; END IF;
  RETURN sale_id;
END;
$function$;

-- Disparo automático do core-sync (Financeiro) quando uma venda muda.
-- Antes o aviso ia só com x-integration-secret, que o core-sync recusava (HTTP 401), então
-- Contas a Receber/Pagar e Torre/Unidade só eram gerados ao clicar em "Sincronizar" no Financeiro.
-- Agora o aviso também vai assinado (HMAC) com o mesmo segredo usado pela exportação ao Financeiro.
CREATE OR REPLACE FUNCTION private.notify_finance_core_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  finance_url text;
  sync_secret text;
  signing_secret text;
  timestamp_value text := extract(epoch from clock_timestamp())::bigint::text;
  body_value text;
  signature_value text;
begin
  select decrypted_secret into finance_url from vault.decrypted_secrets where name = 'memude_finance_sync_url' limit 1;
  select decrypted_secret into sync_secret from vault.decrypted_secrets where name = 'memude_finance_sync_secret' limit 1;
  select decrypted_secret into signing_secret from vault.decrypted_secrets where name = 'memude_financeiro_webhook_secret' limit 1;

  if nullif(finance_url, '') is not null and (nullif(sync_secret, '') is not null or nullif(signing_secret, '') is not null) then
    body_value := jsonb_build_object('event_id', extensions.gen_random_uuid(), 'source', 'memude_core',
      'event_type', tg_table_name || '.' || lower(tg_op), 'occurred_at', clock_timestamp())::text;
    signature_value := case when nullif(signing_secret, '') is null then null else encode(
      extensions.hmac(convert_to(timestamp_value || '.' || body_value, 'utf8'), convert_to(signing_secret, 'utf8'), 'sha256'),
      'hex') end;
    perform net.http_post(
      url := finance_url,
      headers := jsonb_strip_nulls(jsonb_build_object(
        'content-type', 'application/json',
        'x-integration-secret', nullif(sync_secret, ''),
        'x-memude-timestamp', timestamp_value,
        'x-memude-signature', case when signature_value is null then null else 'sha256=' || signature_value end)),
      body := body_value::jsonb,
      timeout_milliseconds := 60000
    );
  end if;
  return null;
exception when others then
  raise warning 'Falha ao acionar core-sync: %', sqlerrm;
  return null;
end;
$function$;
