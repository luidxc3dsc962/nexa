-- =====================================================================
-- NEXA · esquema de base de datos para Supabase
-- Ejecuta este archivo completo en: Supabase → SQL Editor → New query.
-- Se puede volver a ejecutar sin perder datos.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- Tablas
-- ---------------------------------------------------------------------
create table if not exists public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  username    text not null unique check (username ~ '^[a-z0-9._]{3,24}$'),
  full_name   text not null default '' check (char_length(full_name) <= 60),
  bio         text not null default '' check (char_length(bio) <= 300),
  avatar_url  text not null default '',
  song_title  text not null default '' check (char_length(song_title) <= 100),
  song_artist text not null default '' check (char_length(song_artist) <= 100),
  song_url    text not null default '',
  created_at  timestamptz not null default now()
);

create table if not exists public.follows (
  follower_id  uuid not null,
  following_id uuid not null,
  created_at   timestamptz not null default now(),
  primary key (follower_id, following_id),
  constraint follows_follower_id_fkey  foreign key (follower_id)  references public.profiles(id) on delete cascade,
  constraint follows_following_id_fkey foreign key (following_id) references public.profiles(id) on delete cascade,
  constraint follows_not_self check (follower_id <> following_id)
);
create index if not exists follows_following_idx on public.follows (following_id);

create table if not exists public.posts (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles(id) on delete cascade,
  media_url  text not null,
  media_type text not null check (media_type in ('image', 'video')),
  is_reel    boolean not null default false,
  caption    text not null default '' check (char_length(caption) <= 2200),
  created_at timestamptz not null default now()
);
create index if not exists posts_user_idx    on public.posts (user_id, created_at desc);
create index if not exists posts_created_idx on public.posts (created_at desc);
create index if not exists posts_video_idx   on public.posts (created_at desc) where media_type = 'video';

create table if not exists public.likes (
  user_id    uuid not null references public.profiles(id) on delete cascade,
  post_id    uuid not null references public.posts(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, post_id)
);
create index if not exists likes_post_idx on public.likes (post_id);

