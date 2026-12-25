// Local Supabase integration tests for Wave 4 Slice 2a (#33 part 1, Decision 2B):
// Exercises real PostgREST + Postgres RLS, constraints, missing-table PGRST205
// detection, first-write atomic seeding without ghost resurrection, 10x
// concurrent save races, reordering, custom-key preset workouts, and per-row
// invalid recovery. Invented data only.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_ROUTINES, type Routine } from "../../src/domain/routines.ts";
import {
  deleteRoutineWith,
  isMissingRoutineTableError,
  loadRoutines,
  reorderRoutinesWith,
  restoreDefaultRoutineWith,
  restoreDefaultRoutinesWith,
  routineStore,
  saveRoutineWith,
} from "../../src/lib/routines.ts";

const REPO = join(import.meta.dirname, "..", "..");
const DB_CONTAINER = "supabase_db_lift-tracker";
const EMAIL_PATTERN = "routines-test-%@example.test";
const STALE_AFTER = "1 hour";

function sql(query: string): string {
  const run = spawnSync(
    "docker",
    ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-v", "ON_ERROR_STOP=1", "-At", "-q"],
    { input: query, encoding: "utf8" },
  );
  if (run.status !== 0) throw new Error(`psql failed: ${run.stderr}`);
  return run.stdout.trim();
}

function localStack(): { url: string; publishableKey: string } {
  const cli = join(REPO, "node_modules", "supabase", "dist", "supabase.js");
  const run = spawnSync(process.execPath, [cli, "status", "-o", "env"], { cwd: REPO, encoding: "utf8" });
  const read = (name: string) => new RegExp(`^${name}="?([^"\\r\\n]*)"?`, "m").exec(run.stdout)?.[1] ?? "";
  const url = read("API_URL");
  const publishableKey = read("PUBLISHABLE_KEY");
  if (run.status !== 0 || !url || !publishableKey) throw new Error("The local stack isn't running: npm run db:start");
  return { url, publishableKey };
}

const tag = randomUUID().slice(0, 8);
const owner = { id: randomUUID(), email: `routines-test-owner-${tag}@example.test`, password: randomUUID() };
const outsider = { id: randomUUID(), email: `routines-test-other-${tag}@example.test`, password: randomUUID() };
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
let client: SupabaseClient;
let outsiderClient: SupabaseClient;

function createUserSql(account: typeof owner): string {
  return `insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token,
      email_change_token_new, email_change, email_change_token_current, phone_change, phone_change_token,
      reauthentication_token)
    values (${quote(account.id)}, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
      ${quote(account.email)}, extensions.crypt(${quote(account.password)}, extensions.gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '', '', '', '', '');`;
}

function resetOwnerRoutines() {
  sql(`delete from lift_tracker.routine_templates where owner_id = ${quote(owner.id)};`);
}

function makeRoutineC(key = "r_1234abcd", title = "Workout C", position = 2): Routine {
  return {
    key,
    title,
    position,
    in_rotation: true,
    slots: [
      {
        slot: "slot-1",
        kind: "main",
        exercise_ids: ["leg_press"],
        sets: 3,
        target: { min: 10, max: 15, unit: "reps" },
        rest_sec: 120,
      },
      {
        slot: "slot-2",
        kind: "finisher",
        exercise_ids: ["custom:reps:hipthrust"],
        custom_exercises: {
          "custom:reps:hipthrust": {
            id: "custom:reps:hipthrust",
            label: "Hip thrust",
            unit_label: "kg",
            metric_type: "weight_reps",
          },
        },
        sets: 2,
        target: null,
        rest_sec: 90,
      },
    ],
  };
}

