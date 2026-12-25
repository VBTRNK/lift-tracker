-- B7: the schema's own constraints on workouts and body_metrics (ADR-007,
-- ADR-012), run as postgres so RLS stays out of the way. All data is made up
-- and rolled back.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path to extensions, public;

select plan(65);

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

-- A workout row with every column given; each test overrides one or two.
create function pg_temp.workout_sql(
  p_id text,
  p_source text default 'custom',
  p_routine_key text default null,
  p_import_key text default null,
  p_owner text default '11111111-1111-4111-8111-111111111111',
  p_title text default 'Made-up workout',
  p_started text default '2026-01-05 17:00+00',
  p_ended text default '2026-01-05 18:00+00',
  p_exercises text default '[{"exercise_id":"made_up_press","label":"Made-up press","metric_type":"weight_reps","sets":[{"weight_kg":20,"reps":8,"duration_sec":null,"is_warmup":false}]}]',
  p_note text default null
)
returns text
language sql
as $$
  select format(
    'insert into lift_tracker.workouts (id, owner_id, started_at, ended_at, title, note, source, routine_key, import_key, exercises) values (%L, %L, %L, %L, %L, %L, %L, %L, %L, %L)',
    p_id, p_owner, p_started, p_ended, p_title, p_note, p_source, p_routine_key, p_import_key, p_exercises
  );
$$;

-- source, routine_key and import_key combinations.
select lives_ok(pg_temp.workout_sql('a0000000-0000-4000-8000-000000000001', 'preset', 'A'), 'B7: preset A without import_key');
select lives_ok(pg_temp.workout_sql('a0000000-0000-4000-8000-000000000002', 'preset', 'B'), 'B7: preset B without import_key');
select lives_ok(pg_temp.workout_sql('a0000000-0000-4000-8000-000000000003', 'custom'), 'B7: custom with neither');
select lives_ok(
  pg_temp.workout_sql('a0000000-0000-4000-8000-000000000004', 'strong_import', null, 'strong:2026-01-04T17:00:00Z'),
  'B7: strong_import with an import_key and no routine_key'
);
select throws_ok(pg_temp.workout_sql('a0000000-0000-4000-8000-000000000010', 'preset'), '23514', null, 'B7: preset needs a routine_key');
select throws_ok(
  pg_temp.workout_sql('a0000000-0000-4000-8000-000000000011', 'preset', 'A', 'strong:x'),
  '23514', null, 'B7: preset has no import_key'
);
select lives_ok(pg_temp.workout_sql('a0000000-0000-4000-8000-000000000012', 'preset', 'C'), '#33: preset accepts arbitrary slug routine_key');
select lives_ok(pg_temp.workout_sql('a0000000-0000-4000-8000-000000000018', 'preset', 'r_1234abcd'), '#33: preset accepts generated routine_key');
select throws_ok(pg_temp.workout_sql('a0000000-0000-4000-8000-000000000101', 'preset', ''), '23514', null, '#33: workout routine_key is not empty');
select throws_ok(pg_temp.workout_sql('a0000000-0000-4000-8000-000000000102', 'preset', ' A'), '23514', null, '#33: workout routine_key has no leading space');
select throws_ok(pg_temp.workout_sql('a0000000-0000-4000-8000-000000000103', 'preset', 'A '), '23514', null, '#33: workout routine_key has no trailing space');
select throws_ok(pg_temp.workout_sql('a0000000-0000-4000-8000-000000000104', 'preset', 'A B'), '23514', null, '#33: workout routine_key has no internal space');
select throws_ok(pg_temp.workout_sql('a0000000-0000-4000-8000-000000000105', 'preset', 'A/B'), '23514', null, '#33: workout routine_key allows only slug characters');
select throws_ok(pg_temp.workout_sql('a0000000-0000-4000-8000-000000000106', 'preset', E'A\n'), '23514', null, '#33: workout routine_key rejects newline');
select throws_ok(pg_temp.workout_sql('a0000000-0000-4000-8000-000000000107', 'preset', repeat('a', 65)), '23514', null, '#33: workout routine_key is at most 64 characters');
select throws_ok(pg_temp.workout_sql('a0000000-0000-4000-8000-000000000013', 'custom', 'A'), '23514', null, 'B7: custom has no routine_key');
select throws_ok(
  pg_temp.workout_sql('a0000000-0000-4000-8000-000000000014', 'custom', null, 'strong:x'),
  '23514', null, 'B7: custom has no import_key'
);
select throws_ok(pg_temp.workout_sql('a0000000-0000-4000-8000-000000000015', 'strong_import'), '23514', null, 'B7: strong_import needs an import_key');
select throws_ok(
  pg_temp.workout_sql('a0000000-0000-4000-8000-000000000016', 'strong_import', 'A', 'strong:y'),
  '23514', null, 'B7: strong_import has no routine_key'
);
select throws_ok(pg_temp.workout_sql('a0000000-0000-4000-8000-000000000017', 'other'), '23514', null, 'B7: source is preset, custom or strong_import');

