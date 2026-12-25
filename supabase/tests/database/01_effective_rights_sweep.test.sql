-- T8: effective-rights sweep over every object in schema `lift_tracker`
-- (ADR-003, ADR-005, ADR-012). Fails if a table, column, sequence, function,
-- view, policy or default ACL drifts outside the checked-in allow list.
-- After tfh-admin's supabase/tests/database/01_effective_rights_sweep.test.sql.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path to extensions, public;

-- A role with no grants, standing in for any other role on the shared
-- project (for example another tool's backup role). Rolled back at the end.
create role lift_tracker_audit_standin nologin noinherit;

select plan(18);

select has_schema('lift_tracker', 'T8: schema lift_tracker exists');

select is(
  (
    select coalesce(array_agg(c.relname::text order by c.relname), '{}'::text[])
    from pg_catalog.pg_class as c
    join pg_catalog.pg_namespace as n on n.oid = c.relnamespace
    where n.nspname = 'lift_tracker'
      and c.relkind in ('r', 'p')
  ),
  array['allowed_users', 'body_metrics', 'routine_templates', 'workouts'],
  'T8: the table inventory matches the checked-in list'
);

select is(
  (
    select count(*)::integer
    from pg_catalog.pg_class as c
    join pg_catalog.pg_namespace as n on n.oid = c.relnamespace
    where n.nspname = 'lift_tracker'
      and c.relkind in ('r', 'p')
      and not c.relrowsecurity
  ),
  0,
  'T8: row-level security is on for every table'
);

select is(
  (
    select count(*)::integer
    from pg_catalog.pg_class as c
    join pg_catalog.pg_namespace as n on n.oid = c.relnamespace
    where n.nspname = 'lift_tracker'
      and c.relkind in ('v', 'm', 'f')
  ),
  0,
  'T8: no views, materialized views or foreign tables (each would need its own audit)'
);

select is(
  (
    select count(*)::integer
    from (values ('public'), ('anon'), ('service_role'), ('lift_tracker_audit_standin')) as r(role_name)
    cross join (values ('USAGE'), ('CREATE')) as p(priv)
    where pg_catalog.has_schema_privilege(r.role_name, 'lift_tracker', p.priv)
  ),
  0,
  'T8: PUBLIC, anon, service_role and an ungranted role have no rights on the schema'
);

select ok(
  pg_catalog.has_schema_privilege('authenticated', 'lift_tracker', 'USAGE')
  and not pg_catalog.has_schema_privilege('authenticated', 'lift_tracker', 'CREATE'),
  'T8: authenticated has USAGE on the schema, never CREATE'
);

select is(
  (
    select count(*)::integer
    from pg_catalog.pg_class as c
    join pg_catalog.pg_namespace as n on n.oid = c.relnamespace
    cross join (values ('public'), ('anon'), ('service_role'), ('lift_tracker_audit_standin')) as r(role_name)
    cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')) as p(priv)
    where n.nspname = 'lift_tracker'
      and c.relkind in ('r', 'p')
      and pg_catalog.has_table_privilege(r.role_name, c.oid, p.priv)
  ),
  0,
  'T8: PUBLIC, anon, service_role and an ungranted role have no table privileges'
);

select is(
  (
    select count(*)::integer
    from pg_catalog.pg_class as c
    join pg_catalog.pg_namespace as n on n.oid = c.relnamespace
    join pg_catalog.pg_attribute as a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    cross join (values ('public'), ('anon'), ('service_role'), ('lift_tracker_audit_standin')) as r(role_name)
    cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('REFERENCES')) as p(priv)
    where n.nspname = 'lift_tracker'
      and c.relkind in ('r', 'p')
      and pg_catalog.has_column_privilege(r.role_name, c.oid, a.attnum, p.priv)
  ),
  0,
  'T8: PUBLIC, anon, service_role and an ungranted role have no column privileges'
);

select is(
  (
    select coalesce(array_agg(c.relname || ':' || p.priv order by c.relname, p.priv), '{}'::text[])
    from pg_catalog.pg_class as c
    join pg_catalog.pg_namespace as n on n.oid = c.relnamespace
    cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')) as p(priv)
    where n.nspname = 'lift_tracker'
      and c.relkind in ('r', 'p')
      and pg_catalog.has_table_privilege('authenticated', c.oid, p.priv)
  ),
  array[
    'body_metrics:DELETE',
    'body_metrics:INSERT',
    'body_metrics:SELECT',
    'body_metrics:UPDATE',
    'routine_templates:DELETE',
    'routine_templates:INSERT',
    'routine_templates:SELECT',
    'routine_templates:UPDATE',
    'workouts:DELETE',
    'workouts:INSERT',
    'workouts:SELECT'
  ],
  'T8: authenticated has exactly these table privileges: none on allowed_users, no UPDATE on workouts'
);

