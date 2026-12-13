-- Fixes for the row-level security problems found by sync/rls_diagnostic.sql
-- (December 2026). Run in the Supabase SQL editor.
--
-- Run step 1 first: it is read-only and lists every row step 2 will change.
-- Step 2 only touches the tables at fault, and is safe to re-run (each fix
-- skips a table that is already right). No rows of data are changed; only
-- rules (policies) and triggers.
--
-- What it fixes:
--   A. Every project's access_requests admin rules checked the old SHARED
--      authorized_editors table, not the project's own. A project admin not
--      listed in the shared table could not see, approve or tidy requests
--      (the app's delete after Admit changed 0 rows, so the request stayed),
--      and anyone admin in the shared table could do it on every project.
--   B. RNO02authorized_editors' add/update-editor rules checked SLC1's
--      editors (copied before names were rewritten). Same rebuild as
--      sync/editor_policies.sql.
--   C. launchpad_memberships let any signed-in user add any membership,
--      including is_admin = true, which launchpad_projects trusts for
--      project updates. And there was no UPDATE rule, so the app's "keep the
--      picker's admin flag in sync" update changed nothing. Both now need
--      the person to be an admin of that project.
--   D. STY12ABackEndData's "Hide non-live schedule lines" rule was
--      permissive, so it hid nothing; removed lines still showed on STY12A.
--      It is made restrictive like every other project's, and the
--      keep-deleted-line trigger is added where missing.
--   E. The deletion log trigger (trg_log_deletion) was missing on
--      RNO02BackEndData, STY12ABackEndData, RNO02schedule_items and
--      STY12Aschedule_items.
--
-- Not changed here (see the PR for why): writes open to the anon key on
-- per-project data tables and on the shared settings tables, access_requests
-- readable by anyone, and tables with RLS off.


-- ===================================================================
-- 1. CHECK (read-only). One row per thing step 2 will change.
-- ===================================================================
with proj as (
    select project_key, table_prefix from public.launchpad_projects
     where coalesce(table_prefix, '') <> ''
)
-- A. access_requests rules that read a different editors table
select 'A' as fix, p.tablename as table_name, p.policyname as rule,
       'reads ' || substring(lower(coalesce(p.qual, '') || ' ' || coalesce(p.with_check, ''))
                             from '[a-z0-9_"]*authorized_editors"?') as detail
  from pg_policies p join proj on p.tablename = proj.table_prefix || 'access_requests'
 where p.schemaname = 'public'
   and regexp_replace(lower(coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '')),
                      '"?' || lower(proj.table_prefix) || 'authorized_editors"?', '', 'g') ~ 'authorized_editors'
union all
-- B. editors rules that read another editors table
select 'B', p.tablename, p.policyname, 'reads another authorized_editors table'
  from pg_policies p
 where p.schemaname = 'public' and p.tablename like '%authorized_editors' and p.cmd in ('INSERT', 'UPDATE')
   and regexp_replace(lower(coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '')),
                      '"?' || lower(p.tablename) || '"?', '', 'g') ~ 'authorized_editors'
union all
-- C. membership rules
select 'C', 'launchpad_memberships', p.policyname, p.cmd || ' with check ' || coalesce(p.with_check, '-')
  from pg_policies p
 where p.schemaname = 'public' and p.tablename = 'launchpad_memberships' and p.cmd in ('INSERT', 'UPDATE')
union all
select 'C', 'launchpad_memberships', '(no UPDATE rule)', 'will add "Project admins can update memberships"'
 where not exists (select 1 from pg_policies where schemaname = 'public'
                     and tablename = 'launchpad_memberships' and cmd = 'UPDATE')
union all
-- D. hide rule not restrictive, or keep-deleted-line trigger missing
select 'D', p.tablename, p.policyname, 'rule is ' || p.permissive || ', should be RESTRICTIVE'
  from pg_policies p
 where p.schemaname = 'public' and p.tablename like '%BackEndData'
   and p.policyname = 'Hide non-live schedule lines' and p.permissive <> 'RESTRICTIVE'
