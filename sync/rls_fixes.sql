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
--   F. access_requests was readable by anyone with the anon key (every
--      requester's email and company). Now only the project's admins and
--      the requester can read it. The request form's "already requested?"
--      check uses lp_access_request_pending(), which needs the project's
--      access code and answers only yes or no.
--   G. Tables with RLS off get RLS on, with one open rule that allows what
--      the API roles could already do, so nothing that uses them stops
--      working. (Tables Supabase owns, e.g. wrappers_fdw_stats, are skipped.)
--   H. Remove member did nothing: there was no DELETE rule on the editors
--      tables or launchpad_memberships. Project admins can now remove
--      members. Every removed row is first copied to launchpad_removed_members
--      (who, by whom, when), so the history is kept, and the project's
--      last admin can't be removed.
--
-- Not changed here (by decision): writes open to the anon key on
-- per-project data tables and on the shared settings tables.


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
   and not exists (select 1 from pg_trigger g where g.tgrelid = to_regclass(format('public.%I', t.tablename))
                      and g.tgname = 'trg_keep_deleted_line')
union all
-- E. deletion log trigger missing
select 'E', t.tablename, 'trg_log_deletion', 'trigger missing'
  from pg_tables t
  join proj on t.tablename in (proj.table_prefix || 'BackEndData', proj.table_prefix || 'schedule_items')
 where t.schemaname = 'public'
   and not exists (select 1 from pg_trigger g where g.tgrelid = to_regclass(format('public.%I', t.tablename))
                      and g.tgname = 'trg_log_deletion')
union all
-- F. access_requests read rule not yet limited to admins and the requester
select 'F', p.tablename, p.policyname, 'readable by ' || array_to_string(p.roles, ', ') || ' where ' || coalesce(p.qual, '-')
  from pg_policies p join proj on p.tablename = proj.table_prefix || 'access_requests'
 where p.schemaname = 'public' and p.cmd = 'SELECT'
   and not (lower(coalesce(p.qual, '')) ~ ('"?' || lower(proj.table_prefix) || 'authorized_editors"?')
            and lower(coalesce(p.qual, '')) ~ 'auth\.email\(\)')
union all
select 'F', 'lp_access_request_pending()', '(function)', 'will be added'
 where to_regprocedure('public.lp_access_request_pending(text,text)') is null
union all
-- G. RLS off
select 'G', c.relname, '(RLS off)', 'will turn RLS on with one open rule'
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity
union all
-- H. no remove rule on editors tables / memberships
select 'H', t.tablename, '(no DELETE rule)', 'will add a remove rule and the removal log'
  from pg_tables t
 where t.schemaname = 'public'
   and (t.tablename in (select table_prefix || 'authorized_editors' from proj)
        or t.tablename = 'launchpad_memberships')
   and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = t.tablename
                      and p.cmd in ('DELETE', 'ALL'))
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
                            where g.tgrelid = to_regclass(format('public.%I', t)) and g.tgname = 'trg_keep_deleted_line') then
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
                                where g.tgrelid = to_regclass(format('public.%I', t)) and g.tgname = 'trg_log_deletion') then
                execute format(
                    'create trigger trg_log_deletion after delete on public.%I
                     for each row execute function log_backend_data_deletion(%L)', t, proj.project_key);
            end if;
        end loop;
    end loop;
end $$;

-- F. access_requests: readable only by the project's admins and the
--    requester. The app's reads all fit: admins load the request lists, and
--    a signed-in person checks for their own pending upgrade request.
do $$
declare
    proj record;
    t text;
    eds text;
    is_admin_check text;
begin
    for proj in select project_key, table_prefix from public.launchpad_projects
                 where coalesce(table_prefix, '') <> '' loop
        t := proj.table_prefix || 'access_requests';
        eds := proj.table_prefix || 'authorized_editors';
        continue when to_regclass(format('public.%I', t)) is null
                   or to_regclass(format('public.%I', eds)) is null;
        continue when not exists (
            select 1 from pg_policies p
             where p.schemaname = 'public' and p.tablename = t and p.cmd = 'SELECT'
               and not (lower(coalesce(p.qual, '')) ~ ('"?' || lower(eds) || '"?')
                        and lower(coalesce(p.qual, '')) ~ 'auth\.email\(\)'));

        is_admin_check := format(
            'exists (select 1 from public.%I e
                     where lower(e.email) = lower(auth.email())
                       and coalesce(e.role, case when e.is_admin then ''admin'' else ''editor'' end) = ''admin'')',
            eds);
        execute format('drop policy if exists "Owner Access" on public.%I', t);
        execute format(
            'create policy "Owner Access" on public.%I
             for select to authenticated using (%s or lower(email) = lower(auth.email()))', t, is_admin_check);
    end loop;
end $$;

-- The request form's duplicate check. Needs the project's access code (the
-- same code the form already asks for) and returns only true or false, so
-- it can't be used to list requests.
create or replace function public.lp_access_request_pending(p_access_code text, p_email text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
    prefix text;
    found boolean;
begin
    select table_prefix into prefix from launchpad_projects
     where access_code = p_access_code and coalesce(p_access_code, '') <> '';
    if prefix is null then
        return false;
    end if;
    execute format('select exists (select 1 from public.%I where lower(email) = lower($1))',
                   prefix || 'access_requests')
       into found using p_email;
    return found;
exception when undefined_table then
    return false;
end $$;

revoke all on function public.lp_access_request_pending(text, text) from public;
grant execute on function public.lp_access_request_pending(text, text) to anon, authenticated;

-- G. RLS on for every table in public that has it off, with one open rule,
--    so whatever reads or writes them today keeps working. Supabase-owned
--    tables can't be altered from here and are skipped with a notice.
do $$
declare
    t text;
begin
    for t in
        select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity
    loop
        begin
            execute format('drop policy if exists "Open access (as before RLS)" on public.%I', t);
            execute format(
                'create policy "Open access (as before RLS)" on public.%I
                 for all to public using (true) with check (true)', t);
            execute format('alter table public.%I enable row level security', t);
        exception when insufficient_privilege then
            raise notice 'Skipped %: owned by Supabase, not this project''s role.', t;
        end;
    end loop;
end $$;

-- H. Remove member. Removed rows are copied here first, so nothing is lost.
create table if not exists public.launchpad_removed_members (
    id bigserial primary key,
    project_key text,
    source_table text not null,
    email text,
    row_data jsonb not null,
    removed_by text,
    removed_at timestamptz not null default now()
);
alter table public.launchpad_removed_members enable row level security;
drop policy if exists "Project admins can read removed members" on public.launchpad_removed_members;
create policy "Project admins can read removed members" on public.launchpad_removed_members
    for select to authenticated using (public.lp_project_role(project_key) = 'admin');
-- No write rule, on purpose: only the trigger below adds rows.

-- Runs before each removal. On an editors table it refuses to remove the
-- project's last admin. Then it copies the row to launchpad_removed_members.
-- security definer so the copy is always written.
create or replace function public.lp_log_member_removal() returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
    others int;
    old_role text := coalesce(to_jsonb(OLD)->>'role',
                              case when (to_jsonb(OLD)->>'is_admin')::boolean then 'admin' else 'editor' end);
begin
    if TG_TABLE_NAME like '%authorized_editors' and old_role = 'admin' then
        execute format(
            'select count(*) from public.%I
              where coalesce(role, case when is_admin then ''admin'' else ''editor'' end) = ''admin''
                and lower(email) <> lower($1)', TG_TABLE_NAME)
           into others using OLD.email;
        if others = 0 then
            raise exception 'This is the project''s last admin. Make someone else an admin before removing them.';
        end if;
    end if;
    insert into launchpad_removed_members (project_key, source_table, email, row_data, removed_by)
    values (coalesce(TG_ARGV[0], to_jsonb(OLD)->>'project_key'), TG_TABLE_NAME, OLD.email, to_jsonb(OLD), auth.email());
    return OLD;
end $$;

-- Rule and trigger on each project's editors table: its own admins remove.
do $$
declare
    proj record;
    t text;
    is_admin_check text;
begin
    for proj in select project_key, table_prefix from public.launchpad_projects
                 where coalesce(table_prefix, '') <> '' loop
        t := proj.table_prefix || 'authorized_editors';
        continue when to_regclass(format('public.%I', t)) is null;
        is_admin_check := format(
            'exists (select 1 from public.%I e
                     where lower(e.email) = lower(auth.email())
                       and coalesce(e.role, case when e.is_admin then ''admin'' else ''editor'' end) = ''admin'')',
            t);
        execute format('drop policy if exists "Allow admin to remove editors" on public.%I', t);
        execute format(
            'create policy "Allow admin to remove editors" on public.%I
             for delete to authenticated using (%s)', t, is_admin_check);
        execute format('drop trigger if exists trg_log_member_removal on public.%I', t);
        execute format(
            'create trigger trg_log_member_removal before delete on public.%I
             for each row execute function public.lp_log_member_removal(%L)', t, proj.project_key);
    end loop;
end $$;

-- Memberships: a project admin removes them, or a person removes their own
-- (so an admin who removes themselves also drops their picker entry).
drop policy if exists "Project admins can remove memberships" on public.launchpad_memberships;
create policy "Project admins can remove memberships" on public.launchpad_memberships
    for delete to authenticated
    using (public.lp_project_role(project_key) = 'admin' or lower(email) = lower(auth.email()));
drop trigger if exists trg_log_member_removal on public.launchpad_memberships;
create trigger trg_log_member_removal before delete on public.launchpad_memberships
    for each row execute function public.lp_log_member_removal();

-- Afterwards: run step 1 again. It should list only the membership rules
-- (C), which shows the new ones. Then run sync/rls_diagnostic.sql to confirm.
