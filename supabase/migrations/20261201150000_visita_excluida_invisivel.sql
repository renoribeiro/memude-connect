-- Visita excluída não aparece para ninguém, em nenhuma tela (corretor, SDR, closer ou admin).
-- Antes, cada tela precisava lembrar de filtrar deleted_at; o painel do corretor no portal web esquecia e mostrava as visitas de teste.
-- Agora a regra fica no banco (política RESTRITIVA: vale junto com todas as outras).
-- Excluir, restaurar e apagar de vez continuam pelas funções do servidor (soft_delete_visita, restore_visita, hard_delete_visita),
-- que rodam com permissão própria e não passam por esta regra.
drop policy if exists "Visita excluída não aparece para ninguém" on public.visitas;
create policy "Visita excluída não aparece para ninguém" on public.visitas
  as restrictive for select to authenticated
  using (deleted_at is null);
