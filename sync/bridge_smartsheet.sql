-- Run this once in the Supabase SQL editor (ARC-610). Safe to re-run.
--
-- The Bridge imports its plan from Smartsheet and exports it back for
-- pasting into the same sheet. Two things make the round trip possible:
--
-- 1. sheet_ref on every project's BackEndData and schedule_items: the
--    Smartsheet auto-number ID of the row an activity came from. One
--    Smartsheet row can become several activities (one per asset, one per
--    day); they all carry the same ID. Nothing else reads this column.
--
-- 2. launchpad_bridge_sheet_imports: one row per import, holding every
--    pasted Smartsheet row in order (row number, ID, task, assets,
--    predecessors, duration and start as pasted). The export follows this
--    to put rows back in the sheet's order, and to leave rows The Bridge
--    didn't import (summary rows, rows without an asset) as they were.
--    Append-only: an import is never edited or deleted; the export uses
--    the newest entry for each row number.
--
-- Needs public.lp_project_role() from sync/milestones.sql.

begin;

do $$
begin
    if to_regprocedure('public.lp_project_role(text)') is null then
        raise exception 'public.lp_project_role(text) is missing. Run sync/milestones.sql first. Nothing was changed.';
    end if;
end $$;

-- 1. sheet_ref on each project's schedule tables.
do $$
declare
    proj record;
    t text;
begin
    for proj in select table_prefix from launchpad_projects loop
        foreach t in array array[proj.table_prefix || 'BackEndData', proj.table_prefix || 'schedule_items'] loop
            if to_regclass(format('public.%I', t)) is not null then
                execute format('alter table public.%I add column if not exists sheet_ref text', t);
            end if;
        end loop;
    end loop;
end $$;

-- 2. Import record.
create table if not exists public.launchpad_bridge_sheet_imports (
    id          bigint generated always as identity primary key,
    project_key text not null,
    first_row   integer not null,
    rows        jsonb not null,
    created_by  text not null default lower(auth.email()),
    created_at  timestamptz not null default now()
);

create index if not exists launchpad_bridge_sheet_imports_project_idx
    on public.launchpad_bridge_sheet_imports (project_key, created_at);

alter table public.launchpad_bridge_sheet_imports enable row level security;

drop policy if exists "Project members can read sheet imports" on public.launchpad_bridge_sheet_imports;
create policy "Project members can read sheet imports" on public.launchpad_bridge_sheet_imports
    for select to authenticated
    using (public.lp_project_role(project_key) is not null);

drop policy if exists "Project editors can add sheet imports" on public.launchpad_bridge_sheet_imports;
create policy "Project editors can add sheet imports" on public.launchpad_bridge_sheet_imports
    for insert to authenticated
    with check (public.lp_project_role(project_key) in ('admin', 'editor')
                and created_by = lower(auth.email()));

-- No update or delete policy: imports are kept as they were made.

commit;

-- Checks (read-only):
-- Every schedule table that should have sheet_ref (expect none listed):
--   select p.table_prefix || s.suffix as missing
--     from launchpad_projects p
--     cross join (values ('BackEndData'), ('schedule_items')) as s(suffix)
--    where to_regclass(format('public.%I', p.table_prefix || s.suffix)) is not null
--      and not exists (select 1 from information_schema.columns c
--                       where c.table_schema = 'public'
--                         and c.table_name = p.table_prefix || s.suffix
--                         and c.column_name = 'sheet_ref');
-- Policies (expect one select and one insert):
--   select policyname, cmd from pg_policies where tablename = 'launchpad_bridge_sheet_imports';
