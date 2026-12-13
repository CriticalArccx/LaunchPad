-- LaunchPad row-level security diagnostic. READ-ONLY: only SELECTs on the
-- catalogs and launchpad_projects; nothing is created or changed.
-- Run in the Supabase SQL editor. Returns one row per finding.
--
-- severity: high (wrong people can read/write, or a rule points at another
-- project), medium (rule drift or append-only gaps), info (worth a look).

with
sfx(suffix) as (
    select unnest(array['authorized_editors', 'access_requests', 'edit_history', 'BackEndData',
                        'schedule_items', 'Assets', 'dropdownoptions',
                        'RequestedSeals', 'BrokenSeals', 'BreakRequests'])
),
proj as (
    select project_key, table_prefix from public.launchpad_projects where coalesce(table_prefix, '') <> ''
),
tbl as (   -- every table in public, with its RLS flags
    select c.oid, c.relname as table_name, c.relrowsecurity as rls, c.relforcerowsecurity as forced
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p')
),
own as (   -- per-project tables: which project and suffix each belongs to
    select t.table_name, p.project_key, p.table_prefix, s.suffix
      from tbl t join proj p on true join sfx s on t.table_name = p.table_prefix || s.suffix
),
pol as (
    select p.tablename as table_name, p.policyname, p.cmd, p.permissive, p.roles,
           coalesce(p.qual, '') as qual, coalesce(p.with_check, '') as wc,
           lower(coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '')) as txt
      from pg_policies p where p.schemaname = 'public'
),
-- Every project table name and key, to look for in rule text.
names as (
    select p.project_key, p.table_prefix, lower(p.table_prefix || s.suffix) as tname
      from proj p cross join sfx s
),
-- How many projects have each rule on each kind of project table.
polcount as (
    select o.suffix, pol.policyname, pol.cmd, count(distinct o.project_key) as n
      from own o join pol on pol.table_name = o.table_name
     group by o.suffix, pol.policyname, pol.cmd
),
totals as (
    select suffix, count(distinct project_key) as total from own group by suffix
),
findings as (

    -- 1. RLS turned off on a table the API can reach.
    select case when exists (select 1 from information_schema.role_table_grants g
                              where g.table_schema = 'public' and g.table_name = t.table_name
                                and g.grantee in ('anon', 'authenticated')
                                and g.privilege_type in ('INSERT', 'UPDATE', 'DELETE'))
                then 'high' else 'medium' end as severity,
           'rls_off' as check_name, t.table_name, null::text as policy,
           'Row-level security is OFF: anyone with the API key and a grant can read'
           || ' (and write, if granted) every row.' as detail
      from tbl t where not t.rls

    union all
    -- 2. RLS on but no policies: the browser can't use the table at all.
    select 'info', 'rls_no_policies', t.table_name, null,
           'RLS is on with no policies, so only the service role and security-definer functions can use it. Fine if intended.'
      from tbl t
     where t.rls and not exists (select 1 from pol where pol.table_name = t.table_name)

    union all
    -- 3. A project's table whose rule names ANOTHER project's table or key.
    select 'high', 'cross_project_rule', o.table_name, pol.policyname,
           format('%s rule refers to %s''s %s (%s). Rows are allowed or blocked by the wrong project''s data.',
                  pol.cmd, n.project_key,
                  case when pol.txt ~ ('(^|[^a-z0-9_])' || n.tname || '($|[^a-z0-9_])') then 'table ' || n.tname else 'key' end,
                  left(pol.qual || case when pol.wc <> '' then ' / CHECK ' || pol.wc else '' end, 300))
      from own o
      join pol on pol.table_name = o.table_name
      join names n on n.project_key <> o.project_key
     where pol.txt ~ ('(^|[^a-z0-9_])' || n.tname || '($|[^a-z0-9_])')
        or pol.txt like '%''' || lower(n.project_key) || '''%'

    union all
    -- 4. A shared (launchpad_*) table whose rule depends on one project's table.
    select 'high', 'shared_rule_uses_project_table', pol.table_name, pol.policyname,
           format('%s rule on a shared table reads %s, so it only works for project %s.', pol.cmd, n.tname, n.project_key)
      from pol join names n on pol.txt ~ ('(^|[^a-z0-9_])' || n.tname || '($|[^a-z0-9_])')
     where pol.table_name not in (select table_name from own)

    union all
    -- 5. Triggers and foreign keys that point at another project.
    select 'high', 'cross_project_trigger', o.table_name, tg.tgname,
           'Trigger refers to project ' || n.project_key || ': ' || left(pg_get_triggerdef(tg.oid), 300)
      from own o
      join tbl t on t.table_name = o.table_name
      join pg_trigger tg on tg.tgrelid = t.oid and not tg.tgisinternal
      join names n on n.project_key <> o.project_key
     where lower(pg_get_triggerdef(tg.oid)) ~ ('(^|[^a-z0-9_])' || n.tname || '($|[^a-z0-9_])')
        or lower(pg_get_triggerdef(tg.oid)) like '%''' || lower(n.project_key) || '''%'
    union all
    select 'high', 'cross_project_foreign_key', o.table_name, con.conname,
           'Foreign key points at project ' || n.project_key || ': ' || pg_get_constraintdef(con.oid)
      from own o
      join tbl t on t.table_name = o.table_name
      join pg_constraint con on con.conrelid = t.oid and con.contype = 'f'
      join names n on n.project_key <> o.project_key
     where lower(pg_get_constraintdef(con.oid)) ~ ('(^|[^a-z0-9_])' || n.tname || '($|[^a-z0-9_])')

    union all
    -- 6. Writes open to everyone (anon / public role, or an always-true check).
    select case when pol.roles && array['anon', 'public']::name[] then 'high' else 'medium' end,
           'open_write', pol.table_name, pol.policyname,
           format('%s allowed for %s with %s.', pol.cmd, array_to_string(pol.roles, ', '),
                  case when pol.qual in ('', 'true') and pol.wc in ('', 'true') then 'no condition (always true)'
                       else 'condition: ' || left(pol.qual || ' ' || pol.wc, 200) end)
      from pol
     where pol.cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')
       and (pol.roles && array['anon', 'public']::name[] or (pol.qual in ('', 'true') and pol.wc in ('', 'true')))

    union all
    -- 7. Delete rules (LaunchPad is append-only: no hard deletes). Tables
    --    whose delete trigger keeps a copy of each removed row are only info.
    select case when kept.tgname is not null then 'info' else 'medium' end,
           'delete_allowed', pol.table_name, pol.policyname,
           format('%s rule lets %s delete rows. %s', pol.cmd, array_to_string(pol.roles, ', '),
                  case when kept.tgname is not null then 'Each removed row is kept by trigger ' || kept.tgname || '.'
                       else 'LaunchPad is append-only.' end)
      from pol
      left join lateral (
          select g.tgname::text as tgname from tbl t join pg_trigger g on g.tgrelid = t.oid
           where t.table_name = pol.table_name
             and g.tgname in ('trg_keep_deleted_line', 'trg_log_deletion', 'trg_log_member_removal')
           order by 1 limit 1) kept on true
     where pol.cmd in ('DELETE', 'ALL')

    union all
    -- 8. Editors tables whose admin check reads another table (editor_policies.sql).
    select 'high', 'editors_rule_not_own_table', pol.table_name, pol.policyname,
           'Editors rule checks a different authorized_editors table: ' || left(pol.qual || ' ' || pol.wc, 300)
      from pol
     where pol.table_name like '%authorized_editors'
       and pol.cmd in ('INSERT', 'UPDATE')
       and regexp_replace(pol.txt, '(^|[^a-z0-9_])' || lower(pol.table_name) || '($|[^a-z0-9_])', ' ', 'g') ~ 'authorized_editors'

    union all
    -- 9. A project's table whose rules differ from what most projects have
    --    for the same table (missing or extra rules after copying).
    select 'medium', 'rules_differ_from_other_projects', o.table_name, c.policyname,
           format('Missing %s rule "%s", which %s of %s projects have on their %s table.', c.cmd, c.policyname, c.n, tt.total, o.suffix)
      from own o
      join polcount c on c.suffix = o.suffix
      join totals tt on tt.suffix = o.suffix
     where c.n * 2 > tt.total
       and not exists (select 1 from pol p2 where p2.table_name = o.table_name and p2.policyname = c.policyname and p2.cmd = c.cmd)
    union all
    select 'medium', 'rules_differ_from_other_projects', o.table_name, pol.policyname,
           format('Extra %s rule "%s": only %s of %s projects have it on their %s table. Condition: %s',
                  pol.cmd, pol.policyname, c.n, tt.total, o.suffix, left(pol.qual || ' ' || pol.wc, 200))
      from own o
      join pol on pol.table_name = o.table_name
      join polcount c on c.suffix = o.suffix and c.policyname = pol.policyname and c.cmd = pol.cmd
      join totals tt on tt.suffix = o.suffix
     where c.n * 2 <= tt.total and tt.total > 2

    union all
    -- 10. Projects missing a table most projects have (schedule_items is only
    --     for projects not on the unified schedule, so it is left out).
    select 'info', 'missing_project_table', p.table_prefix || s.suffix, null,
           'Project ' || p.project_key || ' has no ' || s.suffix || ' table.'
      from proj p cross join sfx s
     where s.suffix <> 'schedule_items'
       and not exists (select 1 from tbl where tbl.table_name = p.table_prefix || s.suffix)

    union all
    -- 11. Tables that look like a project's but match no project (left over).
    select 'info', 'orphan_project_table', t.table_name, null,
           'Ends in ' || s.suffix || ' but no project has this prefix.'
      from tbl t join sfx s on t.table_name like '%' || s.suffix
     where t.table_name <> s.suffix
       and t.table_name not in (select table_name from own)
       and t.table_name not like 'launchpad%'

    union all
    -- 12. Security-definer functions that name one project's table.
    select 'medium', 'function_uses_project_table', null, f.proname,
           'Security-definer function reads ' || n.tname || ' (project ' || n.project_key || ') by name.'
      from pg_proc f join pg_namespace ns on ns.oid = f.pronamespace and ns.nspname = 'public'
      join names n on lower(f.prosrc) ~ ('(^|[^a-z0-9_])' || n.tname || '($|[^a-z0-9_])')
     where f.prosecdef

    union all
    -- 13. A project's table whose rule reads an old SHARED table of the same
    --     kind (e.g. plain authorized_editors) instead of the project's own.
    --     Admins listed only in the project's own table are then refused.
    select 'high', 'rule_uses_shared_table', o.table_name, pol.policyname,
           format('%s rule reads the shared table %s, not %s. People listed only in the project''s own table are refused; people in the shared table pass on every project. %s',
                  pol.cmd, s.suffix, o.table_prefix || s.suffix, left(pol.qual || ' ' || pol.wc, 200))
      from own o
      join pol on pol.table_name = o.table_name
      join sfx s on exists (select 1 from tbl where tbl.table_name = s.suffix)
     where pol.txt ~ ('(^|[^a-z0-9_"])' || lower(s.suffix) || '($|[^a-z0-9_])')

    union all
    -- 14. Same rule as other projects but a different kind: a permissive
    --     "hide" rule hides nothing, because another rule already allows.
    select 'high', 'rule_kind_differs', o.table_name, pol.policyname,
           format('Rule is %s here but %s on %s of %s projects'' %s tables.',
                  pol.permissive, m.permissive, m.n, tt.total, o.suffix)
      from own o
      join pol on pol.table_name = o.table_name
      join totals tt on tt.suffix = o.suffix
      join (select o2.suffix, p2.policyname, p2.cmd, p2.permissive, count(distinct o2.project_key) as n
              from own o2 join pol p2 on p2.table_name = o2.table_name
             group by 1, 2, 3, 4) m
        on m.suffix = o.suffix and m.policyname = pol.policyname and m.cmd = pol.cmd
     where m.permissive <> pol.permissive and m.n * 2 > tt.total

    union all
    -- 15. A trigger most projects have on this kind of table, missing here
    --     (e.g. the deletion log or the keep-deleted-lines trigger).
    select 'medium', 'trigger_missing', o.table_name, tc.tgname,
           format('No "%s" trigger, which %s of %s projects have on their %s table.', tc.tgname, tc.n, tt.total, o.suffix)
      from own o
      join totals tt on tt.suffix = o.suffix
      join (select o2.suffix, tg.tgname::text as tgname, count(distinct o2.project_key) as n
              from own o2 join tbl t2 on t2.table_name = o2.table_name
              join pg_trigger tg on tg.tgrelid = t2.oid and not tg.tgisinternal
             group by 1, 2) tc on tc.suffix = o.suffix
      join tbl t on t.table_name = o.table_name
     where tc.n * 2 > tt.total
       and not exists (select 1 from pg_trigger x where x.tgrelid = t.oid and x.tgname = tc.tgname)
)
select distinct severity, check_name, table_name, policy, detail,
       case severity when 'high' then 1 when 'medium' then 2 else 3 end as rank
  from findings
 order by rank, check_name, table_name, policy;
