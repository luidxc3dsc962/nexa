-- 2026121607_group_chats.sql
-- Base de los chats de grupo.
--
-- Modelo actual: mensajes 1:1 en public.messages (sender_id, receiver_id).
-- Se añade el grupo sin tocar los mensajes directos existentes:
--   * public.conversations: el grupo (título, creador).
--   * public.conversation_members: quién está en el grupo y con qué rol.
--   * public.messages.conversation_id: un mensaje pertenece a un grupo cuando
--     tiene conversation_id y receiver_id nulo. Los mensajes 1:1 siguen igual.
--
-- No se borra ni se reescribe ningún dato: las filas actuales de messages
-- mantienen receiver_id y quedan con conversation_id nulo.

-- ---------------------------------------------------------------------------
-- 1. Tablas
-- ---------------------------------------------------------------------------
create table if not exists public.conversations (
  id         uuid primary key default gen_random_uuid(),
  kind       text not null default 'group' check (kind in ('group')),
  title      text not null check (char_length(title) between 1 and 80),
  created_by uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.conversation_members (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id         uuid not null references public.profiles(id) on delete cascade,
  role            text not null default 'member' check (role in ('owner', 'member')),
  joined_at       timestamptz not null default now(),
  primary key (conversation_id, user_id)
);
create index if not exists conversation_members_user_idx on public.conversation_members (user_id);

alter table public.messages
  add column if not exists conversation_id uuid references public.conversations(id) on delete cascade;

alter table public.messages alter column receiver_id drop not null;

alter table public.messages drop constraint if exists messages_target_chk;
alter table public.messages add constraint messages_target_chk check (
  (conversation_id is null and receiver_id is not null)
  or (conversation_id is not null and receiver_id is null)
);

create index if not exists messages_conversation_idx on public.messages (conversation_id, created_at);

-- ---------------------------------------------------------------------------
-- 2. Funciones de apoyo (SECURITY DEFINER para no recursar en las políticas)
-- ---------------------------------------------------------------------------
create or replace function public.is_conversation_member(conv uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.conversation_members m
    where m.conversation_id = conv and m.user_id = (select auth.uid())
  );
$$;

create or replace function public.is_conversation_owner(conv uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.conversation_members m
    where m.conversation_id = conv and m.user_id = (select auth.uid()) and m.role = 'owner'
  );
$$;

revoke execute on function public.is_conversation_member(uuid) from public, anon;
revoke execute on function public.is_conversation_owner(uuid) from public, anon;
grant execute on function public.is_conversation_member(uuid) to authenticated;
grant execute on function public.is_conversation_owner(uuid) to authenticated;

-- El creador entra automáticamente como propietario del grupo.
create or replace function public.add_conversation_owner()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.conversation_members (conversation_id, user_id, role)
  values (new.id, new.created_by, 'owner')
  on conflict do nothing;
  return new;
end;
$$;

drop trigger if exists conversations_add_owner on public.conversations;
create trigger conversations_add_owner
  after insert on public.conversations
  for each row execute function public.add_conversation_owner();

-- ---------------------------------------------------------------------------
-- 3. RLS
-- ---------------------------------------------------------------------------
alter table public.conversations        enable row level security;
alter table public.conversation_members enable row level security;

drop policy if exists conversations_read   on public.conversations;
drop policy if exists conversations_insert on public.conversations;
drop policy if exists conversations_update on public.conversations;
drop policy if exists conversations_delete on public.conversations;

create policy conversations_read on public.conversations
  for select to authenticated using (public.is_conversation_member(id));
create policy conversations_insert on public.conversations
  for insert to authenticated with check (created_by = (select auth.uid()));
create policy conversations_update on public.conversations
  for update to authenticated
  using (public.is_conversation_owner(id)) with check (public.is_conversation_owner(id));
create policy conversations_delete on public.conversations
  for delete to authenticated using (public.is_conversation_owner(id));

drop policy if exists conversation_members_read   on public.conversation_members;
drop policy if exists conversation_members_insert on public.conversation_members;
drop policy if exists conversation_members_delete on public.conversation_members;

create policy conversation_members_read on public.conversation_members
  for select to authenticated using (public.is_conversation_member(conversation_id));
create policy conversation_members_insert on public.conversation_members
  for insert to authenticated with check (public.is_conversation_owner(conversation_id));
create policy conversation_members_delete on public.conversation_members
  for delete to authenticated
  using (user_id = (select auth.uid()) or public.is_conversation_owner(conversation_id));

-- Mensajes: se suman los grupos sin cambiar el comportamiento 1:1.
drop policy if exists messages_read   on public.messages;
drop policy if exists messages_insert on public.messages;
drop policy if exists messages_update on public.messages;

create policy messages_read on public.messages
  for select to authenticated
  using (
    (select auth.uid()) in (sender_id, receiver_id)
    or (conversation_id is not null and public.is_conversation_member(conversation_id))
  );

create policy messages_insert on public.messages
  for insert to authenticated
  with check (
    sender_id = (select auth.uid())
    and (
      (conversation_id is null and receiver_id is not null)
      or (conversation_id is not null and public.is_conversation_member(conversation_id))
    )
  );

create policy messages_update on public.messages
  for update to authenticated
  using (
    receiver_id = (select auth.uid())
    or (conversation_id is not null and public.is_conversation_member(conversation_id))
  )
  with check (
    receiver_id = (select auth.uid())
    or (conversation_id is not null and public.is_conversation_member(conversation_id))
  );

-- ---------------------------------------------------------------------------
-- 4. Permisos de tabla
-- ---------------------------------------------------------------------------
revoke all on public.conversations        from anon;
revoke all on public.conversation_members from anon;

grant select, insert, delete on public.conversations to authenticated;
grant update (title) on public.conversations to authenticated;
grant select, insert, delete on public.conversation_members to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Tiempo real (la app lo usará al montar la interfaz de grupos)
-- ---------------------------------------------------------------------------
do $$
begin
  begin
    alter publication supabase_realtime add table public.conversations;
  exception when duplicate_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.conversation_members;
  exception when duplicate_object then null;
  end;
end $$;
