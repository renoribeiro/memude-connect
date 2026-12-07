-- MeMude Conversas — Kit de recepção: cache das mensagens padrão de primeiro atendimento por empreendimento.
-- Escrito e lido só pela Edge Function conversas-recepcao (chave de serviço). Ninguém lê pela API.
-- Refeito quando o post do site muda (wp_modified) ou quando a equipe pede "Gerar de novo".

create table if not exists public.recepcao_kits (
  empreendimento_id uuid primary key references public.empreendimentos(id) on delete cascade,
  wp_post_id integer,
  wp_modified text,
  -- O que foi lido do site (endereço, metragens, lazer, entrega...). A resposta é remontada a partir daqui a cada pedido.
  dados jsonb not null,
  -- Retrato das mensagens na hora da leitura (mensagem 1 com o marcador {{NOME}}, preenchido no navegador)
  mensagens jsonb not null default '[]'::jsonb,
  -- Avisos da leitura (página que não abriu, IA que não respondeu)
  avisos jsonb not null default '[]'::jsonb,
  gerado_em timestamptz not null default now(),
  gerado_por uuid
);

alter table public.recepcao_kits enable row level security;
revoke all on table public.recepcao_kits from public, anon, authenticated;
grant all on table public.recepcao_kits to service_role;

comment on table public.recepcao_kits is 'Kit de recepção (Conversas): leitura do site memude.com.br por empreendimento. Só a Edge Function conversas-recepcao usa.';
