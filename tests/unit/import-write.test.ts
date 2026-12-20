// The import's pre-flight and chunked write (S6, ADR-010) against in-memory
// stores, and the env file and report rules. The database half is in
// tests/db/importer.test.ts.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { formatDatabaseReport, isDatabaseRunClean, type DatabaseRunReport } from "../../src/import/database-run.ts";
import { summarizeParse } from "../../src/import/report.ts";
import {
  importWorkouts,
  MemoryWorkoutStore,
  preflight,
  type InsertResult,
  type WorkoutStore,
} from "../../src/import/store.ts";
import { parseStrongCsv } from "../../src/import/strong.ts";
import { parseImporterEnv } from "../../src/import/supabase-store.ts";
import { compareFinishPayloads } from "../../src/domain/finish-equality.ts";
import type { Workout } from "../../src/domain/types.ts";
import { SYNTHETIC_ROWS, syntheticCsv } from "./fixtures/strong-synthetic.ts";

let n = 0;
const ids = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
const imports = () => parseStrongCsv(syntheticCsv(), ids).workouts;

function logged(started: string, ended: string): Workout {
  return {
    id: ids(),
    started_at: started,
    ended_at: ended,
    title: "Workout A",
    note: null,
    source: "preset",
    routine_key: "A",
    import_key: null,
    exercises: [
      {
        exercise_id: "pull_up",
        label: "Pull-up",
        metric_type: "bw_plus",
        sets: [{ weight_kg: 0, reps: 8, duration_sec: null, is_warmup: false }],
      },
    ],
  };
}

/** Counts insert calls; `stale` rows exist in the database but not in its read. */
class CountingStore implements WorkoutStore {
  readonly memory = new MemoryWorkoutStore();
  calls: number[] = [];
  stale: Workout[] = [];
  next: InsertResult | null = null;
  async readAll() {
    return this.memory.readAll();
  }
  async insert(workouts: readonly Workout[]): Promise<InsertResult> {
    this.calls.push(workouts.length);
    if (this.next) return this.next;
    const clash = workouts.some((w) => this.stale.some((s) => s.import_key === w.import_key));
    return clash ? "duplicate" : this.memory.insert(workouts);
  }
}

test("pre-flight: a new import overlapping a logged workout is flagged, touching included", () => {
  const [w1, w2] = imports();
  const stored = [
    logged("2025-03-03T17:30:00.000Z", "2025-03-03T18:30:00.000Z"),
    logged("2025-03-05T19:40:00.000Z", "2025-03-05T20:00:00.000Z"),
  ];
  assert.deepEqual(preflight([w1, w2], stored).findings, [
    { index: 0, kind: "overlap", with: "preset" },
    { index: 1, kind: "overlap", with: "preset" },
  ]);
  const touching = logged(w1.ended_at, "2025-03-03T19:00:00.000Z");
  assert.equal(preflight([w1], [touching]).findings.length, 1);
  const apart = logged("2025-03-03T18:00:01.000Z", "2025-03-03T19:00:00.000Z");
  assert.deepEqual(preflight([w1], [apart]), { fresh: [0], unchanged: 0, findings: [] });
});

test("pre-flight: an import whose start moved overlaps the stored import", () => {
  const [w1] = imports();
  const moved = { ...w1, started_at: "2025-03-03T17:05:00.000Z", import_key: "strong:2025-03-03T17:05:00.000Z" } as Workout;
  assert.deepEqual(preflight([moved], [w1]).findings, [{ index: 0, kind: "overlap", with: "strong_import" }]);
});

test("pre-flight: workouts that overlap within the export still finish after an interrupted write", async () => {
  const [w1, w2] = imports();
  const late = { ...w2, started_at: "2025-03-03T17:30:00.000Z", ended_at: "2025-03-03T18:30:00.000Z", import_key: "strong:2025-03-03T17:30:00.000Z" } as Workout;
  const store = new MemoryWorkoutStore();
  await store.insert([w1]);
  const outcome = await importWorkouts(store, [w1, late]);
  assert.equal(outcome.stopped, null);
  assert.deepEqual([outcome.unchanged, outcome.inserted, outcome.overlapping], [1, 1, 0]);
});

