-- NEXA — llamadas directas uno a uno.
--
-- Una llamada directa une a dos personas, sin grupo: direct_calls guarda quién
-- llama, quién recibe y el estado; direct_call_signals lleva la señalización
-- (invitación, aceptación, oferta, respuesta, candidatos y cierre). Solo las dos
-- personas de la llamada pueden leer y escribir sus señales.

create table if not exists public.direct_calls (
  id uuid primary key default gen_random_uuid(),
  caller_id uuid not null references public.profiles(id) on delete cascade,
  callee_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'ringing'
    check (status in ('ringing', 'active', 'ended', 'declined', 'missed')),
  created_at timestamptz not null default now(),
  ended_at timestamptz
);

create index if not exists direct_calls_callee_idx
  on public.direct_calls (callee_id, status);

create table if not exists public.direct_call_signals (
  id uuid primary key default gen_random_uuid(),
  call_id uuid not null references public.direct_calls(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists direct_call_signals_call_idx
  on public.direct_call_signals (call_id, created_at);

alter table public.direct_calls enable row level security;
alter table public.direct_call_signals enable row level security;

drop policy if exists direct_calls_read   on public.direct_calls;
drop policy if exists direct_calls_insert on public.direct_calls;
drop policy if exists direct_calls_update on public.direct_calls;

create policy direct_calls_read on public.direct_calls
  for select to authenticated
  using (caller_id = (select auth.uid()) or callee_id = (select auth.uid()));
create policy direct_calls_insert on public.direct_calls
  for insert to authenticated
  with check (caller_id = (select auth.uid()) and callee_id <> (select auth.uid()));
create policy direct_calls_update on public.direct_calls
  for update to authenticated
  using (caller_id = (select auth.uid()) or callee_id = (select auth.uid()))
  with check (caller_id = (select auth.uid()) or callee_id = (select auth.uid()));

drop policy if exists direct_signals_read   on public.direct_call_signals;
drop policy if exists direct_signals_insert on public.direct_call_signals;

create policy direct_signals_read on public.direct_call_signals
  for select to authenticated
  using (exists (
    select 1 from public.direct_calls c
    where c.id = call_id
      and (c.caller_id = (select auth.uid()) or c.callee_id = (select auth.uid()))
  ));
create policy direct_signals_insert on public.direct_call_signals
  for insert to authenticated
  with check (
    sender_id = (select auth.uid())
    and exists (
      select 1 from public.direct_calls c
      where c.id = call_id
        and (c.caller_id = (select auth.uid()) or c.callee_id = (select auth.uid()))
    )
  );

revoke all on public.direct_calls         from anon;
revoke all on public.direct_call_signals  from anon;

grant select, insert on public.direct_calls to authenticated;
grant update (status, ended_at) on public.direct_calls to authenticated;
grant select, insert on public.direct_call_signals to authenticated;

-- ---------------------------------------------------------------------------
-- Aviso de llamada entrante para quien la recibe.
-- ---------------------------------------------------------------------------
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type in ('follow', 'like', 'comment', 'message', 'group_message', 'group_added',
                  'group_call', 'channel_post', 'direct_call'));

create or replace function public.notify_direct_call()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'ringing' then
    insert into public.notifications (user_id, actor_id, type)
    values (new.callee_id, new.caller_id, 'direct_call');
  end if;
  return new;
end $$;

drop trigger if exists on_direct_call on public.direct_calls;
create trigger on_direct_call after insert on public.direct_calls
  for each row execute function public.notify_direct_call();

-- ---------------------------------------------------------------------------
-- Tiempo real
-- ---------------------------------------------------------------------------
do $$
begin
  begin
    alter publication supabase_realtime add table public.direct_calls;
  exception when duplicate_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.direct_call_signals;
  exception when duplicate_object then null;
  end;
end $$;
