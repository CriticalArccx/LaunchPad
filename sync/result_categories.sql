-- Summary categories (ARC-734). Run once in the Supabase SQL editor; safe to
-- re-run. Adds the column Settings > Schedule > General > Summary categories
-- saves to: which category (notStarted, inProgress, success, partial,
-- failure, closed) each Result counts in, keyed by the Result in lower case.
-- The key "__blank__" is the "No result" row: lines whose Result is blank
-- (ARC-753).
-- An empty object means every Result is Automatic (its Status badge), which
-- is how the Schedule counted before.
alter table public.launchpad_schedule_config
    add column if not exists result_categories jsonb not null default '{}'::jsonb;
