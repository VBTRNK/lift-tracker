// S6 step 4: the import's write path against the local Supabase stack
// (`npm run db:start`), with the invented CSV. Two made-up accounts, created
// with SQL in the local database container and removed afterwards by their
// IDs (their workouts go with them): an allow-listed owner and a second
// account that is not on the list. Never points at a hosted project.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { databaseRun, isDatabaseRunClean } from "../../src/import/database-run.ts";
import { importWorkouts, type WorkoutStore } from "../../src/import/store.ts";
import { parseStrongCsv } from "../../src/import/strong.ts";
import { signInOwner, supabaseWorkoutStore, type ImporterEnv } from "../../src/import/supabase-store.ts";
import { SYNTHETIC_ROWS, syntheticCsv } from "../unit/fixtures/strong-synthetic.ts";

const REPO = join(import.meta.dirname, "..", "..");
/** The local stack's database container, named after `project_id`. */
const DB_CONTAINER = "supabase_db_lift-tracker";
const EMAIL_PATTERN = "importer-test-%@example.test";
/** Accounts a crashed run left behind; a run in progress is younger. */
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

const run = randomUUID().slice(0, 8);
const owner = { id: randomUUID(), email: `importer-test-owner-${run}@example.test`, password: randomUUID() };
const second = { id: randomUUID(), email: `importer-test-second-${run}@example.test`, password: randomUUID() };
let stack: { url: string; publishableKey: string };
let tmp: string;

const envFor = (account: typeof owner): ImporterEnv => ({ ...stack, email: account.email, password: account.password });

function createUser(account: typeof owner): string {
  const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
  // The token columns must be empty strings, not null, for password sign-in.
  return `insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token,
      email_change_token_new, email_change, email_change_token_current, phone_change, phone_change_token,
      reauthentication_token)
    values (${quote(account.id)}, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
      ${quote(account.email)}, extensions.crypt(${quote(account.password)}, extensions.gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '', '', '', '', '');`;
}

const storedCount = (account: typeof owner) =>
  Number(sql(`select count(*) from lift_tracker.workouts where owner_id = '${account.id}';`));

const removeThisRun = () => sql(`delete from auth.users where id in ('${owner.id}', '${second.id}');`);

before(() => {
  stack = localStack();
  // Leftover rows fail the pgTAP access tests; never touch a concurrent run's.
  sql(`delete from auth.users where email like '${EMAIL_PATTERN}' and created_at < now() - interval '${STALE_AFTER}';`);
  sql(
    `${createUser(owner)}\n${createUser(second)}\ninsert into lift_tracker.allowed_users (user_id) values ('${owner.id}');`,
  );
  tmp = mkdtempSync(join(tmpdir(), "lift-tracker-importer-"));
});

after(() => {
  // Cascades to the accounts' workouts and allow-list rows.
  removeThisRun();
  if (tmp) rmSync(tmp, { recursive: true, force: true });
});

function script(...args: string[]) {
  const path = join(REPO, "scripts", "strong-import.ts");
  return spawnSync(process.execPath, [path, ...args], { cwd: REPO, encoding: "utf8" });
}

test("T1 (local stack): a double import through the script is idempotent", () => {
  const csv = join(tmp, "synthetic.csv");
  const env = join(tmp, "importer.env");
  writeFileSync(csv, syntheticCsv());
  writeFileSync(
    env,
    `SUPABASE_URL=${stack.url}\nSUPABASE_PUBLISHABLE_KEY=${stack.publishableKey}\nIMPORT_EMAIL=${owner.email}\nIMPORT_PASSWORD="${owner.password}"\n`,
  );

  const preflightOnly = script(csv, "--env", env);
  assert.equal(preflightOnly.status, 0, preflightOnly.stdout + preflightOnly.stderr);
  assert.match(preflightOnly.stdout, /Pre-flight: 3 new, 0 unchanged, 0 mismatched/);
  assert.equal(storedCount(owner), 0, "a pre-flight writes nothing");

  const first = script(csv, "--env", env, "--write");
  assert.equal(first.status, 0, first.stdout + first.stderr);
  assert.match(first.stdout, /Write: 3 inserted\n/);
  const retry = script(csv, "--env", env, "--write");
  assert.equal(retry.status, 0, retry.stdout + retry.stderr);
  assert.match(retry.stdout, /Pre-flight: 0 new, 3 unchanged, 0 mismatched/);
  assert.match(retry.stdout, /Write: 0 inserted\n/);
  assert.match(
    retry.stdout,
    /Imported workouts stored: 3 workouts, 20 set rows \(19 rep, 1 timed, 1 warm-up\), 3 exercise sessions with mixed loads/,
  );
  assert.equal(storedCount(owner), 3);
  for (const output of [first.stdout, retry.stdout]) {
    assert.doesNotMatch(output, /2025|Felt fine|Morning|example\.test|127\.0\.0\.1|sb_publishable/);
  }
});

test("T1 (local stack): a changed workout is reported by path and never replaced", async () => {
  const edited = SYNTHETIC_ROWS.map((row) => row.replace("Chest Dip,2,75,11", "Chest Dip,2,75,12"));
  const report = await databaseRun(syntheticCsv(edited), envFor(owner), { write: true });
  assert.equal(report.outcome?.mismatched, 1);
  assert.equal(report.outcome?.inserted, 0);
  assert.deepEqual(report.outcome?.findings, [{ index: 1, kind: "mismatch", path: "exercises[1].sets[1].reps" }]);
  assert.equal(isDatabaseRunClean(report), false);
  const reps = sql(
    `select exercises->1->'sets'->1->>'reps' from lift_tracker.workouts where owner_id = '${owner.id}' and import_key = 'strong:2025-03-05T18:30:00.000Z';`,
  );
  assert.equal(reps, "11");
});