test("S6-R1: a stored import whose interval the file changed still counts for overlaps", async () => {
  const [w1, w2, w3] = imports();
  const store = new MemoryWorkoutStore();
  await store.insert([w1, w2, w3]);
  // Shortened to 30 minutes in the file; the stored row keeps its hour.
  const shortened = { ...w1, ended_at: "2025-03-03T17:30:00.000Z" } as Workout;
  const inside = {
    ...w2,
    id: ids(),
    started_at: "2025-03-03T17:40:00.000Z",
    ended_at: "2025-03-03T17:50:00.000Z",
    import_key: "strong:2025-03-03T17:40:00.000Z",
  } as Workout;
  const outcome = await importWorkouts(store, [shortened, inside, w2, w3]);
  assert.deepEqual(outcome.findings, [
    { index: 0, kind: "mismatch", path: "ended_at" },
    { index: 1, kind: "overlap", with: "strong_import" },
  ]);
  assert.equal(outcome.stopped, "overlap");
  assert.equal(store.rows.length, 3);
});

test("S6-R1: a mismatch doesn't hold back an unrelated new workout", async () => {
  const [w1, w2] = imports();
  const store = new MemoryWorkoutStore();
  await store.insert([w1]);
  const edited = { ...w1, title: "Edited" } as Workout;
  const outcome = await importWorkouts(store, [edited, w2]);
  assert.deepEqual([outcome.mismatched, outcome.inserted, outcome.overlapping], [1, 1, 0]);
  assert.equal(outcome.stopped, null);
  assert.equal(store.rows.length, 2);
});

test("pre-flight only: nothing is written", async () => {
  const store = new MemoryWorkoutStore();
  const outcome = await importWorkouts(store, imports(), { write: false });
  assert.equal(outcome.stopped, "preflight_only");
  assert.equal(outcome.fresh, 3);
  assert.equal(store.rows.length, 0);
});

test("an overlap stops the whole write", async () => {
  const store = new MemoryWorkoutStore();
  await store.insert([logged("2025-04-07T05:30:00.000Z", "2025-04-07T06:00:00.000Z")]);
  const outcome = await importWorkouts(store, imports());
  assert.equal(outcome.stopped, "overlap");
  assert.equal(outcome.inserted, 0);
  assert.equal(store.rows.length, 1);
});

test("inserts go in chunks", async () => {
  const store = new CountingStore();
  const outcome = await importWorkouts(store, imports(), { chunkSize: 2 });
  assert.deepEqual(store.calls, [2, 1]);
  assert.equal(outcome.inserted, 3);
  assert.equal(outcome.stopped, null);
});

test("a row stored after the pre-flight is a conflict; the rest of its chunk still goes in", async () => {
  const store = new CountingStore();
  const workouts = imports();
  store.stale = [workouts[1]];
  const outcome = await importWorkouts(store, workouts, { chunkSize: 2 });
  assert.deepEqual(store.calls, [2, 1, 1, 1]);
  assert.equal(outcome.inserted, 2);
  assert.equal(outcome.conflicts, 1);
  assert.deepEqual(outcome.findings, [{ index: 1, kind: "conflict" }]);
  assert.deepEqual(store.memory.rows.map((w) => w.import_key), [workouts[0].import_key, workouts[2].import_key]);
});

test("a refused write stops the run", async () => {
  const store = new CountingStore();
  store.next = "denied";
  const outcome = await importWorkouts(store, imports(), { chunkSize: 2 });
  assert.equal(outcome.stopped, "denied");
  assert.equal(outcome.inserted, 0);
  assert.deepEqual(store.calls, [2]);
});

const ENV = [
  "SUPABASE_URL=http://127.0.0.1:54521",
  "SUPABASE_PUBLISHABLE_KEY=sb_publishable_madeup",
  "IMPORT_EMAIL=owner@example.test",
  "IMPORT_PASSWORD=made-up-password",
].join("\n");

test("env file: every value is required, never echoed", () => {
  const ok = parseImporterEnv(ENV);
  assert.ok(ok.ok);
  assert.equal(ok.env.url, "http://127.0.0.1:54521");
  const missing = parseImporterEnv("SUPABASE_URL=https://example.test\nIMPORT_PASSWORD=secret-value\n");
  assert.deepEqual(missing, {
    ok: false,
    problem: "The env file lacks SUPABASE_PUBLISHABLE_KEY, IMPORT_EMAIL.",
  });
});

