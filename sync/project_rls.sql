-- Standard row-level security for every new project (ARC-732). Run once in
-- the Supabase SQL editor, after sync/rls_fixes.sql; safe to re-run.
--
-- Add new project (lp_create_project, sync/new_project.sql) copies each
-- table's rules from the project you pick. Whatever is wrong in that project
-- would be copied too (ARC-730 found access-request rules that checked the
-- shared editors table on every project). So after a project is added, this
-- puts its tables on the standard rules, whatever the source had:
--
--   * every one of its tables has RLS on. A table that had it off and has
--     no rules gets one open rule, so nothing using it stops working
--     (same as rls_fixes.sql G);
--   * {prefix}authorized_editors: anyone can check membership (sign-in
--     needs it); only the project's own admins add, change or remove
--     editors; each removal is copied to launchpad_removed_members, and the
--     last admin can't be removed;
--   * {prefix}access_requests: anyone can ask; only the project's admins
--     and the requester can read; only admins manage and remove;
--   * {prefix}BackEndData: the "Hide non-live schedule lines" rule is
--     restrictive; the keep-deleted-line and deletion log triggers are on,
--     told this project's key;
--   * {prefix}schedule_items: the deletion log trigger, told this key.
--
-- It runs by itself when a launchpad_projects row is added: the trigger at
-- the bottom waits until the end of that transaction, when Add new project
-- has made the tables. It does not change sync/new_project.sql.
--
-- For a project whose tables were made later or by hand, run:
--     select public.lp_apply_project_rls('KEY');
-- To check every project at once (changes nothing that is already right):
--     select project_key, public.lp_apply_project_rls(project_key) from launchpad_projects;

