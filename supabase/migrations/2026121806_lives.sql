-- Lives públicos: cualquier persona con sesión puede descubrirlos y unirse,
-- sin necesidad de amistad ni de seguir a quien transmite.
create table if not exists public.lives (
  id uuid primary key default gen_random_uuid(),
  host_id uuid not null references public.profiles(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 80),
  status text not null default 'live' check (status in ('live', 'ended')),
  created_at timestamptz not null default now(),
  ended_at timestamptz
);
create index if not exists lives_status_created_idx on public.lives (status, created_at desc);

alter table public.lives enable row level security;

drop policy if exists lives_read on public.lives;
create policy lives_read on public.lives for select to authenticated using (true);

drop policy if exists lives_start on public.lives;
create policy lives_start on public.lives for insert to authenticated
  with check (host_id = auth.uid());

drop policy if exists lives_end on public.lives;
create policy lives_end on public.lives for update to authenticated
  using (host_id = auth.uid()) with check (host_id = auth.uid());

-- Señales de WebRTC del live. Se leen y escriben desde cualquier sesión,
-- siempre que el live exista, para que nadie quede fuera por no ser amigo.
create table if not exists public.live_signals (
  id uuid primary key default gen_random_uuid(),
  live_id uuid not null references public.lives(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (char_length(kind) between 1 and 20),
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists live_signals_live_idx on public.live_signals (live_id, created_at);

alter table public.live_signals enable row level security;

drop policy if exists live_signals_read on public.live_signals;
create policy live_signals_read on public.live_signals for select to authenticated
  using (exists (select 1 from public.lives l where l.id = live_id));

drop policy if exists live_signals_send on public.live_signals;
create policy live_signals_send on public.live_signals for insert to authenticated
  with check (
    sender_id = auth.uid()
    and exists (select 1 from public.lives l where l.id = live_id and l.status = 'live')
  );

grant select, insert, update on public.lives to authenticated;
grant select, insert on public.live_signals to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'live_signals'
  ) then
    alter publication supabase_realtime add table public.live_signals;
  end if;
end $$;
