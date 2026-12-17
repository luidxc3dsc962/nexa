-- NEXA — aviso por correo a los suscriptores de un canal.
--
-- Cada publicación visible deja una fila por suscriptor en una cola privada
-- (channel_email_outbox). La cola no es accesible desde el cliente: solo el
-- service_role la lee. La función de Edge `channel-email` toma las filas que ya
-- tocan, resuelve el correo con la API de administración y lo envía con el
-- proveedor configurado (Resend), marcando el resultado en la misma fila.
--
-- Las programadas guardan send_after con su hora de publicación, así que su
-- correo no sale antes de tiempo.

create table if not exists public.channel_email_outbox (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.broadcast_posts(id) on delete cascade,
  channel_id uuid not null references public.broadcast_channels(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  send_after timestamptz not null default now(),
  created_at timestamptz not null default now(),
  attempts integer not null default 0,
  sent_at timestamptz,
  last_error text,
  unique (post_id, user_id)
);

create index if not exists channel_email_outbox_due_idx
  on public.channel_email_outbox (send_after)
  where sent_at is null;

alter table public.channel_email_outbox enable row level security;

revoke all on public.channel_email_outbox from public, anon, authenticated;
grant all on public.channel_email_outbox to service_role;

-- ---------------------------------------------------------------------------
-- La publicación visible también encola el correo de cada suscriptor.
-- ---------------------------------------------------------------------------
create or replace function public.process_channel_post(p_post uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  p public.broadcast_posts;
begin
  select * into p from public.broadcast_posts where id = p_post;
  if p.id is null then return; end if;
  if p.notified_at is not null then return; end if;
  if p.publish_at > now() then return; end if;

  insert into public.notifications (user_id, actor_id, type, channel_id)
  select s.user_id, p.author_id, 'channel_post', p.channel_id
  from public.broadcast_subscribers s
  where s.channel_id = p.channel_id and s.user_id <> p.author_id;

  insert into public.channel_email_outbox (post_id, channel_id, user_id, send_after)
  select p.id, p.channel_id, s.user_id, greatest(p.publish_at, now())
  from public.broadcast_subscribers s
  where s.channel_id = p.channel_id and s.user_id <> p.author_id
  on conflict (post_id, user_id) do nothing;

  update public.broadcast_posts set notified_at = now() where id = p.id;
end $$;