-- Column UPDATE without the table's: exactly what an edit may change (ADR-012).
select is(
  (
    select coalesce(array_agg(a.attname::text order by a.attname), '{}'::text[])
    from pg_catalog.pg_attribute as a
    where a.attrelid = 'lift_tracker.workouts'::regclass
      and a.attnum > 0
      and not a.attisdropped
      and pg_catalog.has_column_privilege('authenticated', a.attrelid, a.attnum, 'UPDATE')
  ),
  array['exercises', 'note', 'revision', 'title'],
  'T8: authenticated can update exactly these columns of workouts'
);

select is(
  (
    select count(*)::integer
    from pg_catalog.pg_attribute as a
    cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('REFERENCES')) as p(priv)
    where a.attrelid = 'lift_tracker.allowed_users'::regclass
      and a.attnum > 0
      and not a.attisdropped
      and pg_catalog.has_column_privilege('authenticated', a.attrelid, a.attnum, p.priv)
  ),
  0,
  'T8: authenticated has no column privileges on allowed_users'
);

select is(
  (
    select count(*)::integer
    from pg_catalog.pg_class as c
    join pg_catalog.pg_namespace as n on n.oid = c.relnamespace
    where n.nspname = 'lift_tracker'
      and c.relkind = 'S'
  ),
  0,
  'T8: the schema has no sequences'
);

select is(
  (
    select coalesce(
      array_agg(p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')' order by p.proname),
      '{}'::text[]
    )
    from pg_catalog.pg_proc as p
    join pg_catalog.pg_namespace as n on n.oid = p.pronamespace
    where n.nspname = 'lift_tracker'
  ),
  array['is_allowed()'],
  'T8: the function inventory matches the checked-in list'
);

select is(
  (
    select count(*)::integer
    from pg_catalog.pg_proc as p
    join pg_catalog.pg_namespace as n on n.oid = p.pronamespace
    cross join (values ('public'), ('anon'), ('service_role'), ('lift_tracker_audit_standin')) as r(role_name)
    where n.nspname = 'lift_tracker'
      and pg_catalog.has_function_privilege(r.role_name, p.oid, 'EXECUTE')
  ),
  0,
  'T8: PUBLIC, anon, service_role and an ungranted role cannot execute any function'
);

select is(
  (
    select coalesce(array_agg(p.proname::text order by p.proname), '{}'::text[])
    from pg_catalog.pg_proc as p
    join pg_catalog.pg_namespace as n on n.oid = p.pronamespace
    where n.nspname = 'lift_tracker'
      and pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE')
  ),
  array['is_allowed'],
  'T8: authenticated can execute is_allowed() only'
);

select is(
  (
    select count(*)::integer
    from pg_catalog.pg_proc as p
    join pg_catalog.pg_namespace as n on n.oid = p.pronamespace
    where n.nspname = 'lift_tracker'
      and p.prosecdef
      and not (coalesce(p.proconfig, '{}'::text[]) && array['search_path=', 'search_path=""'])
  ),
  0,
  'T8: every security definer function pins an empty search_path'
);

-- Every policy, with its command and roles. A policy for PUBLIC or anon, or a
-- second permissive policy that widens access, would show up here.
select is(
  (
    select coalesce(
      array_agg(
        p.tablename || ':' || p.policyname || ':' || p.cmd || ':' || p.permissive || ':' || array_to_string(p.roles, ',')
        order by p.tablename, p.policyname
      ),
      '{}'::text[]
    )
    from pg_catalog.pg_policies as p
    where p.schemaname = 'lift_tracker'
  ),
  array[
    'body_metrics:body_metrics_owner_delete:DELETE:PERMISSIVE:authenticated',
    'body_metrics:body_metrics_owner_insert:INSERT:PERMISSIVE:authenticated',
    'body_metrics:body_metrics_owner_select:SELECT:PERMISSIVE:authenticated',
    'body_metrics:body_metrics_owner_update:UPDATE:PERMISSIVE:authenticated',
    'routine_templates:routine_templates_owner_delete:DELETE:PERMISSIVE:authenticated',
    'routine_templates:routine_templates_owner_insert:INSERT:PERMISSIVE:authenticated',
    'routine_templates:routine_templates_owner_select:SELECT:PERMISSIVE:authenticated',
    'routine_templates:routine_templates_owner_update:UPDATE:PERMISSIVE:authenticated',
    'workouts:workouts_owner_delete:DELETE:PERMISSIVE:authenticated',
    'workouts:workouts_owner_insert:INSERT:PERMISSIVE:authenticated',
    'workouts:workouts_owner_select:SELECT:PERMISSIVE:authenticated',
    'workouts:workouts_owner_update:UPDATE:PERMISSIVE:authenticated'
  ],
  'T8: the policy inventory matches the checked-in list (none on allowed_users)'
);

select is(
  (
    select count(*)::integer
    from pg_catalog.pg_default_acl as d
    join pg_catalog.pg_namespace as n on n.oid = d.defaclnamespace
    where n.nspname = 'lift_tracker'
  ),
  0,
  'T8: no default ACL is scoped to the schema'
);

select * from finish();
rollback;