create table if not exists public.comments (
  id         uuid primary key default gen_random_uuid(),
  post_id    uuid not null references public.posts(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  body       text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now()
);
create index if not exists comments_post_idx on public.comments (post_id, created_at);

create table if not exists public.stories (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles(id) on delete cascade,
  media_url  text not null,
  media_type text not null check (media_type in ('image', 'video')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours')
);
create index if not exists stories_user_idx on public.stories (user_id, expires_at);

create table if not exists public.messages (
  id          uuid primary key default gen_random_uuid(),
  sender_id   uuid not null,
  receiver_id uuid not null,
  body        text not null check (char_length(body) between 1 and 2000),
  created_at  timestamptz not null default now(),
  read_at     timestamptz,
  constraint messages_sender_id_fkey   foreign key (sender_id)   references public.profiles(id) on delete cascade,
  constraint messages_receiver_id_fkey foreign key (receiver_id) references public.profiles(id) on delete cascade,
  constraint messages_not_self check (sender_id <> receiver_id)
);
create index if not exists messages_pair_idx   on public.messages (sender_id, receiver_id, created_at);
create index if not exists messages_unread_idx on public.messages (receiver_id) where read_at is null;

create table if not exists public.notifications (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null,
  actor_id   uuid not null,
  type       text not null check (type in ('follow', 'like', 'comment')),
  post_id    uuid references public.posts(id) on delete cascade,
  read       boolean not null default false,
  created_at timestamptz not null default now(),
  constraint notifications_user_id_fkey  foreign key (user_id)  references public.profiles(id) on delete cascade,
  constraint notifications_actor_id_fkey foreign key (actor_id) references public.profiles(id) on delete cascade
);
create index if not exists notifications_user_idx on public.notifications (user_id, created_at desc);

-- ---------------------------------------------------------------------
-- Perfil automático al registrarse
-- ---------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  uname text := lower(coalesce(new.raw_user_meta_data ->> 'username', ''));
begin
  if uname !~ '^[a-z0-9._]{3,24}$' or exists (select 1 from public.profiles where username = uname) then
    uname := 'user_' || substr(replace(new.id::text, '-', ''), 1, 10);
  end if;
  insert into public.profiles (id, username) values (new.id, uname);
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------
-- Notificaciones automáticas
-- ---------------------------------------------------------------------
create or replace function public.notify_follow()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.notifications (user_id, actor_id, type) values (new.following_id, new.follower_id, 'follow');
  return new;
end $$;

create or replace function public.notify_like()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.notifications (user_id, actor_id, type, post_id)
  select p.user_id, new.user_id, 'like', new.post_id
  from public.posts p where p.id = new.post_id and p.user_id <> new.user_id;
  return new;
end $$;

create or replace function public.notify_comment()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.notifications (user_id, actor_id, type, post_id)
  select p.user_id, new.user_id, 'comment', new.post_id
  from public.posts p where p.id = new.post_id and p.user_id <> new.user_id;
  return new;
end $$;

drop trigger if exists on_follow  on public.follows;
drop trigger if exists on_like    on public.likes;
drop trigger if exists on_comment on public.comments;
create trigger on_follow  after insert on public.follows  for each row execute function public.notify_follow();
create trigger on_like    after insert on public.likes    for each row execute function public.notify_like();
create trigger on_comment after insert on public.comments for each row execute function public.notify_comment();

-- ---------------------------------------------------------------------
-- Seguridad (Row Level Security)
-- ---------------------------------------------------------------------
alter table public.profiles      enable row level security;
alter table public.follows       enable row level security;
alter table public.posts         enable row level security;
alter table public.likes         enable row level security;
alter table public.comments      enable row level security;
alter table public.stories       enable row level security;
alter table public.messages      enable row level security;
alter table public.notifications enable row level security;

-- Perfiles
drop policy if exists "profiles_read"   on public.profiles;
drop policy if exists "profiles_update" on public.profiles;
create policy "profiles_read"   on public.profiles for select to authenticated using (true);
create policy "profiles_update" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- Seguidores
drop policy if exists "follows_read"   on public.follows;
drop policy if exists "follows_insert" on public.follows;
drop policy if exists "follows_delete" on public.follows;
create policy "follows_read"   on public.follows for select to authenticated using (true);
create policy "follows_insert" on public.follows for insert to authenticated with check (follower_id = (select auth.uid()));
create policy "follows_delete" on public.follows for delete to authenticated using (follower_id = (select auth.uid()));

-- Publicaciones
drop policy if exists "posts_read"   on public.posts;
drop policy if exists "posts_insert" on public.posts;
drop policy if exists "posts_update" on public.posts;
drop policy if exists "posts_delete" on public.posts;
create policy "posts_read"   on public.posts for select to authenticated using (true);
create policy "posts_insert" on public.posts for insert to authenticated with check (user_id = (select auth.uid()));
create policy "posts_update" on public.posts for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "posts_delete" on public.posts for delete to authenticated using (user_id = (select auth.uid()));

-- Me gusta
drop policy if exists "likes_read"   on public.likes;
drop policy if exists "likes_insert" on public.likes;
drop policy if exists "likes_delete" on public.likes;
create policy "likes_read"   on public.likes for select to authenticated using (true);
create policy "likes_insert" on public.likes for insert to authenticated with check (user_id = (select auth.uid()));
create policy "likes_delete" on public.likes for delete to authenticated using (user_id = (select auth.uid()));

-- Comentarios (los borra su autor o el dueño de la publicación)
drop policy if exists "comments_read"   on public.comments;
drop policy if exists "comments_insert" on public.comments;
drop policy if exists "comments_delete" on public.comments;
create policy "comments_read"   on public.comments for select to authenticated using (true);
create policy "comments_insert" on public.comments for insert to authenticated with check (user_id = (select auth.uid()));
create policy "comments_delete" on public.comments for delete to authenticated using (
  user_id = (select auth.uid())
  or exists (select 1 from public.posts p where p.id = post_id and p.user_id = (select auth.uid()))
);

-- Historias (solo visibles mientras no han caducado)
drop policy if exists "stories_read"   on public.stories;
drop policy if exists "stories_insert" on public.stories;
drop policy if exists "stories_delete" on public.stories;
create policy "stories_read"   on public.stories for select to authenticated using (expires_at > now() or user_id = (select auth.uid()));
create policy "stories_insert" on public.stories for insert to authenticated with check (user_id = (select auth.uid()));
create policy "stories_delete" on public.stories for delete to authenticated using (user_id = (select auth.uid()));

-- Mensajes privados: solo emisor y receptor
drop policy if exists "messages_read"   on public.messages;
drop policy if exists "messages_insert" on public.messages;
drop policy if exists "messages_update" on public.messages;
create policy "messages_read"   on public.messages for select to authenticated
  using ((select auth.uid()) in (sender_id, receiver_id));
create policy "messages_insert" on public.messages for insert to authenticated
  with check (sender_id = (select auth.uid()));
create policy "messages_update" on public.messages for update to authenticated
  using (receiver_id = (select auth.uid())) with check (receiver_id = (select auth.uid()));

-- Notificaciones: solo el destinatario (se crean con los triggers)
drop policy if exists "notifications_read"   on public.notifications;
drop policy if exists "notifications_update" on public.notifications;
create policy "notifications_read"   on public.notifications for select to authenticated using (user_id = (select auth.uid()));
create policy "notifications_update" on public.notifications for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Limitar qué columnas se pueden modificar
revoke update on public.profiles      from anon, authenticated;
revoke update on public.posts         from anon, authenticated;
revoke update on public.messages      from anon, authenticated;
revoke update on public.notifications from anon, authenticated;
grant update (username, full_name, bio, avatar_url, song_title, song_artist, song_url) on public.profiles to authenticated;
grant update (caption) on public.posts to authenticated;
grant update (read_at) on public.messages to authenticated;
grant update (read)    on public.notifications to authenticated;

-- ---------------------------------------------------------------------
-- Mensajes en tiempo real
-- ---------------------------------------------------------------------
do $$
begin
  alter publication supabase_realtime add table public.messages;
exception when duplicate_object then null;
end $$;

-- ---------------------------------------------------------------------
-- Almacenamiento de fotos, videos y música
-- Cada usuario solo puede subir dentro de su carpeta: media/<su-id>/...
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit)
values ('media', 'media', true, 52428800)
on conflict (id) do update set public = true, file_size_limit = 52428800;

drop policy if exists "media_read"   on storage.objects;
drop policy if exists "media_insert" on storage.objects;
drop policy if exists "media_delete" on storage.objects;
create policy "media_read" on storage.objects for select using (bucket_id = 'media');
create policy "media_insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "media_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ---------------------------------------------------------------------
-- Las funciones de los triggers no deben poder llamarse desde la API
-- ---------------------------------------------------------------------
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.notify_follow()   from public, anon, authenticated;
revoke execute on function public.notify_like()     from public, anon, authenticated;
revoke execute on function public.notify_comment()  from public, anon, authenticated;
