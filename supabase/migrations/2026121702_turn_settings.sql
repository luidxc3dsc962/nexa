-- NEXA — claves de TURN en una tabla privada.
--
-- La función turn-credentials usa primero sus secretos TURN_KEY_ID y
-- TURN_KEY_API_TOKEN. Si no existen, lee esta tabla con el rol de servicio.
-- No tiene políticas RLS y no se concede nada a anon ni a authenticated, así
-- que ningún cliente puede leer las claves; solo la función con la clave de
-- servicio y el panel de Supabase.
create table if not exists public.turn_settings (
  id int primary key default 1 check (id = 1),
  key_id text not null,
  api_token text not null,
  updated_at timestamptz not null default now()
);

alter table public.turn_settings enable row level security;

revoke all on public.turn_settings from anon, authenticated;

comment on table public.turn_settings is
  'Claves de Cloudflare Realtime TURN usadas por la función turn-credentials. Solo rol de servicio.';
