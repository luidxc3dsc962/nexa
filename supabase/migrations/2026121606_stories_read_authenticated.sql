-- 2026121606_stories_read_authenticated.sql
-- Corrige un error de permisos en lecturas anónimas de historias.
--
-- La política "stories_read" se aplicaba al rol PUBLIC (incluido anon) y llama a
-- public.can_view_story_row(...), función a la que anon no tiene EXECUTE desde la
-- migración 2026121602. Resultado: cualquier petición sin sesión a /rest/v1/stories
-- devolvía 401 "permission denied for function can_view_story_row" en lugar de una
-- lista vacía. Comprobado con curl sin token.
--
-- La app no muestra historias sin sesión, así que la política se acota a
-- authenticated (igual que las políticas de story_views, story_reactions y
-- highlight_items). Los usuarios con sesión siguen viendo las historias públicas
-- de cualquier cuenta, más las de sus seguidores, Cerca de amigos y audiencia
-- personalizada según can_view_story_row. Los clientes anónimos no reciben datos
-- de historias ni errores de permisos.

drop policy if exists stories_read on public.stories;

create policy stories_read on public.stories
  for select to authenticated
  using (public.can_view_story_row(id, user_id, audience, expires_at));

comment on policy stories_read on public.stories is
  'Historias visibles según can_view_story_row: dueño, públicas, seguidores, Cerca de amigos o audiencia personalizada. Solo para usuarios con sesión.';
