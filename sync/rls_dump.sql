-- LaunchPad row-level security dump. READ-ONLY. One row per table in public:
-- RLS on/off, grants to the API roles, and every rule with its condition.
-- Run in the Supabase SQL editor, then Export > CSV.
select c.relname as table_name,
       c.relrowsecurity as rls_on,
       c.relforcerowsecurity as rls_forced,
       (select string_agg(distinct g.grantee || ':' || g.privilege_type, ', ' order by g.grantee || ':' || g.privilege_type)
          from information_schema.role_table_grants g
         where g.table_schema = 'public' and g.table_name = c.relname
           and g.grantee in ('anon', 'authenticated')) as api_grants,
       (select string_agg(format('[%s %s to %s%s] USING (%s) CHECK (%s)', p.policyname, p.cmd,
                                 array_to_string(p.roles, ','), case when p.permissive = 'RESTRICTIVE' then ', restrictive' else '' end,
                                 coalesce(p.qual, '-'), coalesce(p.with_check, '-')), E'\n' order by p.cmd, p.policyname)
          from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policies,
       (select string_agg(tg.tgname, ', ') from pg_trigger tg where tg.tgrelid = c.oid and not tg.tgisinternal) as triggers
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relkind in ('r', 'p')
 order by c.relname;