test("env file: a secret key or plain http to a remote host is refused", () => {
  const secret = parseImporterEnv(ENV.replace("sb_publishable_madeup", "sb_secret_madeup"));
  assert.equal(secret.ok, false);
  const jwt = (role: string) =>
    ["e30", Buffer.from(JSON.stringify({ role })).toString("base64url"), "sig"].join(".");
  assert.equal(parseImporterEnv(ENV.replace("sb_publishable_madeup", jwt("service_role"))).ok, false);
  assert.equal(parseImporterEnv(ENV.replace("sb_publishable_madeup", jwt("anon"))).ok, true);
  const remote = parseImporterEnv(ENV.replace("http://127.0.0.1:54521", "http://example.test"));
  assert.equal(remote.ok, false);
  assert.doesNotMatch(JSON.stringify([secret, remote]), /madeup|example\.test"/);
});

function report(overrides: Partial<DatabaseRunReport>): DatabaseRunReport {
  return {
    ...summarizeParse(parseStrongCsv(syntheticCsv(), ids)),
    firstLines: [2, 11, 19],
    target: "local",
    writeAsked: true,
    access: "allowed",
    outcome: null,
    imported: null,
    ...overrides,
  };
}

test("database report: findings by CSV line, never dates, notes, titles or credentials", async () => {
  const store = new MemoryWorkoutStore();
  await store.insert([logged("2025-04-07T05:30:00.000Z", "2025-04-07T06:00:00.000Z")]);
  const outcome = await importWorkouts(store, imports());
  const text = formatDatabaseReport(report({ outcome })).join("\n");
  assert.match(text, /Pre-flight: 3 new, 0 unchanged, 0 mismatched, 1 overlapping/);
  assert.match(text, /Nothing written: new workouts overlap stored ones/);
  assert.match(text, /overlapping a stored workout .*: 1 \(workouts starting at CSV lines 19\)/);
  assert.match(text, /Result: needs attention/);
  assert.doesNotMatch(text, /2025|Felt fine|easy|Workout A|Morning|example\.test|127\.0\.0\.1/);
});

test("database report: refused accounts read and write nothing", () => {
  for (const access of ["sign_in_failed", "not_allowed", "unknown"] as const) {
    const r = report({ access });
    assert.equal(isDatabaseRunClean(r), false);
    assert.match(formatDatabaseReport(r).join("\n"), /nothing read or written/);
  }
});

test("the script refuses --write without --env and an env file inside the repo", () => {
  const script = join(import.meta.dirname, "..", "..", "scripts", "strong-import.ts");
  const run = (...args: string[]) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
  const noEnv = run("x.csv", "--write");
  assert.equal(noEnv.status, 2);
  assert.match(noEnv.stderr, /--write needs --env/);
  const inside = run(join(import.meta.dirname, "fixtures", "strong-synthetic.ts"), "--env", join(import.meta.dirname, "..", "..", ".env.example"));
  assert.equal(inside.status, 2);
  assert.match(inside.stderr, /outside this repo/);
  assert.equal(run("x.csv", "--force").status, 2);
});

const SCRIPT = join(import.meta.dirname, "..", "..", "scripts", "strong-import.ts");
const REPO = join(import.meta.dirname, "..", "..");
const MARK = "PRIVATEMARK";
const runScript = (...args: string[]) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: REPO, encoding: "utf8" });

test("S6-R2: a file at the checkout root whose name starts with two dots is inside", () => {
  const file = join(REPO, `..${MARK}-${randomUUID()}.env`);
  writeFileSync(file, ENV);
  try {
    const csv = join(import.meta.dirname, "fixtures", "strong-synthetic.ts");
    const run = runScript(csv, "--env", file);
    assert.equal(run.status, 2);
    assert.match(run.stderr, /outside this repo/);
    assert.doesNotMatch(run.stdout + run.stderr, /Sign-in|Pre-flight/);
  } finally {
    unlinkSync(file);
  }
});

