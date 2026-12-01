-- Aplicado no projeto MeMude Financeiro (syeidxevgupqziwirwdz) em 01/12/2026 — NÃO é migração deste repositório.
-- Consulta SOMENTE LEITURA usada pela função financeiro-status do Connect para saber quais vendas já foram recebidas.
-- Não altera nenhum dado do Financeiro. Protegida pela chave assinada que a integração já usa (core_signed_export_secret).
-- Assinatura: hex(HMAC-SHA256(segredo, "<timestamp>.status-pagamentos")), timestamp em segundos, validade de 5 minutos.
create or replace function public.core_status_pagamentos(p_ts bigint, p_assinatura text)
returns table(core_venda_id uuid, total numeric, recebido numeric, titulos integer, titulos_recebidos integer, ultimo_recebimento date)
language plpgsql stable security definer set search_path to '' as $$
declare segredo text;
begin
  if p_ts is null or abs(extract(epoch from now()) - p_ts) > 300 then
    raise exception 'Não autorizado' using errcode = '42501';
  end if;
  select decrypted_secret into segredo from vault.decrypted_secrets where name = 'core_signed_export_secret' limit 1;
  if segredo is null or p_assinatura is distinct from encode(
       extensions.hmac(convert_to(p_ts::text || '.status-pagamentos', 'utf8'), convert_to(segredo, 'utf8'), 'sha256'), 'hex') then
    raise exception 'Não autorizado' using errcode = '42501';
  end if;
  return query
  select s.core_venda_id,
         coalesce(sum(r.amount), 0)::numeric,
         coalesce(sum(r.received_amount), 0)::numeric,
         count(r.id)::integer,
         (count(r.id) filter (where r.status = 'received'))::integer,
         max((r.received_at at time zone 'America/Fortaleza')::date)
    from public.sales s
    left join public.receivables r on r.sale_id = s.id and r.status in ('open', 'overdue', 'partial', 'received')
   where s.source = 'memude_core' and s.core_venda_id is not null
   group by s.core_venda_id;
end $$;
revoke all on function public.core_status_pagamentos(bigint, text) from public;
grant execute on function public.core_status_pagamentos(bigint, text) to anon, authenticated;