-- Import keys are unique per owner, not across owners.
select throws_ok(
  pg_temp.workout_sql('a0000000-0000-4000-8000-000000000020', 'strong_import', null, 'strong:2026-01-04T17:00:00Z'),
  '23505', null, 'B7: an owner cannot store the same import_key twice'
);
select lives_ok(
  pg_temp.workout_sql('b0000000-0000-4000-8000-000000000021', 'strong_import', null, 'strong:2026-01-04T17:00:00Z', '22222222-2222-4222-8222-222222222222'),
  'B7: another owner may store the same import_key'
);
select throws_ok(pg_temp.workout_sql('a0000000-0000-4000-8000-000000000001'), '23505', null, 'B9: a repeated workout id hits the primary key');

-- Times, text and the exercises array.
select throws_ok(
  pg_temp.workout_sql('a0000000-0000-4000-8000-000000000030', p_started => '2026-01-05 18:00+00', p_ended => '2026-01-05 17:59+00'),
  '23514', null, 'B7: ended_at is not before started_at'
);
select lives_ok(
  pg_temp.workout_sql('a0000000-0000-4000-8000-000000000031', p_started => '2026-01-05 18:00+00', p_ended => '2026-01-05 18:00+00'),
  'B7: ended_at may equal started_at'
);
select throws_ok(pg_temp.workout_sql('a0000000-0000-4000-8000-000000000032', p_title => '   '), '23514', null, 'B7: the title is not blank');
select throws_ok(
  pg_temp.workout_sql('a0000000-0000-4000-8000-000000000033', p_title => repeat('t', 201)),
  '23514', null, 'B7: the title is at most 200 characters'
);
select throws_ok(
  pg_temp.workout_sql('a0000000-0000-4000-8000-000000000039', p_title => repeat(' ', 200) || 'A'),
  '23514', null, 'B7: the 200-character limit counts leading spaces too'
);
select throws_ok(
  pg_temp.workout_sql('a0000000-0000-4000-8000-000000000040', 'strong_import', null, '   '),
  '23514', null, 'B7: the import_key is not blank'
);
select throws_ok(
  pg_temp.workout_sql('a0000000-0000-4000-8000-000000000041', 'strong_import', null, repeat('k', 201)),
  '23514', null, 'B7: the import_key is at most 200 characters'
);
select throws_ok(
  pg_temp.workout_sql('a0000000-0000-4000-8000-000000000034', p_note => repeat('n', 5001)),
  '23514', null, 'B7: the note is at most 5000 characters'
);
select throws_ok(pg_temp.workout_sql('a0000000-0000-4000-8000-000000000035', p_exercises => '[]'), '23514', null, 'B7: at least one exercise');
select throws_ok(pg_temp.workout_sql('a0000000-0000-4000-8000-000000000036', p_exercises => '{}'), '23514', null, 'B7: exercises is an array');
select throws_ok(
  pg_temp.workout_sql('a0000000-0000-4000-8000-000000000037', p_owner => '99999999-9999-4999-8999-999999999999'),
  '23503', null, 'B7: owner_id is an existing auth user'
);
select throws_ok(
  $$insert into lift_tracker.workouts (id, started_at, ended_at, title, source, exercises)
    values ('a0000000-0000-4000-8000-000000000038', '2026-01-05 17:00+00', '2026-01-05 18:00+00', 'No owner', 'custom', '[{}]')$$,
  '23502', null, 'B7: a row without a signed-in user has no owner_id'
);

