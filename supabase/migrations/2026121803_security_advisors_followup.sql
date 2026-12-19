-- 2026121803_security_advisors_followup.sql
-- Cierra los avisos que quedaban en el asesor de seguridad de Supabase.
--
-- 1) Funciones de notificación SECURITY DEFINER expuestas a anon.
--    notify_* y add_conversation_owner son funciones de trigger: Postgres solo
--    comprueba EXECUTE al crear el trigger, no al dispararlo, así que revocar el
--    permiso no afecta a los triggers existentes. El cliente nunca las llama por
--    RPC. Se dejan solo para service_role, igual que notify_follow, notify_like,
--    notify_comment y notify_story_reaction, que ya estaban restringidas.
--
--    username_taken(name) NO se toca: es SECURITY DEFINER a propósito y debe
--    seguir siendo invocable sin sesión para comprobar el nombre en el registro.
--
-- 2) channel_email_outbox y turn_settings tienen RLS activo y ninguna política
--    porque son privadas por diseño: solo las lee service_role (la cola de correo
--    y las credenciales TURN). No se añaden políticas de lectura a propósito,
--    porque expondrían credenciales y correos de suscriptores. En su lugar se
--    documenta la intención con políticas restrictivas que niegan todo al cliente
--    y se revocan los permisos por si algún privilegio por defecto cambiara.

revoke all on function public.add_conversation_owner() from public;
revoke all on function public.add_conversation_owner() from anon;
revoke all on function public.add_conversation_owner() from authenticated;
grant execute on function public.add_conversation_owner() to service_role;

revoke all on function public.notify_channel_post() from public;
revoke all on function public.notify_channel_post() from anon;
revoke all on function public.notify_channel_post() from authenticated;
grant execute on function public.notify_channel_post() to service_role;

revoke all on function public.notify_direct_call() from public;
revoke all on function public.notify_direct_call() from anon;
revoke all on function public.notify_direct_call() from authenticated;
grant execute on function public.notify_direct_call() to service_role;

revoke all on function public.notify_direct_message() from public;
revoke all on function public.notify_direct_message() from anon;
revoke all on function public.notify_direct_message() from authenticated;
grant execute on function public.notify_direct_message() to service_role;

revoke all on function public.notify_group_added() from public;
revoke all on function public.notify_group_added() from anon;
revoke all on function public.notify_group_added() from authenticated;
grant execute on function public.notify_group_added() to service_role;

revoke all on function public.notify_group_call() from public;
revoke all on function public.notify_group_call() from anon;
revoke all on function public.notify_group_call() from authenticated;
grant execute on function public.notify_group_call() to service_role;

revoke all on function public.notify_group_message() from public;
revoke all on function public.notify_group_message() from anon;
revoke all on function public.notify_group_message() from authenticated;
grant execute on function public.notify_group_message() to service_role;

comment on function public.notify_direct_message() is
  'Trigger interno de notificaciones. EXECUTE restringido a service_role; no exponer por RPC.';

-- Tablas privadas: solo service_role. Se niega explícitamente el acceso al cliente.
revoke all on public.channel_email_outbox from anon;
revoke all on public.channel_email_outbox from authenticated;
revoke all on public.turn_settings from anon;
revoke all on public.turn_settings from authenticated;

drop policy if exists channel_email_outbox_no_client_access on public.channel_email_outbox;
create policy channel_email_outbox_no_client_access on public.channel_email_outbox
  as restrictive for all to anon, authenticated
  using (false) with check (false);

drop policy if exists turn_settings_no_client_access on public.turn_settings;
create policy turn_settings_no_client_access on public.turn_settings
  as restrictive for all to anon, authenticated
  using (false) with check (false);

comment on table public.channel_email_outbox is
  'Cola de correo de canales. Privada: solo service_role, sin acceso para anon ni authenticated.';
comment on table public.turn_settings is
  'Credenciales TURN del servidor. Privada: solo service_role, sin acceso para anon ni authenticated.';