union all
select 'D', t.tablename, 'trg_keep_deleted_line', 'trigger missing'
  from pg_tables t join proj on t.tablename = proj.table_prefix || 'BackEndData'
 where t.schemaname = 'public'
   and not exists (select 1 from pg_trigger g where g.tgrelid = format('public.%I', t.tablename)::regclass
                      and g.tgname = 'trg_keep_deleted_line')
union all
-- E. deletion log trigger missing
select 'E', t.tablename, 'trg_log_deletion', 'trigger missing'
  from pg_tables t
  join proj on t.tablename in (proj.table_prefix || 'BackEndData', proj.table_prefix || 'schedule_items')
 where t.schemaname = 'public'
   and not exists (select 1 from pg_trigger g where g.tgrelid = format('public.%I', t.tablename)::regclass
                      and g.tgname = 'trg_log_deletion')
order by 1, 2, 3;


-- ===================================================================
-- 2. FIX.
-- ===================================================================

-- A. access_requests: admin rules check the project's OWN editors table.
--    Who counts as an admin matches the app's editorRole() and
--    sync/editor_policies.sql: the row's role, or is_admin when role is empty.
--    "Request Access" (anyone may ask) is left as it is. "Owner Access" is
--    rebuilt only where it read an editors table (SANNT1B); there it stays
--    admins-only, plus the person can see their own request.
do $$
declare
    proj record;
    t text;
    eds text;
    is_admin_check text;
    bad boolean;