create or replace function public.lp_apply_project_rls(p_project_key text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
    prefix text;
    s text;
    t text;
    eds text;
    is_admin_check text;
    done text[] := '{}';
    has_fn boolean;
begin
    select table_prefix into prefix from launchpad_projects where project_key = p_project_key;
    if coalesce(prefix, '') = '' then
        raise exception 'No project %', p_project_key;
    end if;
    eds := prefix || 'authorized_editors';
    is_admin_check := format(
        'exists (select 1 from public.%I e
                 where lower(e.email) = lower(auth.email())
                   and coalesce(e.role, case when e.is_admin then ''admin'' else ''editor'' end) = ''admin'')',
        eds);

    -- 1. RLS on for each of the project's tables.
    foreach s in array array['authorized_editors', 'access_requests', 'edit_history', 'BackEndData',
                             'schedule_items', 'Assets', 'dropdownoptions',
                             'RequestedSeals', 'BrokenSeals', 'BreakRequests'] loop
        t := prefix || s;
        continue when to_regclass(format('public.%I', t)) is null;
        if not (select relrowsecurity from pg_class where oid = to_regclass(format('public.%I', t))) then
            if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t) then
                execute format('create policy "Open access (as before RLS)" on public.%I
                                for all to public using (true) with check (true)', t);
            end if;
            execute format('alter table public.%I enable row level security', t);
            done := done || (t || ': RLS on');
        end if;
    end loop;

    -- 2. Editors.
    if to_regclass(format('public.%I', eds)) is not null then
        execute format('drop policy if exists "Allow public to verify permissions" on public.%I', eds);
        execute format('create policy "Allow public to verify permissions" on public.%I
                        for select to anon, authenticated using (true)', eds);
        execute format('drop policy if exists "Allow admin to add new editors" on public.%I', eds);
        execute format('create policy "Allow admin to add new editors" on public.%I
                        for insert to authenticated with check (%s)', eds, is_admin_check);
        execute format('drop policy if exists "authenticated_can_update_members" on public.%I', eds);
        execute format('drop policy if exists "Allow admin to update editors" on public.%I', eds);
        execute format('create policy "Allow admin to update editors" on public.%I
                        for update to authenticated using (%s) with check (%s)', eds, is_admin_check, is_admin_check);
        execute format('drop policy if exists "Allow admin to remove editors" on public.%I', eds);
        execute format('create policy "Allow admin to remove editors" on public.%I
                        for delete to authenticated using (%s)', eds, is_admin_check);
        if to_regprocedure('public.lp_log_member_removal()') is not null then
            execute format('drop trigger if exists trg_log_member_removal on public.%I', eds);
            execute format('create trigger trg_log_member_removal before delete on public.%I
                            for each row execute function public.lp_log_member_removal(%L)', eds, p_project_key);
        end if;
        done := done || (eds || ': editor rules');
    end if;

    -- 3. Access requests.
    t := prefix || 'access_requests';
    if to_regclass(format('public.%I', t)) is not null and to_regclass(format('public.%I', eds)) is not null then
        execute format('drop policy if exists "Request Access" on public.%I', t);
        execute format('create policy "Request Access" on public.%I
                        for insert to anon, authenticated with check (true)', t);
        execute format('drop policy if exists "Owner Access" on public.%I', t);
        execute format('create policy "Owner Access" on public.%I
                        for select to authenticated using (%s or lower(email) = lower(auth.email()))', t, is_admin_check);
        execute format('drop policy if exists "Admin Management" on public.%I', t);
        execute format('create policy "Admin Management" on public.%I
                        for all to authenticated using (%s) with check (%s)', t, is_admin_check, is_admin_check);
        execute format('drop policy if exists "Owner Delete" on public.%I', t);
        execute format('create policy "Owner Delete" on public.%I
                        for delete to authenticated using (%s)', t, is_admin_check);
        done := done || (t || ': request rules');
    end if;

    -- 4. Schedule lines.
    t := prefix || 'BackEndData';
    if to_regclass(format('public.%I', t)) is not null then
        if exists (select 1 from information_schema.columns
                    where table_schema = 'public' and table_name = t and column_name = 'line_status') then
            execute format('drop policy if exists "Hide non-live schedule lines" on public.%I', t);
            execute format('create policy "Hide non-live schedule lines" on public.%I
                            as restrictive for select
                            using (line_status = ''live'' or current_setting(''launchpad.show_removed'', true) = ''on'')', t);
            if to_regprocedure('public.lp_schedule_keep_deleted_line()') is not null then
                execute format('drop trigger if exists trg_keep_deleted_line on public.%I', t);
                execute format('create trigger trg_keep_deleted_line before delete on public.%I
                                for each row execute function public.lp_schedule_keep_deleted_line()', t);
            end if;
        end if;
        done := done || (t || ': schedule rules');
    end if;
    has_fn := to_regprocedure('public.log_backend_data_deletion()') is not null;
    foreach t in array array[prefix || 'BackEndData', prefix || 'schedule_items'] loop
        if has_fn and to_regclass(format('public.%I', t)) is not null then
            execute format('drop trigger if exists trg_log_deletion on public.%I', t);
            execute format('create trigger trg_log_deletion after delete on public.%I
                            for each row execute function public.log_backend_data_deletion(%L)', t, p_project_key);
            done := done || (t || ': deletion log');
        end if;
    end loop;

    return to_jsonb(done);
end $$;

-- Only the SQL editor and the trigger below run it.
revoke all on function public.lp_apply_project_rls(text) from public, anon, authenticated;

-- Runs lp_apply_project_rls for a new launchpad_projects row when its
-- transaction ends, after lp_create_project has made the tables. security
-- definer, because the transaction belongs to whoever pressed Create.
create or replace function public.lp__project_rls_on_create()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if coalesce(NEW.table_prefix, '') <> '' then
        perform public.lp_apply_project_rls(NEW.project_key);
    end if;
    return null;
end $$;

revoke all on function public.lp__project_rls_on_create() from public, anon, authenticated;

drop trigger if exists trg_project_rls on public.launchpad_projects;
create constraint trigger trg_project_rls
    after insert on public.launchpad_projects
    deferrable initially deferred
    for each row execute function public.lp__project_rls_on_create();