before(async () => {
  const stack = localStack();
  sql(`delete from auth.users where email like '${EMAIL_PATTERN}' and created_at < now() - interval '${STALE_AFTER}';`);
  sql(`
    ${createUserSql(owner)}
    ${createUserSql(outsider)}
    insert into lift_tracker.allowed_users (user_id) values (${quote(owner.id)});
  `);
  client = createClient(stack.url, stack.publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const ownerSignIn = await client.auth.signInWithPassword({ email: owner.email, password: owner.password });
  assert.equal(ownerSignIn.error, null);

  outsiderClient = createClient(stack.url, stack.publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const otherSignIn = await outsiderClient.auth.signInWithPassword({
    email: outsider.email,
    password: outsider.password,
  });
  assert.equal(otherSignIn.error, null);
});

after(() => {
  sql(`delete from auth.users where id in (${quote(owner.id)}, ${quote(outsider.id)});`);
});

test("#33 R1-1 (local stack): real PostgREST missing table returns PGRST205 and maps to unsupported", async () => {
  const { error } = await client
    .schema("lift_tracker")
    .from("routine_templates_missing_probe")
    .select("routine_key")
    .limit(1);
  assert.ok(error, "expected PostgREST error for absent table");
  assert.equal(error.code, "PGRST205");
  assert.equal(isMissingRoutineTableError(error), true);
});

test("#33 (local stack): zero-backfill read, first-write seeding, custom routine create/edit/delete, and last-routine guard", async () => {
  resetOwnerRoutines();
  const store = routineStore(client);

  // 0 rows -> defaults at revision 0.
  const initial = await loadRoutines(client);
  assert.equal(initial.status, "ok");
  assert.equal(initial.seeded, false);
  assert.deepEqual(
    initial.items.map((item) => [item.status === "ok" ? item.routine.key : item.key, item.revision]),
    [["A", 0], ["B", 0]],
  );

  // First edit of A seeds B alongside edited A.
  const editedA: Routine = { ...DEFAULT_ROUTINES.A, title: "Upper A" };
  assert.deepEqual(await saveRoutineWith(store, "A", 0, editedA), { status: "saved", revision: 1 });
  // Lost-response retry with rev 0 and identical content -> saved at rev 1.
  assert.deepEqual(await saveRoutineWith(store, "A", 0, editedA), { status: "saved", revision: 1 });
  // Stale rev 0 with different content -> changed.
  assert.deepEqual(await saveRoutineWith(store, "A", 0, { ...editedA, title: "Stale A" }), { status: "changed" });

  // Create Workout C, log a preset workout with its routine_key, then delete Workout C.
  const routineC = makeRoutineC();
  assert.deepEqual(await saveRoutineWith(store, routineC.key, 0, routineC), { status: "saved", revision: 1 });

  const workoutId = randomUUID();
  const insertWorkout = await client
    .schema("lift_tracker")
    .from("workouts")
    .insert({
      id: workoutId,
      started_at: "2026-03-10T17:00:00Z",
      ended_at: "2026-03-10T17:45:00Z",
      title: "Workout C",
      note: null,
      source: "preset",
      routine_key: routineC.key,
      import_key: null,
      exercises: [
        {
          exercise_id: "custom:reps:hipthrust",
          label: "Hip thrust",
          metric_type: "weight_reps",
          sets: [{ weight_kg: 60, reps: 12, duration_sec: null, is_warmup: false }],
        },
      ],
    });
  assert.equal(insertWorkout.error, null, "workouts table accepts custom routine_key");

  // Delete B and C -> only A remains -> deleting A is refused as last_routine.
  assert.deepEqual(await deleteRoutineWith(store, "B", 1), { status: "deleted" });
  assert.deepEqual(await deleteRoutineWith(store, routineC.key, 1), { status: "deleted" });
  assert.deepEqual(await deleteRoutineWith(store, "A", 1), { status: "last_routine" });

  // Past finished workout for deleted Workout C remains intact in workouts!
  assert.equal(sql(`select routine_key from lift_tracker.workouts where id = ${quote(workoutId)};`), routineC.key);

  // Deleted B never resurrects on subsequent reads or writes.
  const afterDeletes = await loadRoutines(client);
  assert.equal(afterDeletes.status, "ok");
  assert.deepEqual(
    afterDeletes.items.map((item) => (item.status === "ok" ? item.routine.key : item.key)),
    ["A"],
  );
  assert.deepEqual(await saveRoutineWith(store, "B", 0, DEFAULT_ROUTINES.B), { status: "deleted" });

  // S2a-R1-3: explicit restore brings back deleted B under original key 'B' at end of order,
  // while a stale save on a missing default keeps returning 'deleted'.
  assert.deepEqual(await restoreDefaultRoutineWith(store, "B"), { status: "saved", revision: 1 });
  const afterRestore = await loadRoutines(client);
  assert.equal(afterRestore.status, "ok");
  assert.deepEqual(
    afterRestore.items.map((item) =>
      item.status === "ok" ? [item.routine.key, item.routine.position, item.routine.in_rotation] : [item.key],
    ),
    [
      ["A", 0, true],
      ["B", 1, true],
    ],
  );
});

test("#33 (local stack): 10x concurrent save race from one revision lets exactly one win", async () => {
  resetOwnerRoutines();
  const store = routineStore(client);
  assert.deepEqual(await saveRoutineWith(store, "A", 0, DEFAULT_ROUTINES.A), { status: "saved", revision: 1 });

  let expectedRev = 1;
  for (let round = 0; round < 10; round++) {
    const first: Routine = { ...DEFAULT_ROUTINES.A, title: `First ${round}` };
    const second: Routine = { ...DEFAULT_ROUTINES.A, title: `Second ${round}` };
    const [a, b] = await Promise.all([
      saveRoutineWith(store, "A", expectedRev, first),
      saveRoutineWith(store, "A", expectedRev, second),
    ]);
    assert.deepEqual([a.status, b.status].sort(), ["changed", "saved"]);
    expectedRev++;
    assert.equal(
      sql(`select title || ':' || revision from lift_tracker.routine_templates where owner_id = ${quote(owner.id)} and routine_key = 'A';`),
      a.status === "saved" ? `First ${round}:${expectedRev}` : `Second ${round}:${expectedRev}`,
    );
  }
});

test("#33 (local stack): reordering persists positions, updates revisions, and detects concurrent edits", async () => {
  resetOwnerRoutines();
  const store = routineStore(client);

  // Reorder from unseeded 0 rows -> B first, A second.
  const first = await reorderRoutinesWith(store, [
    { key: "B", revision: 0, position: 0 },
    { key: "A", revision: 0, position: 1 },
  ]);
  assert.deepEqual(first, { status: "saved", revisions: { A: 1, B: 1 } });

  const read1 = await loadRoutines(client);
  assert.equal(read1.status, "ok");
  assert.deepEqual(
    read1.items.map((item) => (item.status === "ok" ? item.routine.key : item.key)),
    ["B", "A"],
  );

  // Add C at position 2, then move C to position 0.
  const c = makeRoutineC("r_move0001", "Workout C", 2);
  assert.deepEqual(await saveRoutineWith(store, c.key, 0, c), { status: "saved", revision: 1 });
  const second = await reorderRoutinesWith(store, [
    { key: c.key, revision: 1, position: 0 },
    { key: "B", revision: 1, position: 1 },
    { key: "A", revision: 1, position: 2 },
  ]);
  assert.deepEqual(second, { status: "saved", revisions: { A: 2, B: 2, r_move0001: 2 } });

  const read2 = await loadRoutines(client);
  assert.equal(read2.status, "ok");
  assert.deepEqual(
    read2.items.map((item) => (item.status === "ok" ? item.routine.key : item.key)),
    [c.key, "B", "A"],
  );

  // Stale revision fails with changed.
  const stale = await reorderRoutinesWith(store, [
    { key: "A", revision: 1, position: 0 },
    { key: "B", revision: 2, position: 1 },
    { key: c.key, revision: 2, position: 2 },
  ]);
  assert.equal(stale.status, "changed");
});

test("#33 R2-N3 (local stack): invalid stored row is isolated and recoverable in-app without SQL", async () => {
  resetOwnerRoutines();
  const store = routineStore(client);

  // Plant one valid A and one corrupted B via postgres.
  sql(`
    insert into lift_tracker.routine_templates (owner_id, routine_key, title, position, in_rotation, slots, revision)
    values
      (${quote(owner.id)}, 'A', 'Workout A', 0, true, ${quote(JSON.stringify(DEFAULT_ROUTINES.A.slots))}::jsonb, 1),
      (${quote(owner.id)}, 'B', 'Corrupted B', 1, true, '[{"slot":"1"}]'::jsonb, 2);
  `);

  const read = await loadRoutines(client);
  assert.equal(read.status, "ok");
  assert.deepEqual(read.items.map((item) => item.status), ["ok", "invalid"]);

  // Reset to default repairs B over its stored revision (2 -> 3).
  assert.deepEqual(await saveRoutineWith(store, "B", 2, DEFAULT_ROUTINES.B), { status: "saved", revision: 3 });
  const repaired = await loadRoutines(client);
  assert.equal(repaired.status, "ok");
  assert.deepEqual(repaired.items.map((item) => item.status), ["ok", "ok"]);

  // Sole corrupted custom row recovers back to A & B defaults via restoreDefaultRoutinesWith.
  resetOwnerRoutines();
  sql(`
    insert into lift_tracker.routine_templates (owner_id, routine_key, title, position, in_rotation, slots, revision)
    values (${quote(owner.id)}, 'r_corrupt1', 'Corrupted C', 0, true, '[{"bad":true}]'::jsonb, 5);
  `);
  assert.deepEqual(await restoreDefaultRoutinesWith(store, "r_corrupt1", 5), { status: "restored" });
  const restored = await loadRoutines(client);
  assert.equal(restored.status, "ok");
  assert.equal(restored.seeded, false);
  assert.deepEqual(
    restored.items.map((item) => (item.status === "ok" ? item.routine.key : item.key)),
    ["A", "B"],
  );
});

test("#33 (local stack): off-allow-list account sees zero stored rows and cannot mutate routine_templates", async () => {
  resetOwnerRoutines();
  const store = routineStore(client);
  assert.deepEqual(await saveRoutineWith(store, "A", 0, { ...DEFAULT_ROUTINES.A, title: "Private A" }), {
    status: "saved",
    revision: 1,
  });

  // Off-list account cannot see owner's row (RLS returns 0 rows) and cannot insert or update.
  const otherRaw = await routineStore(outsiderClient).list();
  assert.deepEqual(otherRaw, { status: "ok", rows: [] });
  assert.equal(
    (await saveRoutineWith(routineStore(outsiderClient), "A", 0, DEFAULT_ROUTINES.A)).status,
    "error",
  );
  assert.equal(
    sql(`select title from lift_tracker.routine_templates where owner_id = ${quote(owner.id)} and routine_key = 'A';`),
    "Private A",
  );
});
