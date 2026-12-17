-- =====================================================================
-- NEXA · Migración 2026-12-16 · Historias, audiencias, Cerca de amigos,
-- música y destacados.
-- No borra datos: solo añade tablas, columnas, índices y políticas.
-- =====================================================================
create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- 1. Cerca de amigos (lista privada de cada usuario)
-- ---------------------------------------------------------------------
create table if not exists public.close_friends (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null references public.profiles(id) on delete cascade,
  friend_id  uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint close_friends_unique unique (owner_id, friend_id),
  constraint close_friends_not_self check (owner_id <> friend_id)
);
create index if not exists close_friends_owner_idx  on public.close_friends (owner_id);
create index if not exists close_friends_friend_idx on public.close_friends (friend_id);

-- ---------------------------------------------------------------------
-- 2. Historias: audiencia, capas del editor, música y almacenamiento
-- ---------------------------------------------------------------------
alter table public.stories add column if not exists audience text not null default 'public';
alter table public.stories add column if not exists overlays jsonb not null default '[]'::jsonb;
alter table public.stories add column if not exists music jsonb;
alter table public.stories add column if not exists storage_path text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'stories_audience_check') then
    alter table public.stories add constraint stories_audience_check
      check (audience in ('public', 'followers', 'close_friends', 'custom'));
  end if;
end $$;

create index if not exists stories_audience_idx on public.stories (user_id, audience);

