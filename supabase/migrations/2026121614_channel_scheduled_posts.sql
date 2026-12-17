-- NEXA — publicaciones programadas en los canales de difusión.
--
-- Cada publicación guarda cuándo se publica (publish_at). Mientras esa hora no
-- llega, solo la ve el administrador del canal; los suscriptores la ven cuando
-- se cumple. El aviso se crea en ese momento, no al programarla.

alter table public.broadcast_posts
  add column if not exists publish_at timestamptz not null default now();
alter table public.broadcast_posts
  add column if not exists notified_at timestamptz;

create index if not exists broadcast_posts_publish_idx
  on public.broadcast_posts (channel_id, publish_at);

-- Lectura: el administrador ve todo su canal; el suscriptor, lo ya publicado.
drop policy if exists posts_read on public.broadcast_posts;
create policy posts_read on public.broadcast_posts
  for select to authenticated
  using (
    public.is_channel_owner(channel_id)
    or (public.is_channel_subscriber(channel_id) and publish_at <= now())
  );

-- ---------------------------------------------------------------------------
-- Aviso de publicación: se crea cuando la publicación ya está visible.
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

  update public.broadcast_posts set notified_at = now() where id = p.id;
end $$;

revoke all on function public.process_channel_post(uuid) from public, anon;
grant execute on function public.process_channel_post(uuid) to authenticated, service_role;

-- Publica los avisos de las programadas que ya vencieron. La app la llama al
-- abrir los canales; no borra ni cambia publicaciones.
create or replace function public.publish_due_channel_posts()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  n integer := 0;
  r record;
begin
  for r in
    select id from public.broadcast_posts
    where notified_at is null and publish_at <= now()
    order by publish_at
    limit 200
  loop
    perform public.process_channel_post(r.id);
    n := n + 1;
  end loop;
  return n;
end $$;

revoke all on function public.publish_due_channel_posts() from public, anon;
grant execute on function public.publish_due_channel_posts() to authenticated, service_role;

create or replace function public.notify_channel_post()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.process_channel_post(new.id);
  return new;
end $$;

drop trigger if exists on_channel_post on public.broadcast_posts;
create trigger on_channel_post after insert on public.broadcast_posts
  for each row execute function public.notify_channel_post();
