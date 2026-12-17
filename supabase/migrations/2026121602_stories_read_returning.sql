-- =====================================================================
-- NEXA — corregir lectura de historias en INSERT ... RETURNING
-- =====================================================================
-- Problema detectado con cuentas reales de Supabase:
--   La política "stories_read" usaba can_view_story(id), que busca la fila
--   dentro de public.stories. Al insertar con RETURNING (lo que hace
--   PostgREST cuando el cliente pide .select(), y por tanto la app al
--   publicar una historia), PostgreSQL evalúa la política SELECT sobre la
--   fila recién insertada con la instantánea del comando, que todavía no
--   incluye esa fila. El resultado era:
--     ERROR 42501: new row violates row-level security policy for table "stories"
--   Es decir, ninguna historia se podía publicar desde la app con una
--   cuenta real, aunque el INSERT sin RETURNING sí pasaba la política.
--
-- Solución:
--   La lógica de acceso pasa a una función que recibe los valores de la
--   propia fila (id, user_id, audience, expires_at) en lugar de volver a
--   consultar la tabla. Así la política no depende de leer la fila que se
--   está insertando y RETURNING funciona. can_view_story(uuid) se mantiene
--   (la usan highlight_items y el bucket privado) y ahora delega en la
--   misma lógica, para que no haya dos versiones que puedan divergir.
--
-- No cambia ninguna regla de visibilidad: se conservan las mismas
-- audiencias (public, followers, close_friends, custom), el acceso del
-- dueño a sus propias historias y el acceso por destacado no caducado.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Lógica de acceso a partir de los valores de la fila
-- ---------------------------------------------------------------------
create or replace function public.can_view_story_row(
  sid uuid,
  owner_id uuid,
  aud text,
  expires timestamptz
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    -- El dueño siempre ve sus propias historias
    (owner_id = (select auth.uid()))
    or (
      -- La historia debe estar vigente o guardada en un destacado
      (expires > now() or exists (
        select 1 from public.highlight_items hi where hi.story_id = sid))
      and (
        aud = 'public'
        or (aud = 'followers' and exists (
          select 1 from public.follows f
          where f.follower_id = (select auth.uid()) and f.following_id = owner_id))
        or (aud = 'close_friends' and exists (
          select 1 from public.close_friends cf
          where cf.owner_id = owner_id and cf.friend_id = (select auth.uid())))
        or (aud = 'custom' and exists (
          select 1 from public.story_audience sa
          where sa.story_id = sid and sa.user_id = (select auth.uid())))
      )
    );
$$;

revoke execute on function public.can_view_story_row(uuid, uuid, text, timestamptz) from public, anon;
grant execute on function public.can_view_story_row(uuid, uuid, text, timestamptz) to authenticated;

-- ---------------------------------------------------------------------
-- 2. can_view_story(uuid) pasa a delegar en la misma lógica
-- ---------------------------------------------------------------------
create or replace function public.can_view_story(sid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select public.can_view_story_row(s.id, s.user_id, s.audience, s.expires_at)
    from public.stories s
    where s.id = sid
  ), false);
$$;

revoke execute on function public.can_view_story(uuid) from public, anon;
grant execute on function public.can_view_story(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 3. La política de lectura usa los valores de la fila
-- ---------------------------------------------------------------------
drop policy if exists "stories_read" on public.stories;
create policy "stories_read" on public.stories
  for select
  using (public.can_view_story_row(id, user_id, audience, expires_at));
