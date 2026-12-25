-- T8: who can read and change what (ADR-003, ADR-005, ADR-012). The owner is
-- on the allow-list; a second signed-in account is not; `anon` is signed out.
-- Each tries to read, insert, update and delete in both tables, the way
-- PostgREST runs a request: `set local role` plus the JWT claims.
-- All data is made up and rolled back.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path to extensions, public;

select plan(86);

-- Rows changed by a statement, so a policy that silently filters everything
-- out reads as 0. Created in this transaction only, then rolled back.
create function public.lift_tracker_test_affected(p_sql text)
returns integer
language plpgsql
as $$
declare
  v_count integer;
begin
  execute p_sql;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
  (
    '11111111-1111-4111-8111-111111111111',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'owner-fixture@example.test',
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb,
    now(),
    now()
  ),
  (
    '22222222-2222-4222-8222-222222222222',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'second-fixture@example.test',
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb,
    now(),
    now()
  );

insert into lift_tracker.allowed_users (user_id) values ('11111111-1111-4111-8111-111111111111');

-- One workout and one weigh-in each. The second account's rows stand for data
-- left from a time it was allowed, or written past the app.
insert into lift_tracker.workouts (id, owner_id, started_at, ended_at, title, source, routine_key, exercises)
values
  (
    'a0000000-0000-4000-8000-000000000001',
    '11111111-1111-4111-8111-111111111111',
    '2026-01-05 17:00+00',
    '2026-01-05 18:00+00',
    'Workout A',
    'preset',
    'A',
    '[{"exercise_id":"made_up_press","label":"Made-up press","metric_type":"weight_reps","sets":[{"weight_kg":20,"reps":8,"duration_sec":null,"is_warmup":false}]}]'
  ),
  (
    'b0000000-0000-4000-8000-000000000002',
    '22222222-2222-4222-8222-222222222222',
    '2026-01-06 17:00+00',
    '2026-01-06 18:00+00',
    'Other',
    'custom',
    null,
    '[{"exercise_id":"made_up_press","label":"Made-up press","metric_type":"weight_reps","sets":[{"weight_kg":30,"reps":5,"duration_sec":null,"is_warmup":false}]}]'
  );

-- An import of the owner's.
insert into lift_tracker.workouts (id, owner_id, started_at, ended_at, title, source, import_key, exercises)
values (
  'a0000000-0000-4000-8000-000000000009',
  '11111111-1111-4111-8111-111111111111',
  '2025-12-01 17:00+00',
  '2025-12-01 18:00+00',
  'Imported',
  'strong_import',
  'strong:2025-12-01T17:00:00Z',
  '[{"exercise_id":"made_up_press","label":"Made-up press","metric_type":"weight_reps","sets":[{"weight_kg":15,"reps":8,"duration_sec":null,"is_warmup":false}]}]'
);

insert into lift_tracker.body_metrics (id, owner_id, logged_date, weight_kg, waist_cm)
values
  ('c0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', '2026-01-05', 70.00, null),
  ('d0000000-0000-4000-8000-000000000002', '22222222-2222-4222-8222-222222222222', '2026-01-05', 90.00, 95.0);

insert into lift_tracker.routine_templates (owner_id, routine_key, title, position, in_rotation, slots)
values
  (
    '11111111-1111-4111-8111-111111111111',
    'A',
    'Workout A',
    0,
    true,
    '[{"slot":"1","kind":"main","exercise_ids":["incline_db_press"],"sets":3,"target":{"min":8,"max":10,"unit":"reps"},"rest_sec":150}]'
  ),
  (
    '22222222-2222-4222-8222-222222222222',
    'A',
    'Other A',
    0,
    true,
    '[{"slot":"1","kind":"main","exercise_ids":["leg_press"],"sets":2,"target":null,"rest_sec":90}]'
  );

-- ---------------------------------------------------------------------------
-- The owner.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}', true);

