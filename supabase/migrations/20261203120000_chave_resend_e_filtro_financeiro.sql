-- 1) Chave do Resend (e-mails dos relatórios) no cofre do banco, como a da Daily.
--    O domínio memude.com.br está verificado na conta "portalmemude" do Resend, mas a chave antiga das Edge Functions
--    é de outra conta, e por isso todo envio volta com "domain is not verified". O admin cria uma chave na conta certa
--    e cola em Configurações › Integrações; ela vai direto para o cofre e nunca é mostrada de volta.
--
-- 2) Avisos ao MeMude Financeiro só quando muda algo que o Financeiro usa.
--    Antes, qualquer UPDATE em leads/empreendimentos/corretores/vendas (inclusive a sincronização noturna do site,
--    que regrava ~460 empreendimentos sem mudar nada) disparava um aviso, e cada aviso fazia o Financeiro baixar tudo.

-- 1) Chave do Resend ---------------------------------------------------------------------------------------
create or replace function public.salvar_chave_resend(p_chave text)
returns void language plpgsql security definer set search_path to '' as $$
declare
  chave text := btrim(coalesce(p_chave, ''));
  existente uuid;
begin
  if not private.has_role((select auth.uid()), 'admin'::public.app_role) then
    raise exception 'Só administradores podem salvar esta chave' using errcode = '42501';
  end if;
  if chave !~ '^re_[A-Za-z0-9_]{20,120}$' then
    raise exception 'Chave inválida. No Resend, abra API Keys, crie uma chave e cole aqui (ela começa com re_).' using errcode = '22023';
  end if;
  select id into existente from vault.secrets where name = 'resend_api_key';
  if existente is null then
    perform vault.create_secret(chave, 'resend_api_key', 'API key do Resend (e-mails dos relatórios da MeMude)');
  else
    perform vault.update_secret(existente, chave);
  end if;
end $$;

create or replace function public.chave_resend_status()
returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  if not private.has_role((select auth.uid()), 'admin'::public.app_role) then
    raise exception 'Só administradores' using errcode = '42501';
  end if;
  return coalesce((select jsonb_build_object('configurada', true, 'atualizada_em', s.updated_at)
                     from vault.secrets s where s.name = 'resend_api_key'),
                  jsonb_build_object('configurada', false));
end $$;

create or replace function public.get_resend_api_key()
returns text language plpgsql stable security definer set search_path to '' as $$
begin
  if (select auth.role()) <> 'service_role' then
    raise exception 'Acesso restrito ao servidor' using errcode = '42501';
  end if;
  return (select decrypted_secret from vault.decrypted_secrets where name = 'resend_api_key' limit 1);
end $$;

revoke all on function public.salvar_chave_resend(text) from public, anon;
revoke all on function public.chave_resend_status() from public, anon;
revoke all on function public.get_resend_api_key() from public, anon, authenticated;
grant execute on function public.salvar_chave_resend(text) to authenticated;
grant execute on function public.chave_resend_status() to authenticated;
grant execute on function public.get_resend_api_key() to service_role;

-- 2) Filtro dos avisos ao Financeiro -----------------------------------------------------------------------
-- Campos que o Financeiro importa (os mesmos da função finance-export). Venda: qualquer campo, menos updated_at.
create or replace function private.financeiro_mudou(p_tabela text, p_old jsonb, p_new jsonb)
returns boolean language sql immutable set search_path to '' as $$
  select case p_tabela
    when 'leads' then exists (select 1 from unnest(array['nome','telefone','email','empreendimento_id','corretor_designado_id',
      'observacoes','origem','status','deleted_at']) c where p_old -> c is distinct from p_new -> c)
    when 'empreendimentos' then exists (select 1 from unnest(array['nome','endereco','descricao','ativo','tipo_imovel',
      'construtora_id']) c where p_old -> c is distinct from p_new -> c)
    when 'corretores' then exists (select 1 from unnest(array['profile_id','creci','cpf','status','whatsapp','email','telefone',
      'observacoes','deleted_at']) c where p_old -> c is distinct from p_new -> c)
    else (p_old - 'updated_at') is distinct from (p_new - 'updated_at')
  end
$$;

do $$
declare def text;
begin
  def := pg_get_functiondef('private.notify_memude_financeiro()'::regprocedure);
  if position('financeiro_mudou' in def) = 0 then
    def := replace(def,
      E'  select decrypted_secret\n    into webhook_url',
      E'  -- Atualização que não mexe em nada que o Financeiro usa: não avisa.\n'
      || E'  if tg_op = ''UPDATE'' and not private.financeiro_mudou(tg_table_name, to_jsonb(old), to_jsonb(new)) then\n'
      || E'    return new;\n  end if;\n\n  select decrypted_secret\n    into webhook_url');
    if position('financeiro_mudou' in def) = 0 then raise exception 'notify_memude_financeiro: trecho não encontrado'; end if;
    execute def;
  end if;
end $$;