create table if not exists public.story_audience (
  story_id   uuid not null references public.stories(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (story_id, user_id)
);
create index if not exists story_audience_user_idx on public.story_audience (user_id);

-- ---------------------------------------------------------------------
-- 3. Tablas de vistas, reacciones, destacados y catálogo de música
-- ---------------------------------------------------------------------
create table if not exists public.story_views (
  id         uuid primary key default gen_random_uuid(),
  story_id   uuid not null references public.stories(id) on delete cascade,
  viewer_id  uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint story_views_unique unique (story_id, viewer_id)
);
create index if not exists story_views_story_idx on public.story_views (story_id);

create table if not exists public.story_reactions (
  id         uuid primary key default gen_random_uuid(),
  story_id   uuid not null references public.stories(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  emoji      text not null default '❤️',
  created_at timestamptz not null default now(),
  constraint story_reactions_unique unique (story_id, user_id)
);
create index if not exists story_reactions_story_idx on public.story_reactions (story_id);

create table if not exists public.story_highlights (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references public.profiles(id) on delete cascade,
  title          text not null default '',
  cover_story_id uuid references public.stories(id) on delete set null,
  position       int not null default 0,
  created_at     timestamptz not null default now(),
  constraint story_highlights_title_check check (char_length(title) <= 40)
);
create index if not exists story_highlights_user_idx on public.story_highlights (user_id, position);

create table if not exists public.highlight_items (
  id           uuid primary key default gen_random_uuid(),
  highlight_id uuid not null references public.story_highlights(id) on delete cascade,
  story_id     uuid not null references public.stories(id) on delete cascade,
  position     int not null default 0,
  created_at   timestamptz not null default now(),
  constraint highlight_items_unique unique (highlight_id, story_id)
);
create index if not exists highlight_items_highlight_idx on public.highlight_items (highlight_id, position);
create index if not exists highlight_items_story_idx     on public.highlight_items (story_id);

create table if not exists public.music_catalog (
  id                uuid primary key default gen_random_uuid(),
  provider          text not null default 'nexa',
  provider_track_id text not null,
  title             text not null,
  artist            text not null,
  artwork_url       text not null default '',
  preview_url       text not null default '',
  start_seconds     int not null default 0,
  duration_seconds  int,
  license           text not null default '',
  territories       text[] not null default '{}',
  lyrics            text,
  genre             text not null default '',
  mood              text not null default '',
  created_at        timestamptz not null default now(),
  constraint music_catalog_unique unique (provider, provider_track_id)
);
create index if not exists music_catalog_search_idx on public.music_catalog (genre, mood);

-- ---------------------------------------------------------------------
-- 4. Comprobación de acceso a historias (servidor)
--    SECURITY DEFINER para consultar close_friends sin exponer la lista
--    ni entrar en recursión de RLS.
-- ---------------------------------------------------------------------
create or replace function public.can_view_story(sid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.stories s
    where s.id = sid
      and (
        s.user_id = (select auth.uid())
        or s.expires_at > now()
        or exists (select 1 from public.highlight_items hi where hi.story_id = s.id)
      )
      and (
        s.user_id = (select auth.uid())
        or s.audience = 'public'
        or (s.audience = 'followers' and exists (
          select 1 from public.follows f
          where f.follower_id = (select auth.uid()) and f.following_id = s.user_id))
        or (s.audience = 'close_friends' and exists (
          select 1 from public.close_friends cf
          where cf.owner_id = s.user_id and cf.friend_id = (select auth.uid())))
        or (s.audience = 'custom' and exists (
          select 1 from public.story_audience sa
          where sa.story_id = s.id and sa.user_id = (select auth.uid())))
      )
  );
$$;

revoke execute on function public.can_view_story(uuid) from public, anon;
grant execute on function public.can_view_story(uuid) to authenticated;

create or replace function public.can_view_story_object(obj_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  sid uuid;
begin
  begin
    sid := (storage.foldername(obj_name))[1]::uuid;
  exception when others then
    return false;
  end;
  return public.can_view_story(sid);
end $$;

revoke execute on function public.can_view_story_object(text) from public, anon;
grant execute on function public.can_view_story_object(text) to authenticated;

-- ---------------------------------------------------------------------
-- 5. Políticas RLS
-- ---------------------------------------------------------------------
alter table public.close_friends      enable row level security;
alter table public.story_audience     enable row level security;
alter table public.story_views        enable row level security;
alter table public.story_reactions    enable row level security;
alter table public.story_highlights   enable row level security;
alter table public.highlight_items    enable row level security;
alter table public.music_catalog      enable row level security;

-- Cerca de amigos: solo el dueño ve y gestiona su lista.
drop policy if exists "close_friends_select_own" on public.close_friends;
drop policy if exists "close_friends_insert_own" on public.close_friends;
drop policy if exists "close_friends_delete_own" on public.close_friends;
create policy "close_friends_select_own" on public.close_friends
  for select to authenticated using (owner_id = (select auth.uid()));
create policy "close_friends_insert_own" on public.close_friends
  for insert to authenticated with check (
    owner_id = (select auth.uid()) and friend_id <> (select auth.uid())
  );
create policy "close_friends_delete_own" on public.close_friends
  for delete to authenticated using (owner_id = (select auth.uid()));

-- Audiencia personalizada.
drop policy if exists "story_audience_select" on public.story_audience;
drop policy if exists "story_audience_insert" on public.story_audience;
drop policy if exists "story_audience_delete" on public.story_audience;
create policy "story_audience_select" on public.story_audience
  for select to authenticated using (
    user_id = (select auth.uid())
    or exists (select 1 from public.stories s where s.id = story_id and s.user_id = (select auth.uid()))
  );
create policy "story_audience_insert" on public.story_audience
  for insert to authenticated with check (
    exists (select 1 from public.stories s where s.id = story_id and s.user_id = (select auth.uid()))
  );
create policy "story_audience_delete" on public.story_audience
  for delete to authenticated using (
    exists (select 1 from public.stories s where s.id = story_id and s.user_id = (select auth.uid()))
  );

-- Historias: cada fila se filtra por su audiencia. Las historias antiguas
-- (audience = 'public') siguen visibles igual que antes.
drop policy if exists "stories_read" on public.stories;
create policy "stories_read" on public.stories
  for select to authenticated using (public.can_view_story(id));

drop policy if exists "stories_update" on public.stories;
create policy "stories_update" on public.stories
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Vistas.
drop policy if exists "story_views_select" on public.story_views;
drop policy if exists "story_views_insert" on public.story_views;
create policy "story_views_select" on public.story_views
  for select to authenticated using (
    viewer_id = (select auth.uid())
    or exists (select 1 from public.stories s where s.id = story_id and s.user_id = (select auth.uid()))
  );
create policy "story_views_insert" on public.story_views
  for insert to authenticated with check (
    viewer_id = (select auth.uid()) and public.can_view_story(story_id)
  );

-- Reacciones.
drop policy if exists "story_reactions_select" on public.story_reactions;
drop policy if exists "story_reactions_insert" on public.story_reactions;
drop policy if exists "story_reactions_update" on public.story_reactions;
drop policy if exists "story_reactions_delete" on public.story_reactions;
create policy "story_reactions_select" on public.story_reactions
  for select to authenticated using (
    user_id = (select auth.uid())
    or exists (select 1 from public.stories s where s.id = story_id and s.user_id = (select auth.uid()))
  );
create policy "story_reactions_insert" on public.story_reactions
  for insert to authenticated with check (
    user_id = (select auth.uid()) and public.can_view_story(story_id)
  );
create policy "story_reactions_update" on public.story_reactions
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "story_reactions_delete" on public.story_reactions
  for delete to authenticated using (user_id = (select auth.uid()));

-- Destacados.
drop policy if exists "story_highlights_select" on public.story_highlights;
drop policy if exists "story_highlights_insert" on public.story_highlights;
drop policy if exists "story_highlights_update" on public.story_highlights;
drop policy if exists "story_highlights_delete" on public.story_highlights;
drop policy if exists "highlight_items_select"  on public.highlight_items;
drop policy if exists "highlight_items_insert"  on public.highlight_items;
drop policy if exists "highlight_items_delete"  on public.highlight_items;

create policy "story_highlights_select" on public.story_highlights
  for select to authenticated using (true);
create policy "story_highlights_insert" on public.story_highlights
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "story_highlights_update" on public.story_highlights
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "story_highlights_delete" on public.story_highlights
  for delete to authenticated using (user_id = (select auth.uid()));

-- Solo se ven los elementos cuya historia el usuario puede ver: un
-- destacado nunca hace público un contenido de Cerca de amigos.
create policy "highlight_items_select" on public.highlight_items
  for select to authenticated using (public.can_view_story(story_id));
create policy "highlight_items_insert" on public.highlight_items
  for insert to authenticated with check (
    exists (select 1 from public.story_highlights h
            where h.id = highlight_id and h.user_id = (select auth.uid()))
    and exists (select 1 from public.stories s
                where s.id = story_id and s.user_id = (select auth.uid()))
  );
create policy "highlight_items_delete" on public.highlight_items
  for delete to authenticated using (
    exists (select 1 from public.story_highlights h
            where h.id = highlight_id and h.user_id = (select auth.uid()))
  );

-- Catálogo de música: lectura para usuarios con sesión.
drop policy if exists "music_catalog_read" on public.music_catalog;
create policy "music_catalog_read" on public.music_catalog
  for select to authenticated using (true);

grant select, insert, delete on public.close_friends to authenticated;
grant select, insert, delete on public.story_audience to authenticated;
grant select, insert on public.story_views to authenticated;
grant select, insert, update, delete on public.story_reactions to authenticated;
grant select, insert, update, delete on public.story_highlights to authenticated;
grant select, insert, delete on public.highlight_items to authenticated;
grant select on public.music_catalog to authenticated;

-- ---------------------------------------------------------------------
-- 6. Notificaciones de historias
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'notifications_type_check') then
    alter table public.notifications drop constraint notifications_type_check;
  end if;
  alter table public.notifications add constraint notifications_type_check
    check (type in ('follow', 'like', 'comment', 'story_reaction', 'story_reply', 'mention', 'story_view'));
end $$;

create or replace function public.notify_story_reaction()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.notifications (user_id, actor_id, type)
  select s.user_id, new.user_id, 'story_reaction'
  from public.stories s
  where s.id = new.story_id and s.user_id <> new.user_id;
  return new;
end $$;

drop trigger if exists on_story_reaction on public.story_reactions;
create trigger on_story_reaction
  after insert on public.story_reactions
  for each row execute function public.notify_story_reaction();

revoke execute on function public.notify_story_reaction() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 7. Almacenamiento privado para historias restringidas
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit)
values ('stories', 'stories', false, 52428800)
on conflict (id) do update set public = false;

drop policy if exists "stories_media_read"   on storage.objects;
drop policy if exists "stories_media_insert" on storage.objects;
drop policy if exists "stories_media_delete" on storage.objects;

create policy "stories_media_read" on storage.objects for select to authenticated
  using (bucket_id = 'stories' and public.can_view_story_object(name));

create policy "stories_media_insert" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'stories'
    and exists (
      select 1 from public.stories s
      where s.id::text = (storage.foldername(name))[1] and s.user_id = (select auth.uid())
    )
  );

create policy "stories_media_delete" on storage.objects for delete to authenticated
  using (
    bucket_id = 'stories'
    and exists (
      select 1 from public.stories s
      where s.id::text = (storage.foldername(name))[1] and s.user_id = (select auth.uid())
    )
  );

-- ---------------------------------------------------------------------
-- 8. Limpieza de historias caducadas (fuera de destacados)
-- ---------------------------------------------------------------------
create or replace function public.purge_expired_stories(keep_days int default 30)
returns int language plpgsql security definer set search_path = public as $$
declare
  removed int;
begin
  with dead as (
    delete from public.stories s
    where s.expires_at < now() - make_interval(days => keep_days)
      and not exists (select 1 from public.highlight_items hi where hi.story_id = s.id)
    returning s.id
  )
  select count(*) into removed from dead;
  return removed;
end $$;

revoke execute on function public.purge_expired_stories(int) from public, anon, authenticated;
