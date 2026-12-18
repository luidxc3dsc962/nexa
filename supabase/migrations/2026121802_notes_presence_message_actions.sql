-- Notes and safer message edit/delete permissions.

create table if not exists public.user_notes (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 60),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours')
);

create or replace function public.set_user_note_expiry()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.body := btrim(new.body);
  if char_length(new.body) not between 1 and 60 then
    raise exception 'Note must contain 1 to 60 characters';
  end if;
  new.updated_at := now();
  new.expires_at := now() + interval '24 hours';
  return new;
end;
$$;

drop trigger if exists user_notes_set_expiry on public.user_notes;
create trigger user_notes_set_expiry
  before insert or update on public.user_notes
  for each row execute function public.set_user_note_expiry();

alter table public.user_notes enable row level security;
drop policy if exists user_notes_read on public.user_notes;
drop policy if exists user_notes_insert on public.user_notes;
drop policy if exists user_notes_update on public.user_notes;
drop policy if exists user_notes_delete on public.user_notes;

create policy user_notes_read on public.user_notes
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or (
      expires_at > now()
      and exists (
        select 1 from public.follows f
        where f.follower_id = (select auth.uid()) and f.following_id = user_id
      )
      and exists (
        select 1 from public.follows f
        where f.follower_id = user_id and f.following_id = (select auth.uid())
      )
    )
  );
create policy user_notes_insert on public.user_notes
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy user_notes_update on public.user_notes
  for update to authenticated using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy user_notes_delete on public.user_notes
  for delete to authenticated using (user_id = (select auth.uid()));

grant select, insert, update, delete on public.user_notes to authenticated;

do $$
begin
  begin
    alter publication supabase_realtime add table public.user_notes;
  exception when duplicate_object then null;
  end;
end $$;

alter table public.messages add column if not exists edited_at timestamptz;

drop policy if exists messages_update on public.messages;
drop policy if exists messages_edit_and_read on public.messages;
create policy messages_edit_and_read on public.messages
  for update to authenticated
  using (
    sender_id = (select auth.uid())
    or (conversation_id is null and receiver_id = (select auth.uid()))
  )
  with check (
    sender_id = (select auth.uid())
    or (conversation_id is null and receiver_id = (select auth.uid()))
  );

create or replace function public.guard_message_update()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.body is distinct from old.body then
    if old.sender_id <> (select auth.uid()) then
      raise exception 'Only the sender can edit a message';
    end if;
    new.edited_at := now();
  else
    new.edited_at := old.edited_at;
  end if;

  if new.read_at is distinct from old.read_at
    and (old.conversation_id is not null or old.receiver_id <> (select auth.uid())) then
    raise exception 'Only the recipient can mark a direct message as read';
  end if;

  return new;
end;
$$;

drop trigger if exists messages_guard_update on public.messages;
create trigger messages_guard_update
  before update on public.messages
  for each row execute function public.guard_message_update();

revoke update on public.messages from authenticated;
grant update (body, read_at) on public.messages to authenticated;
grant delete on public.messages to authenticated;

drop policy if exists messages_delete_sender on public.messages;
create policy messages_delete_sender on public.messages
  for delete to authenticated
  using (sender_id = (select auth.uid()));

drop policy if exists chat_files_delete on storage.objects;
create policy chat_files_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'chat'
    and exists (
      select 1 from public.messages m
      where m.attachment_path = name and m.sender_id = (select auth.uid())
    )
  );

with ranked_active_calls as (
  select id, row_number() over (
    partition by conversation_id order by started_at desc, id desc
  ) as position
  from public.group_calls
  where ended_at is null
)
update public.group_calls c
set ended_at = now()
from ranked_active_calls r
where c.id = r.id and r.position > 1;

create unique index if not exists group_calls_one_active_per_conversation
  on public.group_calls (conversation_id) where ended_at is null;

do $$
begin
  begin
    alter publication supabase_realtime add table public.messages;
  exception when duplicate_object then null;
  end;
end $$;

alter table public.messages replica identity full;
