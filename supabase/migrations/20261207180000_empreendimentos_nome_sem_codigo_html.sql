-- Nomes de empreendimentos vinham do site com códigos HTML ("Seano Beach &#038; Home", "Brooklin &#8211; Evolution"),
-- e esses códigos chegavam assim nas mensagens aos clientes. Agora o nome é decodificado ao salvar (inclusive na
-- sincronização diária com o site, que acha o empreendimento pelo wp_post_id, não pelo nome).

create or replace function private.decodificar_html(p text)
returns text language plpgsql immutable set search_path to '' as $$
declare t text := p; m text[]; n int;
begin
  if t is null or position('&' in t) = 0 then return t; end if;
  for m in select regexp_matches(t, '&#([0-9]{1,7});', 'g') loop
    n := m[1]::int;
    if n between 32 and 1114111 then t := replace(t, '&#' || m[1] || ';', chr(n)); end if;
  end loop;
  t := replace(t, '&nbsp;', ' ');
  t := replace(t, '&quot;', '"');
  t := replace(t, '&apos;', '''');
  t := replace(t, '&lt;', '<');
  t := replace(t, '&gt;', '>');
  t := replace(t, '&ndash;', '–');
  t := replace(t, '&mdash;', '—');
  t := replace(t, '&amp;', '&');
  return t;
end $$;
revoke all on function private.decodificar_html(text) from public, anon, authenticated;

create or replace function private.empreendimento_nome_limpo()
returns trigger language plpgsql set search_path to '' as $$
begin
  new.nome := private.decodificar_html(new.nome);
  return new;
end $$;
revoke all on function private.empreendimento_nome_limpo() from public, anon, authenticated;

drop trigger if exists empreendimentos_nome_limpo on public.empreendimentos;
create trigger empreendimentos_nome_limpo before insert or update of nome on public.empreendimentos
  for each row execute function private.empreendimento_nome_limpo();

update public.empreendimentos set nome = nome where nome ~ '&(#[0-9]+|[a-z]+);';
