-- B8 da auditoria do app do corretor: a foto do WhatsApp do cliente ficava no bucket PÚBLICO "avatares"
-- (avatares/clientes/<conversa>.jpg), com link permanente que qualquer pessoa abria sem login.
-- Agora a cópia vai para o bucket privado "conversas", em <conversa>/foto-perfil.jpg, e só abre por link
-- temporário para quem pode ver a conversa (equipe comercial ou o corretor dono da conversa).
-- conversas.foto_url passa a guardar o caminho ("<conversa>/foto-perfil.jpg?v=<quando>").
-- As fotos antigas são copiadas e apagadas do bucket público pela Edge Function conversas-fotos.
-- As fotos dos corretores e da equipe continuam no bucket "avatares" (são para ser vistas).

drop policy if exists "Conversas: ver foto do cliente" on storage.objects;
create policy "Conversas: ver foto do cliente" on storage.objects for select to authenticated
  using (
    bucket_id = 'conversas'
    and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/foto-perfil\.jpg$'
    and private.conv_pode_ver(split_part(name, '/', 1)::uuid)
  );
