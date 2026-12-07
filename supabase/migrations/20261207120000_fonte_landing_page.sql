-- Nova fonte de lead: "Landing Page" (leads que chegam pelas páginas de captura).
-- Ordem das fontes: Google, Meta, Cadastro, Follow, Landing Page, Outros.

-- 1) Regra da tabela
alter table public.leads drop constraint if exists leads_fonte_check;
alter table public.leads add constraint leads_fonte_check
  check (fonte is null or fonte in ('Google', 'Meta', 'Cadastro', 'Follow', 'Landing Page', 'Outros'));

-- 2) Tradução de origens antigas / da planilha (a importação da planilha cai aqui quando não reconhece a fonte)
create or replace function public.fonte_from_origem(p_origem text)
returns text language sql immutable set search_path to '' as $function$
  select case lower(btrim(coalesce(p_origem, '')))
    when '' then null
    when 'google' then 'Google' when 'website' then 'Google' when 'whatsapp' then 'Google'
    when 'facebook' then 'Meta' when 'instagram' then 'Meta' when 'meta' then 'Meta'
    when 'indicacao' then 'Follow' when 'follow' then 'Follow'
    when 'cadastro' then 'Cadastro'
    when 'landing page' then 'Landing Page' when 'landing_page' then 'Landing Page'
    when 'landingpage' then 'Landing Page' when 'landing' then 'Landing Page' when 'lp' then 'Landing Page'
    else 'Outros' end;
$function$;

-- 3) Validação do cadastro de lead (lead_criar): acrescenta a fonte na lista aceita
do $do$
declare src text; antes text := $a$not in ('Google','Meta','Cadastro','Follow','Outros')$a$;
        depois text := $a$not in ('Google','Meta','Cadastro','Follow','Landing Page','Outros')$a$;
begin
  src := pg_get_functiondef('public.lead_criar(jsonb)'::regprocedure);
  if position('Landing Page' in src) = 0 then
    if position(antes in src) = 0 then raise exception 'lead_criar: lista de fontes não encontrada'; end if;
    execute replace(src, antes, depois);
  end if;
end $do$;