select is(lift_tracker.is_allowed(), true, 'T8 owner: is_allowed() is true');

select is(
  (select array_agg(id::text order by id) from lift_tracker.workouts),
  array['a0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000009'],
  'T8 owner: reads their own workouts and not the second account''s'
);
select is(
  (select array_agg(id::text order by id) from lift_tracker.body_metrics),
  array['c0000000-0000-4000-8000-000000000001'],
  'T8 owner: reads their own weigh-in and not the second account''s'
);
select is(
  (select array_agg(routine_key || ':' || title order by routine_key) from lift_tracker.routine_templates),
  array['A:Workout A'],
  '#33 owner: reads their own routine templates and not the second account''s'
);

select lives_ok(
  $$insert into lift_tracker.workouts (id, started_at, ended_at, title, source, exercises)
    values ('a0000000-0000-4000-8000-000000000003', '2026-01-07 17:00+00', '2026-01-07 18:00+00', 'Custom', 'custom',
      '[{"exercise_id":"made_up_row","label":"Made-up row","metric_type":"weight_reps","sets":[{"weight_kg":25,"reps":10,"duration_sec":null,"is_warmup":false}]}]')$$,
  'T8 owner: inserts a workout'
);
select is(
  (select owner_id::text from lift_tracker.workouts where id = 'a0000000-0000-4000-8000-000000000003'),
  '11111111-1111-4111-8111-111111111111',
  'T8 owner: owner_id defaults to the signed-in user'
);
select throws_ok(
  $$insert into lift_tracker.workouts (id, owner_id, started_at, ended_at, title, source, exercises)
    values ('a0000000-0000-4000-8000-000000000004', '22222222-2222-4222-8222-222222222222', '2026-01-07 17:00+00', '2026-01-07 18:00+00', 'Planted', 'custom',
      '[{"exercise_id":"x","label":"X","metric_type":"weight_reps","sets":[]}]')$$,
  '42501',
  null,
  'T8 owner: cannot insert a workout owned by another account'
);
-- Editing (#34): four columns of the owner's own workouts, imports excluded.
select is(
  public.lift_tracker_test_affected($$update lift_tracker.workouts
    set title = 'Edited', note = 'Note', revision = revision + 1,
      exercises = '[{"exercise_id":"made_up_press","label":"Made-up press","metric_type":"weight_reps","sets":[{"weight_kg":22.5,"reps":8,"duration_sec":null,"is_warmup":false}]}]'
    where id = 'a0000000-0000-4000-8000-000000000001' and revision = 1$$),
  1,
  '#34 owner: edits the title, note and exercises of their own workout'
);
select is(
  (select title || '|' || note || '|' || revision || '|' || (exercises #>> '{0,sets,0,weight_kg}')
    from lift_tracker.workouts where id = 'a0000000-0000-4000-8000-000000000001'),
  'Edited|Note|2|22.5',
  '#34 owner: reads the edited workout back'
);
select is(
  public.lift_tracker_test_affected($$update lift_tracker.workouts set title = 'Late', revision = 2
    where id = 'a0000000-0000-4000-8000-000000000001' and revision = 1$$),
  0,
  '#34 owner: a second save from the same revision changes nothing'
);
select throws_ok(
  format('update lift_tracker.workouts set %1$I = %1$I where id = %2$L', c.name, 'a0000000-0000-4000-8000-000000000001'),
  '42501',
  null,
  '#34 owner: cannot update ' || c.name
)
from (values ('id'), ('owner_id'), ('started_at'), ('ended_at'), ('routine_key'), ('source'), ('import_key')) as c(name);
select is(
  public.lift_tracker_test_affected($$update lift_tracker.workouts set title = 'Edited' where id = 'a0000000-0000-4000-8000-000000000009'$$),
  0,
  '#34 owner: editing an import changes nothing'
);
select is(
  public.lift_tracker_test_affected($$update lift_tracker.workouts set title = 'Edited' where id = 'b0000000-0000-4000-8000-000000000002'$$),
  0,
  '#34 owner: editing the second account''s workout changes nothing'
);
select is(
  public.lift_tracker_test_affected($$delete from lift_tracker.workouts where id = 'b0000000-0000-4000-8000-000000000002'$$),
  0,
  'T8 owner: deleting the second account''s workout changes nothing'
);
select is(
  public.lift_tracker_test_affected($$delete from lift_tracker.workouts where id = 'a0000000-0000-4000-8000-000000000003'$$),
  1,
  'T8 owner: deletes their own workout'
);

select lives_ok(
  $$insert into lift_tracker.body_metrics (logged_date, weight_kg) values ('2026-01-06', 70.40)$$,
  'T8 owner: inserts a weigh-in'
);
select throws_ok(
  $$insert into lift_tracker.body_metrics (owner_id, logged_date, weight_kg) values ('22222222-2222-4222-8222-222222222222', '2026-01-07', 70.00)$$,
  '42501',
  null,
  'T8 owner: cannot insert a weigh-in owned by another account'
);
select is(
  public.lift_tracker_test_affected($$update lift_tracker.body_metrics set weight_kg = 70.20 where id = 'c0000000-0000-4000-8000-000000000001'$$),
  1,
  'T8 owner: updates their own weigh-in'
);
select throws_ok(
  $$update lift_tracker.body_metrics set owner_id = '22222222-2222-4222-8222-222222222222' where id = 'c0000000-0000-4000-8000-000000000001'$$,
  '42501',
  null,
  'T8 owner: cannot hand a weigh-in to another account'
);
select is(
  public.lift_tracker_test_affected($$update lift_tracker.body_metrics set weight_kg = 1 where id = 'd0000000-0000-4000-8000-000000000002'$$),
  0,
  'T8 owner: updating the second account''s weigh-in changes nothing'
);
select is(
  public.lift_tracker_test_affected($$delete from lift_tracker.body_metrics where id = 'd0000000-0000-4000-8000-000000000002'$$),
  0,
  'T8 owner: deleting the second account''s weigh-in changes nothing'
);
select is(
  public.lift_tracker_test_affected($$delete from lift_tracker.body_metrics where logged_date = '2026-01-06'$$),
  1,
  'T8 owner: deletes their own weigh-in'
);

-- Routine templates (#33).
select lives_ok(
  $$insert into lift_tracker.routine_templates (routine_key, title, position, in_rotation, slots)
    values ('r_1234abcd', 'Workout C', 1, false,
      '[{"slot":"slot-1","kind":"main","exercise_ids":["leg_press"],"sets":3,"target":null,"rest_sec":120}]')$$,
  '#33 owner: inserts a routine template'
);
select is(
  (select owner_id::text from lift_tracker.routine_templates where routine_key = 'r_1234abcd'),
  '11111111-1111-4111-8111-111111111111',
  '#33 owner: routine_templates.owner_id defaults to the signed-in user'
);
select throws_ok(
  $$insert into lift_tracker.routine_templates (owner_id, routine_key, title, position, in_rotation, slots)
    values ('22222222-2222-4222-8222-222222222222', 'r_planted', 'Planted', 1, true,
      '[{"slot":"slot-1","kind":"main","exercise_ids":["leg_press"],"sets":3,"target":null,"rest_sec":120}]')$$,
  '42501',
  null,
  '#33 owner: cannot insert a routine template owned by another account'
);
select is(
  public.lift_tracker_test_affected($$update lift_tracker.routine_templates
    set title = 'Edited A', revision = revision + 1, updated_at = now()
    where routine_key = 'A' and revision = 1$$),
  1,
  '#33 owner: updates their own routine template'
);
select is(
  public.lift_tracker_test_affected($$update lift_tracker.routine_templates
    set title = 'Stale A', revision = 2
    where routine_key = 'A' and revision = 1$$),
  0,
  '#33 owner: stale revision update on routine template changes nothing'
);
select throws_ok(
  $$update lift_tracker.routine_templates set owner_id = '22222222-2222-4222-8222-222222222222' where routine_key = 'A'$$,
  '42501',
  null,
  '#33 owner: cannot hand a routine template to another account'
);
select is(
  public.lift_tracker_test_affected($$update lift_tracker.routine_templates set title = 'Hijacked'
    where owner_id = '22222222-2222-4222-8222-222222222222'$$),
  0,
  '#33 owner: updating the second account''s routine template changes nothing'
);
select is(
  public.lift_tracker_test_affected($$delete from lift_tracker.routine_templates
    where owner_id = '22222222-2222-4222-8222-222222222222'$$),
  0,
  '#33 owner: deleting the second account''s routine template changes nothing'
);
select is(
  public.lift_tracker_test_affected($$delete from lift_tracker.routine_templates where routine_key = 'r_1234abcd'$$),
  1,
  '#33 owner: deletes their own routine template'
);
select throws_ok(
  $$select * from lift_tracker.allowed_users$$,
  '42501',
  null,
  'T8 owner: cannot read the allow-list'
);
select throws_ok(
  $$insert into lift_tracker.allowed_users (user_id) values ('22222222-2222-4222-8222-222222222222')$$,
  '42501',
  null,
  'T8 owner: cannot add to the allow-list'
);

-- B7: a same-day upsert updates only the submitted fields. These statements
-- have the shape PostgREST sends for `upsert(…, { onConflict })`: the SET
-- list names only the columns in the payload.
select lives_ok(
  $$insert into lift_tracker.body_metrics (logged_date, weight_kg) values ('2026-02-01', 71.25)
    on conflict (owner_id, logged_date) do update set logged_date = excluded.logged_date, weight_kg = excluded.weight_kg$$,
  'B7 upsert: a weight-only weigh-in creates the day''s row'
);
select lives_ok(
  $$insert into lift_tracker.body_metrics (logged_date, waist_cm) values ('2026-02-01', 82.5)
    on conflict (owner_id, logged_date) do update set logged_date = excluded.logged_date, waist_cm = excluded.waist_cm$$,
  'B7 upsert: a waist-only entry on the same day succeeds'
);
select is(
  (select (weight_kg, waist_cm)::text from lift_tracker.body_metrics where logged_date = '2026-02-01'),
  '(71.25,82.5)',
  'B7 upsert: the waist-only edit keeps the stored weight'
);
select lives_ok(
  $$insert into lift_tracker.body_metrics (logged_date, weight_kg) values ('2026-02-01', 71.10)
    on conflict (owner_id, logged_date) do update set logged_date = excluded.logged_date, weight_kg = excluded.weight_kg$$,
  'B7 upsert: a weight-only edit on the same day succeeds'
);
select is(
  (select (weight_kg, waist_cm)::text from lift_tracker.body_metrics where logged_date = '2026-02-01'),
  '(71.10,82.5)',
  'B7 upsert: the weight-only edit keeps the stored waist'
);
select is(
  (select count(*)::integer from lift_tracker.body_metrics where logged_date = '2026-02-01'),
  1,
  'B7 upsert: still one row for the day'
);

-- ---------------------------------------------------------------------------
-- A second signed-in account, not on the allow-list.
select set_config('request.jwt.claims', '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}', true);

select is(lift_tracker.is_allowed(), false, 'T8 second account: is_allowed() is false');
select is(
  (select count(*)::integer from lift_tracker.workouts),
  0,
  'T8 second account: reads no workouts, not even rows carrying its own id'
);
select is(
  (select count(*)::integer from lift_tracker.body_metrics),
  0,
  'T8 second account: reads no weigh-ins, not even rows carrying its own id'
);
select throws_ok(
  $$insert into lift_tracker.workouts (id, started_at, ended_at, title, source, exercises)
    values ('b0000000-0000-4000-8000-000000000005', '2026-01-08 17:00+00', '2026-01-08 18:00+00', 'Mine', 'custom',
      '[{"exercise_id":"x","label":"X","metric_type":"weight_reps","sets":[]}]')$$,
  '42501',
  null,
  'T8 second account: cannot insert a workout'
);
select throws_ok(
  $$insert into lift_tracker.body_metrics (logged_date, weight_kg) values ('2026-01-08', 90.00)$$,
  '42501',
  null,
  'T8 second account: cannot insert a weigh-in'
);
select is(
  public.lift_tracker_test_affected($$update lift_tracker.body_metrics set weight_kg = 1$$),
  0,
  'T8 second account: updating weigh-ins changes nothing, its own included'
);
select is(
  public.lift_tracker_test_affected($$update lift_tracker.workouts set title = 'x'$$),
  0,
  '#34 second account: editing workouts changes nothing, its own included'
);
select is(
  public.lift_tracker_test_affected($$delete from lift_tracker.workouts$$),
  0,
  'T8 second account: deleting workouts changes nothing, its own included'
);
select is(
  public.lift_tracker_test_affected($$delete from lift_tracker.body_metrics$$),
  0,
  'T8 second account: deleting weigh-ins changes nothing, its own included'
);
select is(
  (select count(*)::integer from lift_tracker.routine_templates),
  0,
  '#33 second account: reads no routine templates, not even rows carrying its own id'
);
select throws_ok(
  $$insert into lift_tracker.routine_templates (routine_key, title, position, in_rotation, slots)
    values ('B', 'Mine', 1, true, '[{"slot":"1","kind":"main","exercise_ids":["leg_press"],"sets":2,"target":null,"rest_sec":90}]')$$,
  '42501',
  null,
  '#33 second account: cannot insert a routine template'
);
select is(
  public.lift_tracker_test_affected($$update lift_tracker.routine_templates set title = 'x'$$),
  0,
  '#33 second account: updating routine templates changes nothing, its own included'
);
select is(
  public.lift_tracker_test_affected($$delete from lift_tracker.routine_templates$$),
  0,
  '#33 second account: deleting routine templates changes nothing, its own included'
);

-- ---------------------------------------------------------------------------
-- Signed out: `anon` has no rights in the schema at all.
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);

select throws_ok($$select * from lift_tracker.workouts$$, '42501', null, 'T8 anon: cannot read workouts');
select throws_ok($$select * from lift_tracker.body_metrics$$, '42501', null, 'T8 anon: cannot read weigh-ins');
select throws_ok(
  $$insert into lift_tracker.workouts (id, started_at, ended_at, title, source, exercises)
    values ('e0000000-0000-4000-8000-000000000001', '2026-01-08 17:00+00', '2026-01-08 18:00+00', 'Anon', 'custom', '[]')$$,
  '42501',
  null,
  'T8 anon: cannot insert a workout'
);
select throws_ok(
  $$insert into lift_tracker.body_metrics (logged_date, weight_kg) values ('2026-01-08', 90.00)$$,
  '42501',
  null,
  'T8 anon: cannot insert a weigh-in'
);
select throws_ok($$update lift_tracker.workouts set title = 'x'$$, '42501', null, 'T8 anon: cannot update workouts');
select throws_ok($$update lift_tracker.body_metrics set weight_kg = 1$$, '42501', null, 'T8 anon: cannot update weigh-ins');
select throws_ok($$delete from lift_tracker.workouts$$, '42501', null, 'T8 anon: cannot delete workouts');
select throws_ok($$delete from lift_tracker.body_metrics$$, '42501', null, 'T8 anon: cannot delete weigh-ins');
select throws_ok($$select * from lift_tracker.routine_templates$$, '42501', null, '#33 anon: cannot read routine templates');
select throws_ok(
  $$insert into lift_tracker.routine_templates (routine_key, title, position, in_rotation, slots)
    values ('A', 'Anon', 0, true, '[{}]')$$,
  '42501',
  null,
  '#33 anon: cannot insert a routine template'
);
select throws_ok($$update lift_tracker.routine_templates set title = 'x'$$, '42501', null, '#33 anon: cannot update routine templates');
select throws_ok($$delete from lift_tracker.routine_templates$$, '42501', null, '#33 anon: cannot delete routine templates');
select throws_ok($$select lift_tracker.is_allowed()$$, '42501', null, 'T8 anon: cannot call is_allowed()');
select throws_ok($$select * from lift_tracker.allowed_users$$, '42501', null, 'T8 anon: cannot read the allow-list');

-- ---------------------------------------------------------------------------
-- Nothing the other roles tried changed the owner's or the second account's
-- rows (checked as postgres, which bypasses RLS).
reset role;

select is(
  (select array_agg(id::text order by id) from lift_tracker.workouts),
  array['a0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000009', 'b0000000-0000-4000-8000-000000000002'],
  'T8: exactly the three seeded workouts remain'
);
select is(
  (select array_agg(title || ':' || revision order by id) from lift_tracker.workouts),
  array['Edited:2', 'Imported:1', 'Other:1'],
  '#34: only the owner''s own edit landed'
);
select is(
  (select (weight_kg, waist_cm)::text from lift_tracker.body_metrics where id = 'd0000000-0000-4000-8000-000000000002'),
  '(90.00,95.0)',
  'T8: the second account''s weigh-in is unchanged'
);
select is(
  (select title || ':' || revision from lift_tracker.routine_templates
    where owner_id = '11111111-1111-4111-8111-111111111111' and routine_key = 'A'),
  'Edited A:2',
  '#33: only the owner''s own routine template edit landed'
);
select is(
  (select title || ':' || revision from lift_tracker.routine_templates
    where owner_id = '22222222-2222-4222-8222-222222222222' and routine_key = 'A'),
  'Other A:1',
  '#33: the second account''s routine template is unchanged'
);

-- ---------------------------------------------------------------------------
-- Removing the owner from the allow-list takes effect on the next statement.
delete from lift_tracker.allowed_users where user_id = '11111111-1111-4111-8111-111111111111';

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}', true);

select is(lift_tracker.is_allowed(), false, 'T8 removed owner: is_allowed() is false');
select is(
  (select count(*)::integer from lift_tracker.workouts),
  0,
  'T8 removed owner: reads no workouts'
);
select throws_ok(
  $$insert into lift_tracker.body_metrics (logged_date, weight_kg) values ('2026-03-01', 70.00)$$,
  '42501',
  null,
  'T8 removed owner: cannot insert'
);
select is(
  public.lift_tracker_test_affected($$update lift_tracker.workouts set title = 'x'$$),
  0,
  '#34 removed owner: editing changes nothing'
);
select is(
  public.lift_tracker_test_affected($$delete from lift_tracker.workouts$$),
  0,
  'T8 removed owner: deleting changes nothing'
);
select is(
  (select count(*)::integer from lift_tracker.routine_templates),
  0,
  '#33 removed owner: reads no routine templates'
);
select throws_ok(
  $$insert into lift_tracker.routine_templates (routine_key, title, position, in_rotation, slots)
    values ('B', 'Blocked', 1, true, '[{"slot":"1","kind":"main","exercise_ids":["leg_press"],"sets":2,"target":null,"rest_sec":90}]')$$,
  '42501',
  null,
  '#33 removed owner: cannot insert a routine template'
);
select is(
  public.lift_tracker_test_affected($$update lift_tracker.routine_templates set title = 'x'$$),
  0,
  '#33 removed owner: updating routine templates changes nothing'
);
select is(
  public.lift_tracker_test_affected($$delete from lift_tracker.routine_templates$$),
  0,
  '#33 removed owner: deleting routine templates changes nothing'
);

reset role;

select * from finish();
rollback;
