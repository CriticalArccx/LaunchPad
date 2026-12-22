-- Power Flow Progression module (ARC-840). Run once in the Supabase SQL
-- editor after sync/power_flow.sql; safe to re-run.
--
-- Two insert-only tables, keyed by project_key:
--   launchpad_powerflow_progress  every tick, untick and N/A on a drawing
--                                 asset's progression step, with who, when
--                                 and an optional note. The newest row for a
--                                 (subject, step) is that step's state. Undo
--                                 is a new row, never an edit.
--
--   subject  the drawing tag, upper-cased (as Power Flow keys its assets)
--   step     a step key (l2_delivery, l3_energize, ...) or a whole phase
--            (phase_L1 ... phase_L4), which marks every step in it N/A
--   state    done | open | na | applies
--              done / open    ticked or unticked by hand
--              na / applies   marked not applicable, or applicable again
--
--   launchpad_powerflow_matrix    each matrix an admin uploads from the
--                                 template: which phases and steps each type
--                                 and asset needs, and their hours. The
--                                 newest upload is the project's matrix;
--                                 older ones stay as history.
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

create table if not exists public.launchpad_powerflow_matrix (
    id          bigint generated always as identity primary key,
    project_key text not null,
    file_name   text,
    row_count   integer not null default 0,
    rows        jsonb not null default '[]'::jsonb,
    note        text,
    imported_by text not null default lower(auth.email()),
    created_at  timestamptz not null default now()
);

create index if not exists launchpad_powerflow_matrix_project_idx
    on public.launchpad_powerflow_matrix (project_key, created_at desc);

alter table public.launchpad_powerflow_matrix enable row level security;

drop policy if exists "Project members can read the progression matrix" on public.launchpad_powerflow_matrix;
create policy "Project members can read the progression matrix" on public.launchpad_powerflow_matrix
    for select to authenticated
    using (public.lp_project_role(project_key) is not null);

-- Only the project's admins upload it, and only as themselves.
drop policy if exists "Project admins can upload the progression matrix" on public.launchpad_powerflow_matrix;
create policy "Project admins can upload the progression matrix" on public.launchpad_powerflow_matrix
    for insert to authenticated
    with check (public.lp_project_role(project_key) = 'admin'
                and imported_by = lower(auth.email()));

-- Check: should list two policies per table (select and insert) and no
-- update or delete.
select tablename, policyname, cmd
  from pg_policies
 where tablename in ('launchpad_powerflow_progress', 'launchpad_powerflow_matrix')
 order by tablename, cmd;
