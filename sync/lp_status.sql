-- Schedule Status from the site Sheet's LP_Data, synced into Supabase (ARC-706).
-- Run once in the Supabase SQL editor; safe to re-run.
--
-- The central engine works out a status for every asset at each level and
-- writes it to the site Sheet's LP_Data tab. The site serves every row in one
-- call (?action=getLpStatus, apps-script/central-engine/SiteReader.gs), and
-- the sync job (sync/sync-equipment-data.mjs, every 30 minutes) stores it
-- here for each project whose Schedule status source is Engine
-- (launchpad_schedule_config.status_source). The Schedule's Status column
-- reads it from here for those projects; the others keep the per-line Sheet
-- lookup.
--
-- Like launchpad_equipment_tracker_data, this is a current-state cache of the
-- Sheet (the Sheet stays the system of record): the sync job replaces the
-- project's row on each run. Only the sync job (service role) writes;
-- project members read their own project.

create table if not exists public.launchpad_lp_status (
    project_key text primary key,
    rows        jsonb not null default '[]'::jsonb,  -- [{phase, asset, status, link, duration}]
    synced_at   timestamptz not null default now()
);

alter table public.launchpad_lp_status enable row level security;

drop policy if exists "Project members can read the Sheet status" on public.launchpad_lp_status;
create policy "Project members can read the Sheet status" on public.launchpad_lp_status
    for select to authenticated
    using (public.lp_project_role(project_key) is not null);
-- No insert, update or delete policies: only the sync job (service role) writes.

-- Check (read-only): the table and its policy.
select policyname, cmd, roles from pg_policies where tablename = 'launchpad_lp_status';