test("S6-R3: no argument, path or free text from the file reaches stdout, stderr or a log", () => {
  const dir = mkdtempSync(join(tmpdir(), "lift-tracker-privacy-"));
  const logs = mkdtempSync(join(tmpdir(), "lift-tracker-npm-logs-"));
  try {
    const csv = join(dir, `strong_${MARK}_20250101.csv`);
    const label = `${MARK} owner@example.test`;
    writeFileSync(csv, syntheticCsv([...SYNTHETIC_ROWS, `2025-05-02 08:00:00,+02:00,Extra,900,,${label},1,95,10,,,,,,`]));
    // The documented call is node itself. If anything routed it through npm,
    // npm's debug log would land in `logs`.
    const env = { ...process.env, npm_config_logs_dir: logs };
    const documented = (...args: string[]) =>
      spawnSync(process.execPath, [join("scripts", "strong-import.ts"), ...args], { cwd: REPO, encoding: "utf8", env });
    const runs = [
      documented(csv),
      documented(csv, `--${MARK}@example.test`),
      documented(csv, "--env", join(dir, `${MARK}.env`)),
      documented(join(dir, `${MARK}-missing.csv`)),
    ];
    assert.deepEqual(runs.map((run) => run.status), [0, 2, 2, 2]);
    assert.match(runs[0].stdout, /^Strong import: dry run/);
    assert.match(runs[0].stdout, /Unmapped exercise labels \(imported under strong: IDs\): 2\n  first at CSV line 10: 1 set rows\n  first at CSV line 22: 1 set rows/);
    for (const run of runs) assert.doesNotMatch(run.stdout + run.stderr, new RegExp(`${MARK}|example\\.test|Mystery`));
    assert.deepEqual(readdirSync(logs), []);
    assert.match(runs[1].stderr, /Usage: node scripts\/strong-import\.ts/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(logs, { recursive: true, force: true });
  }
});

test("S6-R3: no npm script runs the importer, so npm never echoes or logs its paths", () => {
  const manifest = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8")) as { scripts: Record<string, string> };
  const routes = Object.entries(manifest.scripts).filter(([, command]) => /strong-import/.test(command));
  assert.deepEqual(routes, []);
});

test("#39: pre-flight accepts legacy Chest dip (unconfirmed) on replay while reporting genuine edits", async () => {
  const rows = [
    // Mixed triceps + Chest Dip workout
    "2025-05-02 08:00:00,+02:00,Mixed,1800,,Triceps Extension,1,27.5,12,,,,,,",
    "2025-05-02 08:00:00,+02:00,Mixed,1800,,Chest Dip,1,70,10,,,,,,",
    // Chest Dip-only workout
    "2025-05-05 08:00:00,+02:00,Dip Only,1200,,Chest Dip,1,75,12,,,,,,",
    "2025-05-05 08:00:00,+02:00,Dip Only,1200,,Chest Dip,2,75,11,,,,,,",
  ];
  const incoming = parseStrongCsv(syntheticCsv(rows), ids).workouts;
  assert.equal(incoming.length, 2);

  // Stored rows keep the legacy pre-#39 display label (no hosted Chest Dip backfill).
  const stored = structuredClone(incoming);
  stored[0].exercises[1].label = "Chest dip (unconfirmed)";
  stored[1].exercises[0].label = "Chest dip (unconfirmed)";

  // Full replay is clean: both mixed and Chest Dip-only workouts are unchanged.
  assert.deepEqual(preflight(incoming, stored), { fresh: [], unchanged: 2, findings: [] });
  const store = new MemoryWorkoutStore();
  await store.insert(stored);
  const replay = await importWorkouts(store, incoming, { write: false });
  assert.deepEqual([replay.fresh, replay.unchanged, replay.mismatched], [0, 2, 0]);
  assert.deepEqual(replay.findings, []);

  // Genuine set edits on either workout still report mismatches by exact path.
  const editedMixed = parseStrongCsv(
    syntheticCsv(rows.map((r) => r.replace("Chest Dip,1,70,10", "Chest Dip,1,72.5,10"))),
    ids,
  ).workouts;
  assert.deepEqual(preflight(editedMixed, stored).findings, [
    { index: 0, kind: "mismatch", path: "exercises[1].sets[0].weight_kg" },
  ]);

  const editedDipOnly = parseStrongCsv(
    syntheticCsv(rows.map((r) => r.replace("Chest Dip,2,75,11", "Chest Dip,2,75,12"))),
    ids,
  ).workouts;
  assert.deepEqual(preflight(editedDipOnly, stored).findings, [
    { index: 1, kind: "mismatch", path: "exercises[0].sets[1].reps" },
  ]);

  // Unexpected labels (not the known legacy Chest Dip label) still mismatch.
  const oddLabel = structuredClone(stored);
  oddLabel[1].exercises[0].label = "Chest dip (other)";
  assert.deepEqual(preflight(incoming, oddLabel).findings, [
    { index: 1, kind: "mismatch", path: "exercises[0].label" },
  ]);
  const unbackfilledTriceps = structuredClone(stored);
  unbackfilledTriceps[0].exercises[0].label = "Triceps Extension";
  assert.deepEqual(preflight(incoming, unbackfilledTriceps).findings, [
    { index: 0, kind: "mismatch", path: "exercises[0].label" },
  ]);

  // Finish-recovery equality stays strict and untouched.
  assert.deepEqual(compareFinishPayloads(incoming[1], stored[1], { ignoreId: true }), {
    equal: false,
    path: "exercises[0].label",
  });
});