test("S6-R1 (local stack): a shortened stored workout keeps its interval for overlaps", async () => {
  const shortened = SYNTHETIC_ROWS.map((row) =>
    row.replace("(+01:00) [CET],Workout A,3600", "(+01:00) [CET],Workout A,1800"),
  );
  // Starts after the file's new end, inside the stored hour.
  const rows = [...shortened, "2025-03-03 18:40:00,+01:00,Extra,600,,Leg Press,1,100,10,,,,,,"];
  const report = await databaseRun(syntheticCsv(rows), envFor(owner), { write: true });
  assert.deepEqual(report.outcome?.findings.map((f) => f.kind), ["mismatch", "overlap"]);
  assert.equal(report.outcome?.stopped, "overlap");
  assert.equal(report.outcome?.inserted, 0);
  assert.equal(storedCount(owner), 3);
});

test("a key stored after the pre-flight is a conflict at insert; nothing is replaced", async () => {
  const session = await signInOwner(envFor(owner));
  assert.ok(session.ok);
  const real = supabaseWorkoutStore(session.client);
  // A store whose read missed the stored rows, as a second run racing this one.
  const stale: WorkoutStore = { readAll: async () => [], insert: (rows) => real.insert(rows) };
  const workouts = parseStrongCsv(syntheticCsv()).workouts;
  const outcome = await importWorkouts(stale, workouts, { chunkSize: 2 });
  assert.equal(outcome.inserted, 0);
  assert.equal(outcome.conflicts, 3);
  assert.equal(outcome.stopped, null);
  assert.equal(storedCount(owner), 3);
  await session.client.auth.signOut({ scope: "local" });
});

test("a new import overlapping a logged workout stops the write", async () => {
  const session = await signInOwner(envFor(owner));
  assert.ok(session.ok);
  const logged = await session.client.schema("lift_tracker").from("workouts").insert({
    id: randomUUID(),
    started_at: "2025-06-01T08:10:00.000Z",
    ended_at: "2025-06-01T08:40:00.000Z",
    title: "Workout B",
    source: "preset",
    routine_key: "B",
    exercises: [
      {
        exercise_id: "leg_press",
        label: "Leg press",
        metric_type: "weight_reps",
        sets: [{ weight_kg: 100, reps: 10, duration_sec: null, is_warmup: false }],
      },
    ],
  });
  assert.equal(logged.error, null);
  await session.client.auth.signOut({ scope: "local" });

  const rows = [...SYNTHETIC_ROWS, "2025-06-01 10:00:00,+02:00,Extra,1800,,Leg Press,1,100,10,,,,,,"];
  const report = await databaseRun(syntheticCsv(rows), envFor(owner), { write: true });
  assert.equal(report.outcome?.stopped, "overlap");
  assert.equal(report.outcome?.fresh, 1);
  assert.equal(report.outcome?.overlapping, 1);
  assert.equal(report.outcome?.inserted, 0);
  assert.equal(storedCount(owner), 4, "three imports and the logged workout");
});

test("T8 (import): a second account can't import, and its writes are refused by the database", async () => {
  const report = await databaseRun(syntheticCsv(), envFor(second), { write: true });
  assert.equal(report.access, "not_allowed");
  assert.equal(report.outcome, null);
  assert.equal(isDatabaseRunClean(report), false);

  // Past the importer's own check, RLS refuses the insert and hides the owner's rows.
  const session = await signInOwner(envFor(second));
  assert.ok(session.ok);
  const store = supabaseWorkoutStore(session.client);
  assert.equal(await store.insert(parseStrongCsv(syntheticCsv()).workouts), "denied");
  assert.deepEqual(await store.readAll(), []);
  await session.client.auth.signOut({ scope: "local" });
  assert.equal(storedCount(second), 0);
  assert.equal(storedCount(owner), 4);
});

test("a wrong password reads and writes nothing", async () => {
  const report = await databaseRun(syntheticCsv(), { ...envFor(owner), password: "wrong-password" }, { write: true });
  assert.equal(report.access, "sign_in_failed");
  assert.equal(report.outcome, null);
});

test("#39 (local stack): legacy Chest dip (unconfirmed) replays clean while genuine set edits mismatch", async () => {
  // Simulate pre-#39 hosted storage where chest_dip_unconfirmed carries its former label.
  sql(
    `update lift_tracker.workouts
     set exercises = jsonb_set(exercises, '{1,label}', '"Chest dip (unconfirmed)"'::jsonb)
     where owner_id = '${owner.id}' and import_key = 'strong:2025-03-05T18:30:00.000Z';`,
  );

  const clean = await databaseRun(syntheticCsv(), envFor(owner), { write: false });
  assert.equal(isDatabaseRunClean(clean), true);
  assert.equal(clean.outcome?.unchanged, 3);
  assert.equal(clean.outcome?.mismatched, 0);

  const edited = SYNTHETIC_ROWS.map((row) => row.replace("Chest Dip,2,75,11", "Chest Dip,2,75,12"));
  const mismatch = await databaseRun(syntheticCsv(edited), envFor(owner), { write: false });
  assert.equal(isDatabaseRunClean(mismatch), false);
  assert.equal(mismatch.outcome?.mismatched, 1);
  assert.deepEqual(mismatch.outcome?.findings, [{ index: 1, kind: "mismatch", path: "exercises[1].sets[1].reps" }]);
});
