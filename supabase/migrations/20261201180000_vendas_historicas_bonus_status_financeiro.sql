-- Vendas: histórico, bônus e status de pagamento vindo do MeMude Financeiro.
--
-- 1) Venda "histórica": venda antiga cadastrada só para o Connect ter a história completa.
--    O dinheiro dela já está no Financeiro (lançado à mão pela Adriana), então ela NUNCA é enviada ao Financeiro:
--    fica fora da exportação (finance-export) e não dispara o aviso automático.
-- 2) Corretor externo: corretor que já saiu e não tem acesso ao sistema. Guarda só o nome, para a divisão
--    corretor/MeMude da venda continuar certa.
-- 3) Bônus: valor extra pago pela construtora, com divisão própria entre corretor e MeMude.
-- 4) Situação do pagamento no Financeiro: o Connect só LÊ os títulos do Financeiro (de hora em hora) e guarda
--    aqui um resumo. Fica numa tabela separada para não mexer na venda a cada leitura.

-- 1 e 2 -----------------------------------------------------------------------------------------------
alter table public.vendas
  add column if not exists historica boolean not null default false,
  add column if not exists corretor_externo text;

comment on column public.vendas.historica is 'Venda antiga importada da planilha. Não é enviada ao MeMude Financeiro.';
comment on column public.vendas.corretor_externo is 'Nome do corretor que não tem cadastro no sistema (só em vendas antigas).';

alter table public.vendas alter column valor_corretor set expression as (
  case when corretor_id is not null or corretor_externo is not null
    then (((valor_imovel * comissao_percentual) / 100) - ((((valor_imovel * comissao_percentual) / 100) * imposto_percentual) / 100)) * percentual_corretor / 100
    else 0 end);
alter table public.vendas alter column valor_memude set expression as (
  case when corretor_id is not null or corretor_externo is not null
    then (((valor_imovel * comissao_percentual) / 100) - ((((valor_imovel * comissao_percentual) / 100) * imposto_percentual) / 100)) * (100 - percentual_corretor) / 100
    else ((valor_imovel * comissao_percentual) / 100) - ((((valor_imovel * comissao_percentual) / 100) * imposto_percentual) / 100) end);

create index if not exists vendas_data_venda_idx on public.vendas (data_venda desc);

-- Aviso automático ao Financeiro: venda histórica nunca sai daqui.
do $$
declare def text;
begin
  def := pg_get_functiondef('private.notify_memude_financeiro()'::regprocedure);
  if position('historica' in def) = 0 then
    def := replace(def, E'begin\n  select decrypted_secret\n    into webhook_url',
      E'begin\n  -- Venda histórica (já lançada à mão no Financeiro) nunca é enviada.\n'
      || E'  if tg_table_name = ''vendas'' then\n'
      || E'    if tg_op = ''DELETE'' then\n      if old.historica then return old; end if;\n'
      || E'    elsif new.historica then\n      return new;\n    end if;\n  end if;\n\n'
      || E'  select decrypted_secret\n    into webhook_url');
    if position('historica' in def) = 0 then
      raise exception 'notify_memude_financeiro: trecho esperado não encontrado';
    end if;
    execute def;
  end if;
end $$;

