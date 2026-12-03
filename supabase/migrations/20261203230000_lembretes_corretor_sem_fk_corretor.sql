-- Correção (03/12/2026): a FK visita_lembretes_corretor.corretor_id -> corretores criou um segundo caminho
-- visitas <-> corretores, e a API passou a recusar (HTTP 300) as telas que trazem visitas com corretores(...):
-- Visitas, Hoje, Agenda e a ficha ficaram vazias. A coluna continua, sem a FK.
alter table public.visita_lembretes_corretor drop constraint if exists visita_lembretes_corretor_corretor_id_fkey;
notify pgrst, 'reload schema';
