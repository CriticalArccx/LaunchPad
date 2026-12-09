-- Run this once in the Supabase SQL editor (ARC-680).
--
-- Lets the central engine (apps-script/central-engine/Engine.gs) read the
-- Phase rules settings it needs to work out the Schedule status from the
-- Open item rules, the way LaunchPad does:
--   status lists   openStatuses, closedStatuses, cxCompleteStatuses,
--                  issueOpenStatuses, issueClosedStatuses,
--                  gatingIssues, nonGatingIssues
--   checklist types checklistTypeGroups (which types are each level's Gate)
--                  and the showL2Gate / showL3Gate / showL4Gate switches
-- The engine uses only LaunchPad's public anon key, and
-- launchpad_equipment_tracker_config's read policy doesn't let that key
-- read the table. Rather than open the whole table, this function returns
-- only the keys above, for one project. It changes nothing.
--
-- Read only. SECURITY DEFINER so it can read past the table's policy; it
-- returns null when the project has no row.
--
-- Safe to re-run.
create or replace function public.lp_engine_tracker_settings(p_project_key text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
    select (
        select jsonb_object_agg(k, c.config::jsonb -> k)
          from unnest(array[
                   'openStatuses', 'closedStatuses', 'cxCompleteStatuses',
                   'issueOpenStatuses', 'issueClosedStatuses',
                   'gatingIssues', 'nonGatingIssues',
                   'checklistTypeGroups', 'showL2Gate', 'showL3Gate', 'showL4Gate'
               ]) as k
         where c.config::jsonb ? k
    )
      from launchpad_equipment_tracker_config c
     where c.project_key = p_project_key
     limit 1;
$$;

revoke all on function public.lp_engine_tracker_settings(text) from public;
grant execute on function public.lp_engine_tracker_settings(text) to anon, authenticated;
