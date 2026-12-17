-- =====================================================================
-- NEXA — cerrar la lectura pública de archivos de historias
-- =====================================================================
-- Problema detectado con cuentas reales de Supabase:
--   Existía una política antigua en storage.objects llamada
--   "Public media viewing" que daba SELECT a cualquiera (rol public, es
--   decir también sin sesión) sobre los buckets avatars, posts y stories.
--   Como las políticas RLS se suman con OR, esa política anulaba
--   "stories_media_read" (que solo permite ver el archivo si
--   can_view_story_object() lo autoriza). Resultado comprobado: una cuenta
--   sin permiso, e incluso una petición sin sesión, descargaban la imagen
--   de una historia de Cerca de amigos con su URL directa y podían firmar
--   un enlace de esa historia.
--
-- Solución:
--   La lectura pública se limita a avatars y posts, que es lo que siempre
--   fue público. Los archivos del bucket privado "stories" quedan
--   gobernados únicamente por "stories_media_read" y por
--   can_view_story_object(). Las historias públicas no se ven afectadas:
--   su archivo se guarda en el bucket público "media" (media_url).
--
-- No borra datos ni cambia ninguna tabla.
-- =====================================================================

drop policy if exists "Public media viewing" on storage.objects;
create policy "Public media viewing" on storage.objects
  for select
  using (bucket_id in ('avatars', 'posts'));
