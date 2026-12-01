-- Trainings (ArcLab redesign, ARC-532). Run once in the Supabase SQL editor;
-- safe to re-run. It sets up launchpad_platform_owners and
-- lp_is_platform_owner() exactly as sync/new_project.sql does, so it works
-- whether or not that script has been run, and that script can still be run
-- afterwards.
--
-- One list of Scribe trainings for every project. Each training belongs to a
-- screen (and optionally a section of it) and has an audience; the "?" help
-- panel on each screen lists the trainings the viewer is allowed to see.
-- Only LaunchPad platform owners (launchpad_platform_owners) can add or
-- change trainings, on the Trainings page.
--
-- Append-only: a row is never updated or deleted. Editing, re-ordering,
-- archiving and restoring all insert a new version with supersedes_id set to
-- the row it replaces; the current version of a training is the row nothing
-- supersedes. History is every version in the chain.

-- Platform owners (same definitions as sync/new_project.sql) ----------------
create table if not exists public.launchpad_platform_owners (
    email    text primary key check (email = lower(email)),
    added_at timestamptz not null default now()
);
alter table public.launchpad_platform_owners enable row level security;
-- No policies: only lp_is_platform_owner() reads it.

insert into public.launchpad_platform_owners (email)
values ('cbaldwin@criticalarccx.com')
on conflict (email) do nothing;

create or replace function public.lp_is_platform_owner()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
    select exists (select 1 from launchpad_platform_owners
                    where email = lower(coalesce(auth.email(), '')))
$$;
revoke all on function public.lp_is_platform_owner() from public;
grant execute on function public.lp_is_platform_owner() to authenticated;

-- Trainings ------------------------------------------------------------------

create table if not exists public.launchpad_trainings (
    id             bigint generated always as identity primary key,
    title          text not null check (length(trim(title)) > 0),
    scribe_url     text not null check (scribe_url ~* '^https://([a-z0-9-]+\.)?scribehow\.com/'),
    screen_key     text not null,
    section_key    text,
    audience       text not null check (audience in ('everyone', 'signed_in', 'ca_staff', 'editors_admins', 'admins')),
    sort_order     integer not null default 1,
    status         text not null default 'active' check (status in ('active', 'archived')),
    supersedes_id  bigint references public.launchpad_trainings (id),
    created_by     text not null default coalesce(lower(auth.email()), 'system'),
    created_at     timestamptz not null default now()
);

-- A version can only be replaced once, so the chain never forks.
create unique index if not exists launchpad_trainings_supersedes_once
    on public.launchpad_trainings (supersedes_id) where supersedes_id is not null;

alter table public.launchpad_trainings enable row level security;

-- Signed-out visitors (sign-in screen) only see trainings meant for everyone.
drop policy if exists "Anyone can read trainings for everyone" on public.launchpad_trainings;
create policy "Anyone can read trainings for everyone" on public.launchpad_trainings
    for select to anon
    using (audience = 'everyone');

-- Signed-in users read the list; the app shows each person what their
-- audience allows. (Trainings are Scribe links, not project data.)
drop policy if exists "Signed-in users can read trainings" on public.launchpad_trainings;
create policy "Signed-in users can read trainings" on public.launchpad_trainings
    for select to authenticated
    using (true);

drop policy if exists "Platform owners can add training versions" on public.launchpad_trainings;
create policy "Platform owners can add training versions" on public.launchpad_trainings
    for insert to authenticated
    with check (public.lp_is_platform_owner() and lower(created_by) = lower(auth.email()));
-- No update or delete policies: rows never change.

-- The Scribes that were hard-coded in the old help windows.
insert into public.launchpad_trainings (title, scribe_url, screen_key, audience, sort_order, created_by)
select v.title, v.url, v.screen, v.aud, v.ord, 'system'
  from (values
    ('How to navigate the schedule', 'https://scribehow.com/shared/Managing_Critical_Arc_Launchpad_Schedule_Views__D7BwZdnwRUGOUQpxiErMQw', 'schedule', 'signed_in', 1),
    ('How to add activities', 'https://scribehow.com/shared/Managing_Daily_Schedule_Activities_and_Asset_Assignments__pTzsOTWJTsm2jCAdlAU4HA', 'schedule', 'signed_in', 2),
    ('How to access filters and reports', 'https://scribehow.com/shared/How_to_Export_Launchpad_Activity_Reports__lP7sBefDSAe8Zkgx7eU6iA', 'schedule', 'signed_in', 3),
    ('How to navigate the Equipment Tracker', 'https://scribehow.com/shared/How_to_Navigate_Equipment_Status_Tracker__Qv2TsgaERlG3B550sMuAVg', 'equipment', 'signed_in', 1),
    ('Filter assets and export reports to PDF', 'https://scribehow.com/shared/How_To_Filter_Assets_And_Export_Reports_To_PDF__VxLiZFDQSUWgyVAmV2OgaA', 'equipment', 'signed_in', 2),
    ('How to navigate the KPI dashboard', 'https://scribehow.com/shared/How_To_Navigate_The_KPI_Dashboard__o9CHagCtTWyRNvEXyggKgA', 'dashboard', 'signed_in', 1),
    ('Requesting access to a new LaunchPad project', 'https://scribehow.com/shared/Requesting_Access_To_A_New_LaunchPad_Project__mjQesHSsSQOJ1v8gtuFdlA', 'signin', 'everyone', 1)
  ) as v(title, url, screen, aud, ord)
 where not exists (select 1 from public.launchpad_trainings t where t.scribe_url = v.url and t.screen_key = v.screen);

-- Check (read-only): 7 seeded rows and three policies.
select id, screen_key, sort_order, title from public.launchpad_trainings order by screen_key, sort_order;
select policyname, cmd, roles from pg_policies where tablename = 'launchpad_trainings';
