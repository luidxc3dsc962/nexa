-- 2026121613_broadcast_channels.sql
-- Canales de difusión.
--
-- Un canal tiene un administrador (su creador), suscriptores y publicaciones.
-- Solo el administrador publica; los suscriptores leen. Quien no está suscrito
-- puede ver el canal (nombre y descripción) para decidir si se suscribe, pero
-- no sus publicaciones.
--
-- Se añade también el aviso de publicación de canal al centro de notificaciones.

-- ---------------------------------------------------------------------------
-- 1. Tablas
-- ---------------------------------------------------------------------------
create table if not exists public.broadcast_channels (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references public.profiles(id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 60),
  description text not null default '' check (char_length(description) <= 300),
  created_at  timestamptz not null default now()
);
create index if not exists broadcast_channels_owner_idx on public.broadcast_channels (owner_id);

create table if not exists public.broadcast_subscribers (
  channel_id    uuid not null references public.broadcast_channels(id) on delete cascade,
  user_id       uuid not null references public.profiles(id) on delete cascade,
  subscribed_at timestamptz not null default now(),
  primary key (channel_id, user_id)
);
create index if not exists broadcast_subscribers_user_idx on public.broadcast_subscribers (user_id);

create table if not exists public.broadcast_posts (
  id         uuid primary key default gen_random_uuid(),
  channel_id uuid not null references public.broadcast_channels(id) on delete cascade,
  author_id  uuid not null references public.profiles(id) on delete cascade,
  body       text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists broadcast_posts_channel_idx on public.broadcast_posts (channel_id, created_at desc);

-- ---------------------------------------------------------------------------
-- 2. Funciones de apoyo (SECURITY DEFINER para no recursar en las políticas)
-- ---------------------------------------------------------------------------
create or replace function public.is_channel_owner(ch uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.broadcast_channels c
    where c.id = ch and c.owner_id = (select auth.uid())
  );
$$;

create or replace function public.is_channel_subscriber(ch uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.broadcast_subscribers s
    where s.channel_id = ch and s.user_id = (select auth.uid())
  );
$$;

create or replace function public.channel_subscriber_count(ch uuid)
returns integer language sql stable security definer set search_path = public as $$
  select count(*)::integer from public.broadcast_subscribers s where s.channel_id = ch;
$$;

revoke execute on function public.is_channel_owner(uuid) from public, anon;
revoke execute on function public.is_channel_subscriber(uuid) from public, anon;
revoke execute on function public.channel_subscriber_count(uuid) from public, anon;
grant execute on function public.is_channel_owner(uuid) to authenticated;
grant execute on function public.is_channel_subscriber(uuid) to authenticated;
grant execute on function public.channel_subscriber_count(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. RLS
-- ---------------------------------------------------------------------------
alter table public.broadcast_channels    enable row level security;
alter table public.broadcast_subscribers enable row level security;
alter table public.broadcast_posts       enable row level security;

drop policy if exists channels_read   on public.broadcast_channels;
drop policy if exists channels_insert on public.broadcast_channels;
drop policy if exists channels_update on public.broadcast_channels;
drop policy if exists channels_delete on public.broadcast_channels;

create policy channels_read on public.broadcast_channels
  for select to authenticated using (true);
create policy channels_insert on public.broadcast_channels
  for insert to authenticated with check (owner_id = (select auth.uid()));
create policy channels_update on public.broadcast_channels
  for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy channels_delete on public.broadcast_channels
  for delete to authenticated using (owner_id = (select auth.uid()));

drop policy if exists subscribers_read   on public.broadcast_subscribers;
drop policy if exists subscribers_insert on public.broadcast_subscribers;
drop policy if exists subscribers_delete on public.broadcast_subscribers;

-- Cada persona ve su propia suscripción; el total sale de channel_subscriber_count.
create policy subscribers_read on public.broadcast_subscribers
  for select to authenticated using (user_id = (select auth.uid()));
create policy subscribers_insert on public.broadcast_subscribers
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy subscribers_delete on public.broadcast_subscribers
  for delete to authenticated using (user_id = (select auth.uid()));

drop policy if exists posts_read   on public.broadcast_posts;
drop policy if exists posts_insert on public.broadcast_posts;
drop policy if exists posts_delete on public.broadcast_posts;

-- Publicaciones: solo para el administrador y para quien está suscrito.
create policy posts_read on public.broadcast_posts
  for select to authenticated
  using (public.is_channel_owner(channel_id) or public.is_channel_subscriber(channel_id));
create policy posts_insert on public.broadcast_posts
  for insert to authenticated
  with check (author_id = (select auth.uid()) and public.is_channel_owner(channel_id));
create policy posts_delete on public.broadcast_posts
  for delete to authenticated using (public.is_channel_owner(channel_id));

revoke all on public.broadcast_channels    from anon;
revoke all on public.broadcast_subscribers from anon;
revoke all on public.broadcast_posts       from anon;

grant select, insert, delete on public.broadcast_channels to authenticated;
grant update (name, description) on public.broadcast_channels to authenticated;
grant select, insert, delete on public.broadcast_subscribers to authenticated;
grant select, insert, delete on public.broadcast_posts to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Aviso de publicación nueva
-- ---------------------------------------------------------------------------
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type in ('follow', 'like', 'comment', 'message', 'group_message', 'group_added',
                  'group_call', 'channel_post'));

alter table public.notifications
  add column if not exists channel_id uuid references public.broadcast_channels(id) on delete cascade;
create index if not exists notifications_channel_idx on public.notifications (channel_id);

create or replace function public.notify_channel_post()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.notifications (user_id, actor_id, type, channel_id)
  select s.user_id, new.author_id, 'channel_post', new.channel_id
  from public.broadcast_subscribers s
  where s.channel_id = new.channel_id and s.user_id <> new.author_id;
  return new;
end $$;

drop trigger if exists on_channel_post on public.broadcast_posts;
create trigger on_channel_post after insert on public.broadcast_posts
  for each row execute function public.notify_channel_post();

-- ---------------------------------------------------------------------------
-- 5. Tiempo real
-- ---------------------------------------------------------------------------
do $$
begin
  begin
    alter publication supabase_realtime add table public.broadcast_posts;
  exception when duplicate_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.broadcast_subscribers;
  exception when duplicate_object then null;
  end;
end $$;
