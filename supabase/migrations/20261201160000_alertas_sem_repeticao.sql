-- Alertas sem repetição. Antes, ao marcar "Resolvido", a IA relia a conversa minutos depois, via o mesmo sinal e criava
-- outro alerta (o "sinal de compra" do Lucinio Barbosa apareceu 10 vezes entre 27 e 30/11).
-- A regra fica no banco e vale para qualquer origem (IA, app do corretor, servidor):
--  * sinal de compra: 1 por conversa a cada 30 dias, e nunca com o cliente já em proposta, documentação ou vendido;
--  * "confirme o que a IA entendeu": a mesma pergunta não volta na mesma conversa em 30 dias;
--  * contato pessoal: o mesmo trecho não gera outro alerta em 30 dias.
create or replace function private.conv_alerta_evitar_repeticao()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if NEW.conversa_id is null then return NEW; end if;

  if NEW.tipo = 'sinal_compra' then
    if exists (select 1 from public.conversas c where c.id = NEW.conversa_id and c.etapa in ('proposta', 'documentacao', 'vendido'))
       or exists (select 1 from public.conv_alertas a where a.conversa_id = NEW.conversa_id and a.tipo = 'sinal_compra'
                  and a.criado_em > now() - interval '30 days') then
      return null; -- a equipe já sabe que ele quer comprar
    end if;
  elsif NEW.tipo = 'confirmar_ia' then
    if exists (select 1 from public.conv_alertas a where a.conversa_id = NEW.conversa_id and a.tipo = 'confirmar_ia'
               and a.titulo = NEW.titulo and a.criado_em > now() - interval '30 days') then
      return null;
    end if;
  elsif NEW.tipo = 'contato_pessoal' then
    if exists (select 1 from public.conv_alertas a where a.conversa_id = NEW.conversa_id and a.tipo = 'contato_pessoal'
               and a.detalhe is not distinct from NEW.detalhe and a.criado_em > now() - interval '30 days') then
      return null;
    end if;
  end if;
  return NEW;
end $$;

drop trigger if exists conv_alerta_evitar_repeticao on public.conv_alertas;
create trigger conv_alerta_evitar_repeticao before insert on public.conv_alertas
  for each row execute function private.conv_alerta_evitar_repeticao();
