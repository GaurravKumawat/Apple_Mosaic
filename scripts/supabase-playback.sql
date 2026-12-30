-- Run once in Supabase Dashboard -> SQL Editor -> New query.
--
-- Per-device playback handoff state for signed-in accounts. Each browser/device
-- upserts only its own row; all rows are protected by Row Level Security so a
-- user can only read/write their own playback state. Deleting the account
-- cascades these rows automatically.

create table if not exists public.user_playback (
  user_id uuid not null references auth.users(id) on delete cascade,
  device_id text not null,
  device_name text not null default '',
  state jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, device_id)
);

create index if not exists user_playback_user_updated_idx
  on public.user_playback (user_id, updated_at desc);

alter table public.user_playback enable row level security;

drop policy if exists "Users can read own playback" on public.user_playback;
create policy "Users can read own playback"
  on public.user_playback for select
  using (auth.uid() = user_id);

drop policy if exists "Users can insert own playback" on public.user_playback;
create policy "Users can insert own playback"
  on public.user_playback for insert
  with check (auth.uid() = user_id);

drop policy if exists "Users can update own playback" on public.user_playback;
create policy "Users can update own playback"
  on public.user_playback for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can delete own playback" on public.user_playback;
create policy "Users can delete own playback"
  on public.user_playback for delete
  using (auth.uid() = user_id);
