-- Lead que chega pelo botão "falar com o especialista" do site (mensagem padrão com o link do memude.com.br ou
-- "gostei desse imóvel e quero saber mais") veio do Google: a fonte é Google (antes virava "Cadastro").
create or replace function private.conv_fonte_por_texto(p_texto text)
returns text
language sql
immutable
set search_path to ''
as $$
  select case
    -- Site da MeMude (link ou a mensagem padrão do botão) = tráfego do Google
    when p_texto ~* '(memude\.com|gostei d[eo]ss?e im[oó]vel|(vim|cheguei) (pelo|do|atrav[eé]s do) site|vi no site)' then 'Google'
    when p_texto ~* '(google|pesquis)' then 'Google'
    when p_texto ~* '(instagram|facebook|an[uú]ncio)' then 'Meta'
    else null end;
$$;

-- Leads que já chegaram assim (fonte automática Cadastro/Outros/vazia): corrige para Google (o gatilho de leads já registra a mudança no histórico).
-- Só com o sinal claro do site (link do memude.com.br ou a frase padrão do botão); fonte escolhida por alguém fica.
with alvo as (
  select l.id
  from public.leads l
  where l.origem = 'conversas' and coalesce(l.fonte, 'Outros') in ('Cadastro', 'Outros')
    and exists (
      select 1 from public.conversas c join public.mensagens m on m.conversa_id = c.id
      where (c.lead_id = l.id or (l.telefone_chave is not null and c.telefone_chave = l.telefone_chave))
        and m.direcao = 'entrada' and m.texto ~* '(memude\.com|gostei d[eo]ss?e im[oó]vel)'
        and m.criado_em <= l.created_at + interval '1 day'))
update public.leads l set fonte = 'Google', updated_at = now()
from alvo where l.id = alvo.id;