-- Revisions (#34).
select is(
  (select array_agg(distinct revision) from lift_tracker.workouts),
  array[1],
  '#34: a new workout starts at revision 1'
);
select throws_ok(
  $$update lift_tracker.workouts set revision = 0 where id = 'a0000000-0000-4000-8000-000000000001'$$,
  '23514', null, '#34: the revision is at least 1'
);

-- body_metrics (D4).
select lives_ok(
  $$insert into lift_tracker.body_metrics (owner_id, logged_date, waist_cm) values ('11111111-1111-4111-8111-111111111111', '2026-01-05', 80.5)$$,
  'D4: waist without weight'
);
select lives_ok(
  $$insert into lift_tracker.body_metrics (owner_id, logged_date, weight_kg) values ('11111111-1111-4111-8111-111111111111', '2026-01-06', 70.25)$$,
  'D4: weight without waist'
);
select throws_ok(
  $$insert into lift_tracker.body_metrics (owner_id, logged_date) values ('11111111-1111-4111-8111-111111111111', '2026-01-07')$$,
  '23514', null, 'D4: at least one of weight and waist'
);
select throws_ok(
  $$insert into lift_tracker.body_metrics (owner_id, logged_date, weight_kg) values ('11111111-1111-4111-8111-111111111111', '2026-01-08', 0)$$,
  '23514', null, 'B7: weight is positive'
);
select throws_ok(
  $$insert into lift_tracker.body_metrics (owner_id, logged_date, weight_kg) values ('11111111-1111-4111-8111-111111111111', '2026-01-08', 500.01)$$,
  '23514', null, 'B7: weight is at most 500 kg'
);
select throws_ok(
  $$insert into lift_tracker.body_metrics (owner_id, logged_date, waist_cm) values ('11111111-1111-4111-8111-111111111111', '2026-01-08', -1)$$,
  '23514', null, 'B7: waist is positive'
);
select throws_ok(
  $$insert into lift_tracker.body_metrics (owner_id, logged_date, weight_kg) values ('11111111-1111-4111-8111-111111111111', '2026-01-05', 70.00)$$,
  '23505', null, 'B7: one row per owner and date'
);
select lives_ok(
  $$insert into lift_tracker.body_metrics (owner_id, logged_date, weight_kg) values ('22222222-2222-4222-8222-222222222222', '2026-01-05', 90.00)$$,
  'B7: another owner may log the same date'
);

-- routine_templates (#33).
create function pg_temp.template_sql(
  p_routine_key text default 'A',
  p_owner text default '11111111-1111-4111-8111-111111111111',
  p_title text default 'Workout A',
  p_position integer default 0,
  p_in_rotation boolean default true,
  p_slots text default '[{"slot":"1","kind":"main","exercise_ids":["incline_db_press"],"sets":3,"target":{"min":8,"max":10,"unit":"reps"},"rest_sec":150}]',
  p_revision integer default 1
)
returns text
language sql
as $$
  select format(
    'insert into lift_tracker.routine_templates (owner_id, routine_key, title, position, in_rotation, slots, revision) values (%L, %L, %L, %s, %L, %L, %s)',
    p_owner, p_routine_key, p_title, p_position, p_in_rotation, p_slots, p_revision
  );
$$;

select lives_ok(pg_temp.template_sql('A'), '#33: valid routine template');
select lives_ok(
  pg_temp.template_sql(
    'r_a1b2c3d4',
    p_title => 'Upper body',
    p_position => 2,
    p_in_rotation => false,
    p_slots => (select jsonb_agg(jsonb_build_object('slot', 'slot-' || g, 'kind', 'main', 'exercise_ids', jsonb_build_array('leg_press'), 'sets', 2, 'target', null, 'rest_sec', 90))::text from generate_series(1, 30) as g)
  ),
  '#33: custom key, non-rotating, and 30 slots fit'
);
select throws_ok(pg_temp.template_sql('A'), '23505', null, '#33: one routine_key per owner');
select lives_ok(pg_temp.template_sql('A', '22222222-2222-4222-8222-222222222222'), '#33: another owner may use the same routine_key');
select throws_ok(pg_temp.template_sql(''), '23514', null, '#33: template routine_key is not empty');
select throws_ok(pg_temp.template_sql(' A'), '23514', null, '#33: template routine_key has no surrounding space');
select throws_ok(pg_temp.template_sql('A B'), '23514', null, '#33: template routine_key has no internal space');
select throws_ok(pg_temp.template_sql('A/B'), '23514', null, '#33: template routine_key allows only slug characters');
select throws_ok(pg_temp.template_sql(E'A\n'), '23514', null, '#33: template routine_key rejects newline');
select throws_ok(pg_temp.template_sql(repeat('k', 65)), '23514', null, '#33: template routine_key is at most 64 characters');
select throws_ok(pg_temp.template_sql('B', p_title => '   '), '23514', null, '#33: template title is not blank');
select throws_ok(pg_temp.template_sql('B', p_title => repeat('t', 201)), '23514', null, '#33: template title is at most 200 characters');
select throws_ok(pg_temp.template_sql('B', p_position => -1), '23514', null, '#33: template position is at least 0');
select throws_ok(pg_temp.template_sql('B', p_slots => '{}'), '23514', null, '#33: template slots is an array');
select throws_ok(pg_temp.template_sql('B', p_slots => '[]'), '23514', null, '#33: template slots has at least 1 slot');
select throws_ok(
  pg_temp.template_sql(
    'B',
    p_slots => (select jsonb_agg(jsonb_build_object('slot', 'slot-' || g))::text from generate_series(1, 31) as g)
  ),
  '23514', null, '#33: template slots has at most 30 slots'
);
select throws_ok(pg_temp.template_sql('B', p_revision => 0), '23514', null, '#33: template revision is at least 1');
select throws_ok(pg_temp.template_sql('B', p_owner => '99999999-9999-4999-8999-999999999999'), '23503', null, '#33: template owner_id is an existing auth user');
select throws_ok(
  $$insert into lift_tracker.routine_templates (routine_key, title, position, in_rotation, slots)
    values ('B', 'No owner', 0, true, '[{}]')$$,
  '23502', null, '#33: template without a signed-in user has no owner_id'
);

-- Deleting an auth user takes their rows with them.
delete from auth.users where id = '22222222-2222-4222-8222-222222222222';
select is(
  (select count(*)::integer from lift_tracker.workouts where owner_id = '22222222-2222-4222-8222-222222222222')
    + (select count(*)::integer from lift_tracker.body_metrics where owner_id = '22222222-2222-4222-8222-222222222222')
    + (select count(*)::integer from lift_tracker.routine_templates where owner_id = '22222222-2222-4222-8222-222222222222'),
  0,
  'B7: deleting an auth user deletes their workouts, weigh-ins and routine templates'
);

select * from finish();
rollback;
