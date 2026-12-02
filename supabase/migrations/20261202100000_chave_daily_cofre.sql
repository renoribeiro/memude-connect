-- Chave da Daily (sala de vídeo) guardada no cofre do banco (Vault).
-- O admin cola a chave em Configurações › Integração; ela vai direto para o cofre criptografado e nunca é mostrada de volta.
-- Só as funções do servidor (service role) conseguem ler a chave.

create or replace function public.salvar_chave_daily(p_chave text)
returns void language plpgsql security definer set search_path to '' as $$
declare
  chave text := btrim(coalesce(p_chave, ''));
  existente uuid;
begin
  if not private.has_role((select auth.uid()), 'admin'::public.app_role) then
    raise exception 'Só administradores podem salvar esta chave' using errcode = '42501';
  end if;
  if length(chave) < 20 or length(chave) > 200 or chave ~ '\s' then
    raise exception 'Chave inválida. Copie a API key na Daily, em Developers, e cole aqui.' using errcode = '22023';
  end if;
  select id into existente from vault.secrets where name = 'daily_api_key';
  if existente is null then
    perform vault.create_secret(chave, 'daily_api_key', 'API key da Daily (sala de vídeo da MeMude)');
  else
    perform vault.update_secret(existente, chave);
  end if;
end $$;

-- Só diz se a chave existe e quando foi salva (nunca o valor)
create or replace function public.chave_daily_status()
returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  if not private.has_role((select auth.uid()), 'admin'::public.app_role) then
    raise exception 'Só administradores' using errcode = '42501';
  end if;
  return coalesce((select jsonb_build_object('configurada', true, 'atualizada_em', s.updated_at)
                     from vault.secrets s where s.name = 'daily_api_key'),
                  jsonb_build_object('configurada', false));
end $$;

-- Leitura do valor: só o servidor (edge functions com service role)
create or replace function public.get_daily_api_key()
returns text language plpgsql stable security definer set search_path to '' as $$
begin
  if (select auth.role()) <> 'service_role' then
    raise exception 'Acesso restrito ao servidor' using errcode = '42501';
  end if;
  return (select decrypted_secret from vault.decrypted_secrets where name = 'daily_api_key' limit 1);
end $$;

revoke all on function public.salvar_chave_daily(text) from public, anon;
revoke all on function public.chave_daily_status() from public, anon;
revoke all on function public.get_daily_api_key() from public, anon, authenticated;
grant execute on function public.salvar_chave_daily(text) to authenticated;
grant execute on function public.chave_daily_status() to authenticated;
grant execute on function public.get_daily_api_key() to service_role;
