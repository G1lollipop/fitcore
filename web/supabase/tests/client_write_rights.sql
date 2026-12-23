-- What can a browser do past the app? Read-only, safe to run at any time.
--
-- Lists every table or view in `public` that `anon` or `authenticated` can
-- write, every function there they can call, and every policy that would let
-- them write to Storage or Realtime. After 20261223150300 no row is expected;
-- before it, exactly the five tables chat_messages, daily_stats, food_logs,
-- user_settings and workout_logs, each for `authenticated`.
--
-- Left out: what belongs to an extension, and trigger functions, which cannot
-- be called.
with client(role_name) as (values ('anon'), ('authenticated'))
select 'table' as kind, c.relname::text as name, client.role_name,
       concat_ws(', ',
         case when has_any_column_privilege(client.role_name, c.oid, 'insert') then 'insert' end,
         case when has_any_column_privilege(client.role_name, c.oid, 'update') then 'update' end,
         case when has_table_privilege(client.role_name, c.oid, 'delete') then 'delete' end,
         case when has_table_privilege(client.role_name, c.oid, 'truncate') then 'truncate' end
       ) as rights
  from pg_catalog.pg_class as c
  cross join client
 where c.relnamespace = 'public'::regnamespace
   and c.relkind in ('r', 'p', 'v', 'm', 'f')
   and (has_any_column_privilege(client.role_name, c.oid, 'insert, update')
     or has_table_privilege(client.role_name, c.oid, 'delete, truncate'))
   and not exists (select 1 from pg_catalog.pg_depend as d
     where d.classid = 'pg_catalog.pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
union all
select 'function', p.oid::regprocedure::text, client.role_name,
       case when p.prosecdef then 'execute, with the rights of its owner'
            else 'execute, with the rights of the caller' end
  from pg_catalog.pg_proc as p
  cross join client
 where p.pronamespace = 'public'::regnamespace
   and p.prorettype not in ('trigger'::regtype, 'event_trigger'::regtype)
   and has_function_privilege(client.role_name, p.oid, 'execute')
   and not exists (select 1 from pg_catalog.pg_depend as d
     where d.classid = 'pg_catalog.pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
union all
select 'policy', o.schemaname || '.' || o.tablename || ': ' || o.policyname, r.role_name::text, o.cmd
  from pg_catalog.pg_policies as o
  cross join unnest(o.roles) as r(role_name)
 where o.schemaname in ('storage', 'realtime')
   and o.cmd <> 'SELECT'
   and r.role_name in ('anon', 'authenticated', 'public')
 order by 1, 2, 3;
