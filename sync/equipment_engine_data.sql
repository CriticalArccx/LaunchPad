-- Run this once in the Supabase SQL editor (ARC-692).
--
-- Lets a project's Equipment Status Tracker show the central engine's
-- output (apps-script/central-engine/Engine.gs) instead of the site Sheet's
-- own, like the Schedule's status source (ARC-659).
--
-- launchpad_schedule_config.equipment_source, per project:
--   'live'   (default, null reads as 'live') the tracker data the site's
--            own script serves, as the live version has always worked.
--   'engine' the tracker data the engine built for the site.
-- Set by an admin in Settings > Equipment Status Tracker > Phase rules >
-- Status source. It can be switched back at any time.
--
-- launchpad_equipment_tracker_data.engine_*: the engine's tracker data,
-- filled by the sync job (sync/sync-equipment-data.mjs) only for projects
-- set to 'engine'. It sits beside the live data and never replaces it, so
-- switching back shows the live data straight away.
--
-- No backfill. Read and write follow the tables' existing policies (the
-- browser reads; only the sync job, with the service key, writes the
-- engine_* columns).
--
-- Safe to re-run.
alter table launchpad_schedule_config add column if not exists equipment_source text;

alter table launchpad_equipment_tracker_data add column if not exists engine_data jsonb;
alter table launchpad_equipment_tracker_data add column if not exists engine_phase_rules jsonb;
alter table launchpad_equipment_tracker_data add column if not exists engine_checklist_types_by_phase jsonb;
alter table launchpad_equipment_tracker_data add column if not exists engine_built_by text;
alter table launchpad_equipment_tracker_data add column if not exists engine_synced_at timestamptz;
