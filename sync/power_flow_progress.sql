-- Power Flow Progression module (ARC-840). Run once in the Supabase SQL
-- editor after sync/power_flow.sql; safe to re-run.
--
-- One insert-only table, keyed by project_key:
--   launchpad_powerflow_progress  every tick, untick and N/A on a drawing
--                                 asset's progression step, with who, when
--                                 and an optional note. The newest row for a
--                                 (subject, step) is that step's state. Undo
--                                 is a new row, never an edit.
--
--   subject  the drawing tag, upper-cased (as Power Flow keys its assets)
--   step     a step key (l2_delivery, l3_energize, ...) or a whole phase
--            (phase_l1 ... phase_l4), which marks every step in it N/A
--   state    done | open | na | applies
--              done / open    ticked or unticked by hand
--              na / applies   marked not applicable, or applicable again
--
-- Checklist and test counts are never stored here; the module reads them
-- live from CxAlloy (launchpad_dashboard_data). The drawing itself stays in
-- launchpad_powerflow_imports.
-- No UPDATE or DELETE policy, so rows can't be changed or removed from the
-- browser.

-- lp_project_role(): created by sync/power_flow.sql and sync/feedback.sql.

create table if not exists public.launchpad_powerflow_progress (
    id          bigint generated always as identity primary key,
    project_key text not null,
    subject     text not null,
    step        text not null,
    state       text not null check (state in ('done', 'open', 'na', 'applies')),
    note        text,
    created_by  text not null default lower(auth.email()),
    created_at  timestamptz not null default now()
);

create index if not exists launchpad_powerflow_progress_project_idx
    on public.launchpad_powerflow_progress (project_key, created_at desc);

alter table public.launchpad_powerflow_progress enable row level security;

-- Anyone on the project can read.
drop policy if exists "Project members can read power flow progress" on public.launchpad_powerflow_progress;
create policy "Project members can read power flow progress" on public.launchpad_powerflow_progress
    for select to authenticated
    using (public.lp_project_role(project_key) is not null);

-- Editors and admins tick steps, only as themselves. Viewers can't.
drop policy if exists "Project editors can add power flow progress" on public.launchpad_powerflow_progress;
create policy "Project editors can add power flow progress" on public.launchpad_powerflow_progress
    for insert to authenticated
    with check (public.lp_project_role(project_key) in ('admin', 'editor')
                and created_by = lower(auth.email()));

-- Check: should list two policies (select and insert) and no update or delete.
select tablename, policyname, cmd
  from pg_policies
 where tablename = 'launchpad_powerflow_progress'
 order by cmd;