-- 3 Bônus ---------------------------------------------------------------------------------------------
create table if not exists public.venda_bonus (
  id uuid primary key default gen_random_uuid(),
  venda_id uuid not null references public.vendas(id) on delete cascade,
  descricao text,
  valor numeric(14,2) not null check (valor > 0),
  imposto_percentual numeric(6,3) not null default 0 check (imposto_percentual between 0 and 100),
  percentual_corretor numeric(6,3) not null default 50 check (percentual_corretor between 0 and 100),
  valor_imposto numeric generated always as (valor * imposto_percentual / 100) stored,
  valor_liquido numeric generated always as (valor - valor * imposto_percentual / 100) stored,
  valor_corretor numeric generated always as ((valor - valor * imposto_percentual / 100) * percentual_corretor / 100) stored,
  valor_memude numeric generated always as ((valor - valor * imposto_percentual / 100) * (100 - percentual_corretor) / 100) stored,
  status public.venda_status not null default 'pendente',
  data_pagamento date,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.venda_bonus is 'Bônus da venda (valor extra da construtora), com divisão própria entre corretor e MeMude.';
create index if not exists venda_bonus_venda_idx on public.venda_bonus (venda_id);

drop trigger if exists venda_bonus_updated_at on public.venda_bonus;
create trigger venda_bonus_updated_at before update on public.venda_bonus
  for each row execute function public.update_updated_at_column();

alter table public.venda_bonus enable row level security;
drop policy if exists "Equipe comercial gerencia bônus" on public.venda_bonus;
create policy "Equipe comercial gerencia bônus" on public.venda_bonus
  for all to authenticated
  using ((select private.is_comercial())) with check ((select private.is_comercial()));
-- O corretor vê os próprios bônus pela função corretor_minhas_comissoes (sem acesso direto à tabela).

-- 4 Situação do pagamento no Financeiro ---------------------------------------------------------------
create table if not exists public.venda_financeiro_status (
  venda_id uuid primary key references public.vendas(id) on delete cascade,
  total numeric not null default 0,
  recebido numeric not null default 0,
  titulos integer not null default 0,
  titulos_recebidos integer not null default 0,
  ultimo_recebimento date,
  marcada_paga_em timestamptz,
  atualizado_em timestamptz not null default now()
);
comment on table public.venda_financeiro_status is 'Resumo lido do MeMude Financeiro (só leitura lá). Atualizado pela função financeiro-status.';

alter table public.venda_financeiro_status enable row level security;
drop policy if exists "Equipe comercial vê situação no Financeiro" on public.venda_financeiro_status;
create policy "Equipe comercial vê situação no Financeiro" on public.venda_financeiro_status
  for select to authenticated using ((select private.is_comercial()));
-- Escrita só pelo servidor (service role).

-- App do corretor: comissões com os bônus que são dele -----------------------------------------------
drop function if exists public.corretor_minhas_comissoes();
create function public.corretor_minhas_comissoes()
returns table(venda_id uuid, cliente text, empreendimento text, imagem text, data_venda date, valor_imovel numeric,
  comissao_percentual numeric, imposto_percentual numeric, valor_comissao_bruta numeric, valor_imposto numeric,
  valor_corretor numeric, status text, data_pagamento date, observacoes text, tem_comprovante boolean,
  atualizado_em timestamptz, percentual_corretor numeric, bonus jsonb)
language plpgsql stable security definer set search_path to '' as $function$
declare cid uuid := private.conv_user_corretor(auth.uid());
begin
  if cid is null then raise exception 'Acesso do corretor não encontrado' using errcode = '42501'; end if;
  return query
  select s.id, l.nome, e.nome, e.imagem_url, s.data_venda, s.valor_imovel, s.comissao_percentual, s.imposto_percentual,
    s.valor_comissao_bruta, s.valor_imposto, s.valor_corretor, s.status::text,
    case when s.status = 'paga' then coalesce(fs.ultimo_recebimento, s.data_pagamento) else s.data_pagamento end,
    s.observacoes, coalesce(cardinality(s.comprovantes), 0) > 0, s.updated_at, s.percentual_corretor,
    coalesce((select jsonb_agg(jsonb_build_object('descricao', b.descricao, 'valor', b.valor_corretor,
        'status', b.status::text, 'data_pagamento', b.data_pagamento) order by b.created_at)
      from public.venda_bonus b where b.venda_id = s.id and b.valor_corretor > 0), '[]'::jsonb)
  from public.vendas s
  left join public.leads l on l.id = s.lead_id
  left join public.empreendimentos e on e.id = s.empreendimento_id
  left join public.venda_financeiro_status fs on fs.venda_id = s.id
  where s.corretor_id = cid
  order by s.data_venda desc nulls last, s.created_at desc;
end $function$;
revoke all on function public.corretor_minhas_comissoes() from public, anon;
grant execute on function public.corretor_minhas_comissoes() to authenticated;

-- Leitura do Financeiro de hora em hora (só quando há venda esperando pagamento) ----------------------
do $$
begin
  if exists (select 1 from cron.job where jobname = 'vendas-status-financeiro') then
    perform cron.unschedule('vendas-status-financeiro');
  end if;
  perform cron.schedule('vendas-status-financeiro', '17 * * * *', $cmd$
    select net.http_post(
      url := 'https://oxybasvtphosdmlmrfnb.supabase.co/functions/v1/financeiro-status',
      headers := jsonb_build_object('Content-Type', 'application/json',
        'x-internal-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'internal_function_secret')),
      body := '{}'::jsonb, timeout_milliseconds := 60000)
    where exists (select 1 from public.vendas where not historica and status in ('pendente', 'aprovada'));
  $cmd$);
end $$;
