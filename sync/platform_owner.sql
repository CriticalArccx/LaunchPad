-- Only one person can create projects, for now (ARC-733, ADR 0003).
-- Run in the Supabase SQL editor. Step 1 is read-only; step 2 is safe to
-- re-run.
--
-- Who can create a project is whoever is in launchpad_platform_owners:
-- lp_create_project() and lp_copy_project_settings() check
-- lp_is_platform_owner() before doing anything, and project-setup.js only
-- shows "+ Add new project" to that person. This file makes sure:
--   * the owners list holds only the one allowed address. Anyone else is
--     copied to launchpad_platform_owners_removed (kept, not lost), then
--     taken off the list;
--   * the browser's roles (anon, authenticated) can't read or change the
--     owners list at all;
--   * launchpad_projects can't be inserted into or deleted from directly by
--     those roles, so lp_create_project() is the only way to make a project.
--     Reading it (the picker, sign-in) and project admins' updates are
--     unchanged.
--
-- To add an owner later: one insert into launchpad_platform_owners in the
-- SQL editor, and change the allowed address below if this is re-run.


-- ===================================================================
-- 1. CHECK (read-only). Anything listed under "problem" is fixed by step 2.
-- ===================================================================
select 'owner' as what, o.email as item,
       case when o.email = 'cbaldwin@criticalarccx.com' then 'ok' else 'problem: not the allowed owner' end as status
  from public.launchpad_platform_owners o
union all
select 'owner', 'cbaldwin@criticalarccx.com', 'problem: missing from the owners list'
 where not exists (select 1 from public.launchpad_platform_owners where email = 'cbaldwin@criticalarccx.com')
union all
select 'owners table grant', g.grantee || ': ' || g.privilege_type, 'problem: the browser can use the owners list'
  from information_schema.role_table_grants g
 where g.table_schema = 'public' and g.table_name = 'launchpad_platform_owners'
   and g.grantee in ('anon', 'authenticated')
union all
select 'owners table rule', p.policyname, 'problem: the owners list should have no rules'
  from pg_policies p
 where p.schemaname = 'public' and p.tablename = 'launchpad_platform_owners'
union all
select 'projects insert/delete rule', p.policyname || ' (' || p.cmd || ')', 'problem: lets the browser add or remove projects directly'
  from pg_policies p
 where p.schemaname = 'public' and p.tablename = 'launchpad_projects'
   and p.cmd in ('INSERT', 'DELETE', 'ALL')
union all
select 'projects table grant', g.grantee || ': ' || g.privilege_type, 'problem: the browser could add or remove projects directly'
  from information_schema.role_table_grants g
 where g.table_schema = 'public' and g.table_name = 'launchpad_projects'
   and g.grantee in ('anon', 'authenticated') and g.privilege_type in ('INSERT', 'DELETE', 'TRUNCATE')
union all
-- Owner-rights functions that write launchpad_projects. Only lp_create_project
-- (which checks the owner first) should be listed as ok.
select 'function', f.proname,
       case when f.proname = 'lp_create_project' then 'ok: checks lp_is_platform_owner() first'
            else 'look: runs with owner rights and writes launchpad_projects' end
  from pg_proc f join pg_namespace n on n.oid = f.pronamespace and n.nspname = 'public'
 where f.prosecdef
   and (f.proname = 'lp_create_project'
        or f.prosrc ~* '(insert\s+into|update|delete\s+from)\s+(public\.)?launchpad_projects\M')
order by 1, 2;


-- ===================================================================
-- 2. FIX.
-- ===================================================================

-- Removed owners are kept here, with when they were removed.
create table if not exists public.launchpad_platform_owners_removed (
    id         bigserial primary key,
    email      text not null,
    added_at   timestamptz,
    removed_at timestamptz not null default now(),
    reason     text
);
alter table public.launchpad_platform_owners_removed enable row level security;
revoke all on public.launchpad_platform_owners_removed from anon, authenticated;

insert into public.launchpad_platform_owners_removed (email, added_at, reason)
select email, added_at, 'ARC-733: only cbaldwin@criticalarccx.com creates projects for now'
  from public.launchpad_platform_owners
 where email <> 'cbaldwin@criticalarccx.com';
delete from public.launchpad_platform_owners
 where email <> 'cbaldwin@criticalarccx.com';

insert into public.launchpad_platform_owners (email)
values ('cbaldwin@criticalarccx.com')
on conflict (email) do nothing;

-- The owners list: no browser access, no rules. Only the owner-check
-- function (security definer) reads it.
revoke all on public.launchpad_platform_owners from anon, authenticated;
alter table public.launchpad_platform_owners enable row level security;
do $$
declare r record;
begin
    for r in select policyname from pg_policies
              where schemaname = 'public' and tablename = 'launchpad_platform_owners' loop
        execute format('drop policy %I on public.launchpad_platform_owners', r.policyname);
    end loop;
end $$;

-- Projects: no direct insert or delete from the browser. lp_create_project
-- runs as the owner, so it isn't affected.
do $$
declare r record;
begin
    for r in select policyname from pg_policies
              where schemaname = 'public' and tablename = 'launchpad_projects'
                and cmd in ('INSERT', 'DELETE', 'ALL') loop
        execute format('drop policy %I on public.launchpad_projects', r.policyname);
    end loop;
end $$;
revoke insert, delete, truncate on public.launchpad_projects from anon, authenticated;

-- Afterwards: run step 1 again. Only "ok" rows should remain.
