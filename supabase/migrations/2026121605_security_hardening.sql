-- 2026121605_security_hardening.sql
-- Endurecimiento de permisos detectado con el asesor de seguridad de Supabase.
--
-- 1) public.rls_auto_enable() es una función SECURITY DEFINER de evento que
--    Supabase crea para activar RLS en tablas nuevas. No forma parte de la API
--    pública de la aplicación, pero tenía EXECUTE para PUBLIC/anon/authenticated,
--    por lo que cualquiera podía invocarla vía /rest/v1/rpc/rls_auto_enable.
--    Se revoca el acceso público y se deja solo al propietario y service_role.
--
-- Nota: can_view_story(uuid), can_view_story_row(...) y can_view_story_object(text)
-- son SECURITY DEFINER a propósito porque las políticas RLS las invocan en nombre
-- del usuario. Solo están concedidas a authenticated y service_role (no a anon) y
-- únicamente revelan si el propio usuario puede ver un recurso, por lo que se
-- mantienen tal cual para no romper las políticas de historias.

revoke all on function public.rls_auto_enable() from public;
revoke all on function public.rls_auto_enable() from anon;
revoke all on function public.rls_auto_enable() from authenticated;
grant execute on function public.rls_auto_enable() to service_role;

comment on function public.rls_auto_enable() is
  'Utilidad interna de Supabase (event trigger). EXECUTE restringido a service_role; no exponer por RPC.';
