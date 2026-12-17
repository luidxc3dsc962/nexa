-- 2026121612_notifications_center_calls.sql
-- Centro de notificaciones unificado y base de las llamadas de grupo.
--
-- 1. notifications admite los tipos nuevos (mensaje directo, mensaje de grupo,
--    alta en un grupo y llamada de grupo) y guarda la conversación a la que
--    apunta el aviso.
-- 2. Disparadores que crean esos avisos al recibir un mensaje, al entrar en un
--    grupo y al iniciar una llamada. Los avisos existentes (follow, like,
--    comment) siguen igual.
-- 3. group_calls y group_call_signals: la sesión de llamada y el intercambio de
--    ofertas, respuestas y candidatos ICE. Solo los miembros del grupo pueden
--    leer y escribir sus señales, para que el audio y el video no se filtren.
--
-- No se borra ni se reescribe ningún dato existente.

-- ---------------------------------------------------------------------------
-- 1. Notificaciones: tipos nuevos y conversación
-- ---------------------------------------------------------------------------
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type in ('follow', 'like', 'comment', 'message', 'group_message', 'group_added', 'group_call'));

alter table public.notifications
  add column if not exists conversation_id uuid references public.conversations(id) on delete cascade;
create index if not exists notifications_conversation_idx on public.notifications (conversation_id);

-- ---------------------------------------------------------------------------
-- 2. Disparadores de avisos
-- ---------------------------------------------------------------------------
create or replace function public.notify_direct_message()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.notifications (user_id, actor_id, type)
  values (new.receiver_id, new.sender_id, 'message');
  return new;
end $$;

create or replace function public.notify_group_message()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.notifications (user_id, actor_id, type, conversation_id)
  select m.user_id, new.sender_id, 'group_message', new.conversation_id
  from public.conversation_members m
  where m.conversation_id = new.conversation_id and m.user_id <> new.sender_id;
  return new;
end $$;

create or replace function public.notify_group_added()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.notifications (user_id, actor_id, type, conversation_id)
  select new.user_id, c.created_by, 'group_added', new.conversation_id
  from public.conversations c
  where c.id = new.conversation_id and c.created_by <> new.user_id;
  return new;
end $$;

drop trigger if exists on_message_direct on public.messages;
drop trigger if exists on_message_group  on public.messages;
create trigger on_message_direct after insert on public.messages
  for each row when (new.conversation_id is null)
  execute function public.notify_direct_message();
create trigger on_message_group after insert on public.messages
  for each row when (new.conversation_id is not null)
  execute function public.notify_group_message();

drop trigger if exists on_conversation_member_added on public.conversation_members;
create trigger on_conversation_member_added after insert on public.conversation_members
  for each row when (new.role = 'member')
  execute function public.notify_group_added();

-- ---------------------------------------------------------------------------
-- 3. Llamadas de grupo
-- ---------------------------------------------------------------------------
create table if not exists public.group_calls (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  started_by      uuid not null references public.profiles(id) on delete cascade,
  started_at      timestamptz not null default now(),
  ended_at        timestamptz
);
create index if not exists group_calls_conversation_idx on public.group_calls (conversation_id, started_at desc);

create table if not exists public.group_call_signals (
  id              bigserial primary key,
  call_id         uuid not null references public.group_calls(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id       uuid not null references public.profiles(id) on delete cascade,
  kind            text not null check (kind in ('join', 'offer', 'answer', 'ice', 'leave', 'end')),
  payload         jsonb not null default '{}'::jsonb,
  created_at      timestamptz not null default now()
);
create index if not exists group_call_signals_call_idx on public.group_call_signals (call_id, id);

create or replace function public.notify_group_call()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.notifications (user_id, actor_id, type, conversation_id)
  select m.user_id, new.started_by, 'group_call', new.conversation_id
  from public.conversation_members m
  where m.conversation_id = new.conversation_id and m.user_id <> new.started_by;
  return new;
end $$;

drop trigger if exists on_group_call on public.group_calls;
create trigger on_group_call after insert on public.group_calls
  for each row execute function public.notify_group_call();

-- ---------------------------------------------------------------------------
-- 4. RLS de las llamadas
-- ---------------------------------------------------------------------------
alter table public.group_calls         enable row level security;
alter table public.group_call_signals  enable row level security;

drop policy if exists group_calls_read   on public.group_calls;
drop policy if exists group_calls_insert on public.group_calls;
drop policy if exists group_calls_update on public.group_calls;

create policy group_calls_read on public.group_calls
  for select to authenticated using (public.is_conversation_member(conversation_id));
create policy group_calls_insert on public.group_calls
  for insert to authenticated
  with check (started_by = (select auth.uid()) and public.is_conversation_member(conversation_id));
create policy group_calls_update on public.group_calls
  for update to authenticated
  using (public.is_conversation_member(conversation_id))
  with check (public.is_conversation_member(conversation_id));

drop policy if exists group_call_signals_read   on public.group_call_signals;
drop policy if exists group_call_signals_insert on public.group_call_signals;

create policy group_call_signals_read on public.group_call_signals
  for select to authenticated using (public.is_conversation_member(conversation_id));
create policy group_call_signals_insert on public.group_call_signals
  for insert to authenticated
  with check (sender_id = (select auth.uid()) and public.is_conversation_member(conversation_id));

revoke all on public.group_calls        from anon;
revoke all on public.group_call_signals from anon;

grant select, insert on public.group_calls to authenticated;
grant update (ended_at) on public.group_calls to authenticated;
grant select, insert on public.group_call_signals to authenticated;
grant usage, select on sequence public.group_call_signals_id_seq to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Tiempo real
-- ---------------------------------------------------------------------------
do $$
begin
  begin
    alter publication supabase_realtime add table public.notifications;
  exception when duplicate_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.group_calls;
  exception when duplicate_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.group_call_signals;
  exception when duplicate_object then null;
  end;
end $$;