begin
    for proj in select project_key, table_prefix from public.launchpad_projects
                 where coalesce(table_prefix, '') <> '' loop
        t := proj.table_prefix || 'access_requests';
        eds := proj.table_prefix || 'authorized_editors';
        continue when to_regclass(format('public.%I', t)) is null
                   or to_regclass(format('public.%I', eds)) is null;

        select exists (
            select 1 from pg_policies p
             where p.schemaname = 'public' and p.tablename = t
               and regexp_replace(lower(coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '')),
                                  '"?' || lower(eds) || '"?', '', 'g') ~ 'authorized_editors'
        ) into bad;
        continue when not bad;

        is_admin_check := format(
            'exists (select 1 from public.%I e
                     where lower(e.email) = lower(auth.email())
                       and coalesce(e.role, case when e.is_admin then ''admin'' else ''editor'' end) = ''admin'')',
            eds);

        execute format('drop policy if exists "Admin Management" on public.%I', t);
        execute format(
            'create policy "Admin Management" on public.%I
             for all to authenticated using (%s) with check (%s)', t, is_admin_check, is_admin_check);

        execute format('drop policy if exists "Owner Delete" on public.%I', t);
        execute format(
            'create policy "Owner Delete" on public.%I
             for delete to authenticated using (%s)', t, is_admin_check);

        if exists (select 1 from pg_policies p
                    where p.schemaname = 'public' and p.tablename = t and p.policyname = 'Owner Access'
                      and lower(coalesce(p.qual, '')) ~ 'authorized_editors') then
            execute format('drop policy "Owner Access" on public.%I', t);
            execute format(
                'create policy "Owner Access" on public.%I
                 for select to authenticated using (%s or lower(email) = lower(auth.email()))', t, is_admin_check);
        end if;
    end loop;
end $$;

-- B. Editors tables that read another project's editors (RNO02 -> SLC1).
--    Same rules as sync/editor_policies.sql, only on the tables at fault.
do $$
declare
    t text;
    is_admin_check text;
begin
    for t in
        select distinct p.tablename from pg_policies p
         where p.schemaname = 'public' and p.tablename like '%authorized_editors' and p.cmd in ('INSERT', 'UPDATE')
           and regexp_replace(lower(coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '')),
                              '"?' || lower(p.tablename) || '"?', '', 'g') ~ 'authorized_editors'
    loop
        is_admin_check := format(
            'exists (select 1 from public.%I e
                     where lower(e.email) = lower(auth.email())
                       and coalesce(e.role, case when e.is_admin then ''admin'' else ''editor'' end) = ''admin'')',
            t);

        execute format('drop policy if exists "Allow admin to add new editors" on public.%I', t);
        execute format(
            'create policy "Allow admin to add new editors" on public.%I
             for insert to authenticated with check (%s)', t, is_admin_check);

        execute format('drop policy if exists "Allow admin to update editors" on public.%I', t);
        execute format(
            'create policy "Allow admin to update editors" on public.%I
             for update to authenticated using (%s) with check (%s)', t, is_admin_check, is_admin_check);
    end loop;
end $$;

-- C. launchpad_memberships: only an admin of the project can add or change
--    its memberships. lp_project_role() reads the project's own editors
--    table (sync/feedback.sql). New projects' first admins are added by
--    lp_create_project(), which runs as the owner and is not affected.
drop policy if exists "Authenticated users can insert memberships" on public.launchpad_memberships;
drop policy if exists "Project admins can add memberships" on public.launchpad_memberships;
create policy "Project admins can add memberships" on public.launchpad_memberships
    for insert to authenticated
    with check (public.lp_project_role(project_key) = 'admin');

drop policy if exists "Project admins can update memberships" on public.launchpad_memberships;
create policy "Project admins can update memberships" on public.launchpad_memberships
    for update to authenticated
    using (public.lp_project_role(project_key) = 'admin')
    with check (public.lp_project_role(project_key) = 'admin');

-- D. BackEndData: hide rule restrictive, keep-deleted-line trigger present.
--    Same rule and trigger as sync/schedule_line_status.sql step 4.
do $$
declare
    t text;
begin
    for t in
        select tablename from pg_tables
         where schemaname = 'public' and tablename like '%BackEndData'
    loop
        if exists (select 1 from pg_policies p
                    where p.schemaname = 'public' and p.tablename = t
                      and p.policyname = 'Hide non-live schedule lines' and p.permissive <> 'RESTRICTIVE') then
            execute format('drop policy "Hide non-live schedule lines" on public.%I', t);
            execute format(
                'create policy "Hide non-live schedule lines" on public.%I
                 as restrictive for select
                 using (line_status = ''live'' or current_setting(''launchpad.show_removed'', true) = ''on'')', t);
        end if;
        if exists (select 1 from information_schema.columns
                    where table_schema = 'public' and table_name = t and column_name = 'line_status')
           and not exists (select 1 from pg_trigger g
                            where g.tgrelid = format('public.%I', t)::regclass and g.tgname = 'trg_keep_deleted_line') then
            execute format(
                'create trigger trg_keep_deleted_line before delete on public.%I
                 for each row execute function lp_schedule_keep_deleted_line()', t);
        end if;
    end loop;
end $$;

-- E. Deletion log trigger where missing. Same trigger as
--    sync/deletion_audit.sql, told its own project's key.
do $$
declare
    proj record;
    t text;
begin
    for proj in select project_key, table_prefix from public.launchpad_projects
                 where coalesce(table_prefix, '') <> '' loop
        foreach t in array array[proj.table_prefix || 'BackEndData', proj.table_prefix || 'schedule_items'] loop
            if to_regclass(format('public.%I', t)) is not null
               and not exists (select 1 from pg_trigger g
                                where g.tgrelid = format('public.%I', t)::regclass and g.tgname = 'trg_log_deletion') then
                execute format(
                    'create trigger trg_log_deletion after delete on public.%I
                     for each row execute function log_backend_data_deletion(%L)', t, proj.project_key);
            end if;
        end loop;
    end loop;
end $$;

-- Afterwards: run step 1 again (it should return no rows), then
-- sync/rls_diagnostic.sql to confirm.
