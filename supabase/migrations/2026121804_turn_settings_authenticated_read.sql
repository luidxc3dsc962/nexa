-- 2026121804_turn_settings_authenticated_read.sql
-- Permite que los usuarios autenticados lean public.turn_settings.
--
-- AVISO DE SEGURIDAD: la tabla guarda key_id y api_token, las credenciales del
-- servicio TURN de Cloudflare. Al conceder lectura a authenticated, cualquier
-- usuario con sesión puede leer el api_token y usarlo con la cuenta TURN del
-- proyecto (consumo y posible abuso a cargo del dueño). Se aplica a petición
-- explícita del dueño del proyecto.
--
-- Las escrituras siguen cerradas: solo service_role puede modificar la fila.

-- Quita la política restrictiva total de la migración anterior y las variantes
-- previas, para que la lectura nueva no quede bloqueada por un AND restrictivo.
drop policy if exists turn_settings_no_client_access on public.turn_settings;
drop policy if exists turn_settings_read_authenticated on public.turn_settings;
drop policy if exists turn_settings_no_client_insert on public.turn_settings;
drop policy if exists turn_settings_no_client_update on public.turn_settings;
drop policy if exists turn_settings_no_client_delete on public.turn_settings;

revoke all on public.turn_settings from anon;
grant select on public.turn_settings to authenticated;

create policy turn_settings_read_authenticated on public.turn_settings
  for select to authenticated
  using (true);

create policy turn_settings_no_client_insert on public.turn_settings
  as restrictive for insert to anon, authenticated
  with check (false);

create policy turn_settings_no_client_update on public.turn_settings
  as restrictive for update to anon, authenticated
  using (false) with check (false);

create policy turn_settings_no_client_delete on public.turn_settings
  as restrictive for delete to anon, authenticated
  using (false);

comment on table public.turn_settings is
  'Credenciales TURN del servidor. Lectura para authenticated (incluye api_token), escritura solo service_role.';
