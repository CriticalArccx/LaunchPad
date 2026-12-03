-- Schedule Status from the site Sheet, synced into Supabase (ARC-532).
-- Run once in the Supabase SQL editor; safe to re-run.
--
-- Each site's Google Sheet works out a status for every asset at each level
-- (the LP_Data tab, from its Phase Rules LP). The Schedule's Status column
-- shows the status for a line's Activity (Level 2/3/4) and Asset.
--
-- Today the browser asks the Sheet for each line separately, and that stays
-- as it is for now. The sync job (sync/sync-equipment-data.mjs, every 30
-- minutes) also reads each site's LP_Data through its getLpStatus action and
-- stores it here, one row per project, so the Schedule can later read it from
-- this table instead (a separate change; nothing reads it yet).
--
-- Each site needs the shared snippet apps-script/site/LpStatus.gs in its
-- script (most sites don't have the action yet). A site without it keeps the
-- per-line lookup; nothing breaks.
--
-- Like launchpad_equipment_tracker_data, this is a current-state cache of the
-- Sheet (the Sheet stays the system of record): the sync job replaces the
-- project's row on each run. History stays in the Sheet and the snapshots.
-- Only the sync job (service role) writes; project members read their own.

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
