// Local Supabase tests for editing a finished workout (#34): the real queries
// of `editStore` under RLS and the column grants. Invented data only.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { WorkoutEdit } from "../../src/domain/draft.ts";
import { editStore, editWith, loadEditable } from "../../src/lib/edit.ts";

const REPO = join(import.meta.dirname, "..", "..");
const DB_CONTAINER = "supabase_db_lift-tracker";
const EMAIL_PATTERN = "edit-test-%@example.test";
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
const owner = { id: randomUUID(), email: `edit-test-${tag}@example.test`, password: randomUUID() };
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
let client: SupabaseClient;

const press = (weight: number, reps: number): WorkoutEdit["exercises"][number] => ({
  exercise_id: "incline_db_press",
  label: "Incline DB press",
  metric_type: "weight_reps",
  sets: [{ weight_kg: weight, reps, duration_sec: null, is_warmup: false }],
});

/** A stored workout, with times Postgres keeps to the microsecond. */
function seed(source: "preset" | "strong_import" = "preset"): string {
  const id = randomUUID();
  sql(`insert into lift_tracker.workouts (id, owner_id, started_at, ended_at, title, note, routine_key, source, import_key, exercises)
    values (${quote(id)}, ${quote(owner.id)}, '2026-01-10T17:00:00.123456Z', '2026-01-10T18:00:00.654321Z', 'Made-up', 'Before',
      ${source === "preset" ? "'A', 'preset', null" : `null, 'strong_import', ${quote(`strong:${id}`)}`},
      ${quote(JSON.stringify([press(20, 10)]))}::jsonb);`);
  return id;
}

const fixed = (id: string) =>
  sql(`select owner_id, started_at, ended_at, routine_key, source, import_key from lift_tracker.workouts where id = ${quote(id)};`);

before(async () => {
  const stack = localStack();
  sql(`delete from auth.users where email like '${EMAIL_PATTERN}' and created_at < now() - interval '${STALE_AFTER}';`);
  sql(`insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token,
      email_change_token_new, email_change, email_change_token_current, phone_change, phone_change_token,
      reauthentication_token)
    values (${quote(owner.id)}, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
      ${quote(owner.email)}, extensions.crypt(${quote(owner.password)}, extensions.gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '', '', '', '', '');
    insert into lift_tracker.allowed_users (user_id) values (${quote(owner.id)});`);
  client = createClient(stack.url, stack.publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await client.auth.signInWithPassword({ email: owner.email, password: owner.password });
  assert.equal(error, null);
});

after(() => {
  sql(`delete from auth.users where id = ${quote(owner.id)};`);
});

test("#34 (local stack): an edit lands, raises the revision and leaves the times and source exact", async () => {
  const id = seed();
  const before = fixed(id);
  const read = await loadEditable(client, id);
  assert.ok(read.status === "found");
  assert.equal(read.revision, 1);
  const edit = { title: "Edited", note: null, exercises: [press(22.5, 9), press(15, 12)] };
  assert.deepEqual(await editWith(editStore(client), id, read.revision, edit), { status: "saved" });
  const after = await loadEditable(client, id);
  assert.ok(after.status === "found");
  assert.equal(after.revision, 2);
  assert.deepEqual({ title: after.workout.title, note: after.workout.note, exercises: after.workout.exercises }, edit);
  assert.equal(fixed(id), before);
  // The same edit again, as after a lost answer: saved, not written twice.
  assert.deepEqual(await editWith(editStore(client), id, 1, edit), { status: "saved" });
  assert.equal(sql(`select revision from lift_tracker.workouts where id = ${quote(id)};`), "2");
});

test("#34 (local stack): of two saves at once from one revision, one wins", async () => {
  for (let round = 0; round < 10; round++) {
    const id = seed();
    const save = (title: string) =>
      editWith(editStore(client), id, 1, { title, note: null, exercises: [press(20, 10)] });
    const [a, b] = await Promise.all([save("First"), save("Second")]);
    assert.deepEqual([a.status, b.status].sort(), ["changed", "saved"]);
    assert.equal(
      sql(`select title || revision from lift_tracker.workouts where id = ${quote(id)};`),
      a.status === "saved" ? "First2" : "Second2",
    );
  }
});

test("#34 (local stack): imports and missing workouts are left alone", async () => {
  const id = seed("strong_import");
  const edit = { title: "Edited", note: null, exercises: [press(20, 10)] };
  assert.equal((await editWith(editStore(client), id, 1, edit)).status, "invalid");
  // The database refuses too, past the action's own check.
  assert.equal(await editStore(client).update(id, 1, edit), "none");
  assert.equal(sql(`select title || revision from lift_tracker.workouts where id = ${quote(id)};`), "Made-up1");
  assert.deepEqual(await editWith(editStore(client), randomUUID(), 1, edit), { status: "deleted" });
  assert.deepEqual(await loadEditable(client, "not-a-uuid"), { status: "missing" });
});

test("#34 (local stack): a column the database doesn't have yet is told apart from an outage", async () => {
  const { error } = await client.schema("lift_tracker").from("workouts").select("id, no_such_column").limit(1);
  assert.equal(error?.code, "42703");
});
