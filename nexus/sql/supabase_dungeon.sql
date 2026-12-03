-- ══════════════════════════════════════════════════════════════
--  NEXUS — Dungeon map: dungeons + dungeon_rooms
--  Run in: Supabase Dashboard → SQL Editor. Safe to re-run.
--  (supabase_setup.sql contains the same tables for fresh installs.)
--
--  Also re-run supabase_atomic.sql afterwards, so snapshot restore
--  knows the two new tables.
--
--  Access: if supabase_auth.sql has been run (nexus_can_edit exists),
--  the tables get the same rules as the rest: anyone reads, editors
--  write. Otherwise they get the open public_all policy.
-- ══════════════════════════════════════════════════════════════

create table if not exists public.dungeons (
  id               text        primary key,
  name             text        not null,
  notes            text,
  current_room_id  text,
  trail            jsonb       not null default '[]',
  created_at       timestamptz default now(),
  updated_at       timestamptz default now()
);

create table if not exists public.dungeon_rooms (
  id          text        primary key,
  dungeon_id  text        not null references public.dungeons(id) on delete cascade,
  parent_id   text,
  door        text,
  step        int         not null default 1,
  name        text,
  status      text        default '',
  notes       text,
  doors       jsonb       not null default '{}',
  created_at  timestamptz default now(),
  updated_at  timestamptz default now()
);

create index if not exists dungeon_rooms_dungeon_idx on public.dungeon_rooms(dungeon_id);

-- set_updated_at() is defined in supabase_setup.sql
drop trigger if exists trg_dungeons_updated on public.dungeons;
create trigger trg_dungeons_updated
  before update on public.dungeons
  for each row execute function set_updated_at();

drop trigger if exists trg_dungeon_rooms_updated on public.dungeon_rooms;
create trigger trg_dungeon_rooms_updated
  before update on public.dungeon_rooms
  for each row execute function set_updated_at();

do $$
declare
  t text;
  v_auth boolean := exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'nexus_can_edit');
begin
  foreach t in array array['dungeons', 'dungeon_rooms'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "public_all" on public.%I', t);
    execute format('drop policy if exists "nexus read" on public.%I', t);
    execute format('drop policy if exists "nexus edit" on public.%I', t);
    if v_auth then
      execute format('create policy "nexus read" on public.%I for select using (true)', t);
      execute format(
        'create policy "nexus edit" on public.%I for all to authenticated '
        'using (public.nexus_can_edit()) with check (public.nexus_can_edit())', t);
    else
      execute format('create policy "public_all" on public.%I for all using (true) with check (true)', t);
    end if;

    -- Live updates (supabase_realtime.sql)
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
       and not exists (
         select 1 from pg_publication_tables
         where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
       ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
