// The Strong import dry run (§7) and T1 (baseline and retry), on invented
// data.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseCsv } from "../../src/import/csv.ts";
import { dryRun, formatReport, isClean } from "../../src/import/dry-run.ts";
import { importWorkouts, MemoryWorkoutStore, type ImportOutcome } from "../../src/import/store.ts";
import { parseStart, parseStrongCsv } from "../../src/import/strong.ts";
import { countsTowardRecords } from "../../src/domain/catalogue.ts";
import { e1rmPoints, loggedExercises, workoutsWith } from "../../src/domain/lift-graph.ts";
import { previousFor } from "../../src/domain/previous.ts";
import { exerciseBest, recordsFor } from "../../src/domain/records.ts";
import { summarize } from "../../src/domain/summaries.ts";
import { validateWorkout } from "../../src/domain/validate.ts";
import { lift, sets, workout } from "./helpers.ts";
import { SYNTHETIC_ROWS, syntheticCsv } from "./fixtures/strong-synthetic.ts";

let n = 0;
const ids = () => `id-${++n}`;

const counts = (outcome: ImportOutcome) => ({
  fresh: outcome.fresh,
  inserted: outcome.inserted,
  unchanged: outcome.unchanged,
  mismatched: outcome.mismatched,
});

test("CSV reader: quotes, escaped quotes, line breaks in quotes, CRLF, BOM", () => {
  const rows = parseCsv('﻿a,b\r\n"x, ""y""","line\nbreak"\r\n\r\nlast,\n');
  assert.deepEqual(rows, [
    { line: 1, fields: ["a", "b"] },
    { line: 2, fields: ['x, "y"', "line\nbreak"] },
    { line: 5, fields: ["last", ""] },
  ]);
  assert.throws(() => parseCsv('a,"open\n'));
});

test("start instants come from the local date and the numeric UTC offset", () => {
  assert.equal(parseStart("2025-03-03 18:00:00", "+01:00"), Date.parse("2025-03-03T17:00:00Z"));
  assert.equal(parseStart("2025-04-07 07:15", "+0200"), Date.parse("2025-04-07T05:15:00Z"));
  assert.equal(parseStart("2025-04-07 07:15:00", "UTC-05:30"), Date.parse("2025-04-07T12:45:00Z"));
  assert.equal(parseStart("2025-02-30 07:15:00", "+01:00"), null);
  assert.equal(parseStart("2025-04-07 07:15:00", "Europe/Amsterdam"), null);
  assert.equal(parseStart("2025-04-07 07:15:00", "+01:99"), null, "S1-N1: minutes above 59");
  assert.equal(parseStart("2025-04-07 07:15:00", "+01:59"), Date.parse("2025-04-07T05:16:00Z"));
});

test("S6: Strong's Timezone gives the offset after the zone name; the name is never resolved", () => {
  const at = (timezone: string) => parseStart("2025-04-07 07:15:00", timezone);
  assert.equal(at("Europe/Amsterdam (+02:00) [CEST]"), Date.parse("2025-04-07T05:15:00Z"));
  assert.equal(at("Europe/Amsterdam (+01:00)"), Date.parse("2025-04-07T06:15:00Z"), "the offset wins over the zone");
  assert.equal(at("America/St_Johns (-02:30) [NDT]"), Date.parse("2025-04-07T09:45:00Z"));
  assert.equal(at("Europe/Amsterdam (+01:99) [CET]"), null);
  assert.equal(at("Europe/Amsterdam [CET]"), null);
  assert.equal(at("Europe/Amsterdam (CET)"), null);
  assert.equal(at("(+01:00) [CET]"), null, "a zone name is required before the offset");
});

test("S6-fix-R1: one workout may mix spellings of one offset; it imports clean and retries unchanged", async () => {
  const rows = [
    "2024-06-02 07:12:34,Asia/Kolkata (+05:30) [IST],Example,600,,Pull Up,1,0,9,,,,,,",
    "2024-06-02 07:12:34,Asia/Kolkata (+05:30),Example,600,,Pull Up,2,0,9,,,,,,",
    "2024-06-02 07:12:34,+05:30,Example,600,,Pull Up,3,0,8,,,,,,",
  ];
  const parsed = parseStrongCsv(syntheticCsv(rows), ids);
  assert.deepEqual(parsed.problems, []);
  assert.equal(parsed.workouts.length, 1);
  assert.equal(parsed.workouts[0].import_key, "strong:2024-06-02T01:42:34.000Z");
  assert.equal(parsed.workouts[0].exercises[0].sets.length, 3);

  const report = await dryRun(syntheticCsv(rows), ids);
  assert.deepEqual(counts(report.first), { fresh: 1, inserted: 1, unchanged: 0, mismatched: 0 });
  assert.deepEqual(counts(report.retry), { fresh: 0, inserted: 0, unchanged: 1, mismatched: 0 });
  assert.ok(isClean(report));
});

test("S6-fix-R1: rows of one start instant with different offsets are still inconsistent", () => {
  // 18:00 at +01:00 and 19:00 at +02:00 are the same instant.
  const rows = [
    "2025-03-03 18:00:00,Europe/Amsterdam (+01:00) [CET],Clash,600,,Pull Up,1,0,9,,,,,,",
    "2025-03-03 19:00:00,Europe/Amsterdam (+02:00) [CEST],Clash,600,,Pull Up,2,0,9,,,,,,",
  ];
  const { problems, workouts } = parseStrongCsv(syntheticCsv(rows), ids);
  assert.deepEqual(problems, [{ category: "inconsistent workout fields", line: 3 }]);
  assert.equal(workouts.length, 1);
});

test("S6-fix-N1/N3: notes and distances are counted on every source row and never block it", async () => {
  const rows = [
    // An unparsable distance: counted, and the timed set still imports.
    "2025-05-02 08:00:00,+02:00,Cardio,900,,Running (Treadmill),1,,,,n/a,600,,,",
    // Zero in any spelling is no distance.
    "2025-05-03 08:00:00,+02:00,Cardio,900,,Running (Treadmill),1,,,,0.0,600,,,",
    // A row skipped for its date still has its note counted.
    "2025-13-01 08:00:00,+02:00,Bad,900,,Leg Press,1,95,10,,,,,,a note",
    // So does a row skipped for a bad number.
    "2025-05-04 08:00:00,+02:00,Odd,900,,Leg Press,1,abc,10,,,,,,a note",
  ];
  const parsed = parseStrongCsv(syntheticCsv(rows), ids);
  assert.equal(parsed.distancesDropped, 1);
  assert.equal(parsed.exerciseNotesDropped, 2);
  assert.deepEqual(parsed.problems, [
    { category: "bad date or timezone", line: 4 },
    { category: "bad number", line: 5 },
  ]);
  assert.deepEqual(
    parsed.workouts.map((w) => w.exercises[0].sets),
    [
      [{ weight_kg: null, reps: null, duration_sec: 600, is_warmup: false }],
      [{ weight_kg: null, reps: null, duration_sec: 600, is_warmup: false }],
    ],
  );
});

test("§7: workouts group by start instant, with end time, title, note and import key", () => {
  const { workouts, problems } = parseStrongCsv(syntheticCsv(), ids);
  assert.deepEqual(problems, []);
  assert.equal(workouts.length, 3);
  const [w1, w2, w3] = workouts;
  assert.equal(w1.started_at, "2025-03-03T17:00:00.000Z");
  assert.equal(w1.ended_at, "2025-03-03T18:00:00.000Z");
  assert.equal(w1.import_key, "strong:2025-03-03T17:00:00.000Z");
  assert.equal(w1.source, "strong_import");
  assert.equal(w1.routine_key, null);
  assert.equal(w1.title, "Workout A");
  assert.equal(w1.note, "Felt fine", "kept once");
  assert.equal(w2.note, null);
  assert.equal(w3.started_at, "2025-04-07T05:15:00.000Z");
  assert.equal(w3.note, 'Short, "easy" one');
});

test("§7: exercise order kept, sets sorted by number, untagged sets are working", () => {
  const [w1, , w3] = parseStrongCsv(syntheticCsv(), ids).workouts;
  assert.deepEqual(w1.exercises.map((e) => e.exercise_id), [
    "incline_db_press",
    "pull_up",
    "treadmill",
    "strong:mystery_move",
  ]);
  assert.deepEqual(
    w1.exercises[0].sets.map((s) => [s.weight_kg, s.reps, s.is_warmup]),
    [[10, 10, true], [22.5, 10, false], [22.5, 9, false], [20, 10, false]],
  );
  assert.deepEqual(w3.exercises.map((e) => e.exercise_id), ["pull_up", "incline_db_press", "pull_up"]);
  assert.deepEqual(previousFor([w3], "pull_up")?.sets.map((s) => s.reps), [11, 9], "repeated instance continues");
});

test("§7: Pull Up keeps BW, added load and a missing load apart", () => {
  const [w1] = parseStrongCsv(syntheticCsv(), ids).workouts;
  const pullUp = w1.exercises[1];
  assert.equal(pullUp.metric_type, "bw_plus");
  assert.deepEqual(pullUp.sets.map((s) => s.weight_kg), [0, 5, null]);
});

test("§7: assisted dips map -0 to BW and keep assistance negative; Chest Dip stays apart (D5)", () => {
  const [, w2] = parseStrongCsv(syntheticCsv(), ids).workouts;
  const [assisted, unqualified, seated, standing, lateral] = w2.exercises;
  assert.equal(assisted.exercise_id, "chest_dip_bw");
  assert.ok(Object.is(assisted.sets[0].weight_kg, 0));
  assert.equal(assisted.sets[1].weight_kg, -17.5);
  assert.equal(unqualified.exercise_id, "chest_dip_unconfirmed");
  assert.equal(unqualified.label, "Chest dip (historical)");
  assert.equal(seated.exercise_id, "seated_db_overhead_press");
  assert.equal(standing.exercise_id, "db_overhead_press");
  assert.equal(lateral.sets[0].weight_kg, 6.25);
});

test("§7: the timed treadmill entry keeps its seconds, with no load or reps", () => {
  const [w1] = parseStrongCsv(syntheticCsv(), ids).workouts;
  const row = w1.exercises[2];
  assert.equal(row.metric_type, "duration");
  assert.deepEqual(row.sets, [{ weight_kg: null, reps: null, duration_sec: 600, is_warmup: false }]);
});

test("T1: two dry-run imports leave the same store, and the retry changes nothing", async () => {
  const report = await dryRun(syntheticCsv(), ids);
  assert.equal(report.rows, 20);
  assert.deepEqual(counts(report.first), { fresh: 3, inserted: 3, unchanged: 0, mismatched: 0 });
  assert.deepEqual(counts(report.retry), { fresh: 0, inserted: 0, unchanged: 3, mismatched: 0 });
  assert.equal(report.retry.stopped, null);
  assert.deepEqual(report.store, {
    workouts: 3,
    setRows: 20,
    repRows: 19,
    timedRows: 1,
    warmupRows: 1,
    mixedLoadSessions: 3,
  });
  assert.deepEqual([...report.unmapped], [["Mystery Move", 1]]);
  assert.equal(report.exerciseNotesDropped, 1);
  assert.equal(report.distancesDropped, 1);
  assert.ok(isClean(report));
});

test("T1: a rerun reports a changed workout as a mismatch and never replaces it", async () => {
  const store = new MemoryWorkoutStore();
  await importWorkouts(store, parseStrongCsv(syntheticCsv(), ids).workouts);
  const edited = SYNTHETIC_ROWS.map((row) => row.replace("Chest Dip,2,75,11", "Chest Dip,2,75,12"));
  const outcome = await importWorkouts(store, parseStrongCsv(syntheticCsv(edited), ids).workouts);
  assert.deepEqual(counts(outcome), { fresh: 0, inserted: 0, unchanged: 2, mismatched: 1 });
  assert.deepEqual(outcome.findings, [{ index: 1, kind: "mismatch", path: "exercises[1].sets[1].reps" }]);
  assert.equal(store.rows.length, 3);
  assert.equal(store.rows[1].exercises[1].sets[1].reps, 11);
});

test("problems are reported by category and line, and those rows are skipped", async () => {
  const rows = [
    ...SYNTHETIC_ROWS,
    "2025-13-01 10:00:00,+01:00,Bad,60,,Leg Press,1,100,10,,,,,,",
    "2025-05-01 10:00:00,+01:00,Odd,600,,Leg Press,1,,10,,,,,,",
    "2025-05-01 10:00:00,+01:00,Odd,600,,Leg Press,X,100,10,,,,,,",
    "2025-05-01 10:00:00,+01:00,Odd,600,,Leg Press,2,100,10,,,,,,",
  ];
  const report = await dryRun(syntheticCsv(rows), ids);
  assert.deepEqual([...report.problems], [
    ["bad date or timezone", [22]],
    ["unknown set order", [24]],
    ["missing load", [23]],
  ]);
  assert.equal(report.store.workouts, 4, "the rest of the Odd workout still imports");
  assert.equal(isClean(report), false);
});

test("a missing column stops the run before anything is read", () => {
  assert.throws(
    () => parseStrongCsv("Date,Timezone\r\n"),
    /^Error: Missing columns: Workout, Workout Duration \(s\), Exercise, Set, Weight \(kg\), Reps, Duration \(s\)$/,
  );
});

test("the report prints counts and labels, never dates, loads, notes or titles", async () => {
  const text = formatReport(await dryRun(syntheticCsv(), ids)).join("\n");
  assert.match(text, /Store: 3 workouts, 20 set rows/);
  assert.match(text, /Rows with exercise notes not imported: 1\nRows with distances not imported: 1\n/);
  assert.doesNotMatch(text, /2025|17\.5|22\.5|Felt fine|easy|Workout A|Morning/);
});

test("the script needs an explicit path and prints the report", () => {
  const script = join(import.meta.dirname, "..", "..", "scripts", "strong-import.ts");
  const none = spawnSync(process.execPath, [script], { encoding: "utf8" });
  assert.equal(none.status, 2);
  assert.match(none.stderr, /Usage/);
  const write = spawnSync(process.execPath, [script, "x.csv", "--write"], { encoding: "utf8" });
  assert.equal(write.status, 2);

  const dir = mkdtempSync(join(tmpdir(), "lift-tracker-import-"));
  try {
    const file = join(dir, "synthetic.csv");
    writeFileSync(file, syntheticCsv());
    const run = spawnSync(process.execPath, [script, file], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /Retry: 0 inserted, 3 unchanged, 0 mismatched/);
    assert.match(run.stdout, /Result: clean/);
    assert.doesNotMatch(run.stdout, /2025|Felt fine/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("S1-R1: Strong's treadmill labels map to the treadmill entry, outside records", () => {
  const rows = [
    "2025-05-02 08:00:00,+02:00,Cardio,900,,Walking (Treadmill),1,0,0,,2000,900,,,",
    "2025-05-03 08:00:00,+02:00,Cardio,900,,Running (Treadmill),1,,,,1500,450,,,",
  ];
  const { workouts, unmapped, problems } = parseStrongCsv(syntheticCsv(rows), ids);
  assert.deepEqual(problems, []);
  assert.deepEqual([...unmapped], []);
  for (const workout of workouts) {
    assert.equal(workout.exercises[0].exercise_id, "treadmill");
    assert.equal(workout.exercises[0].metric_type, "duration");
  }
  assert.equal(countsTowardRecords("treadmill"), false);
});

test("S1-N2: differing workout notes are reported even when the first row has none", () => {
  const rows = [
    "2025-05-02 08:00:00,+02:00,Notes,900,,Leg Press,1,95,10,,,,,,",
    "2025-05-02 08:00:00,+02:00,Notes,900,,Leg Press,2,95,10,,,,,First,",
    "2025-05-02 08:00:00,+02:00,Notes,900,,Leg Press,3,95,10,,,,,Second,",
  ];
  const result = parseStrongCsv(syntheticCsv(rows), ids);
  assert.deepEqual(result.problems, [{ category: "inconsistent workout fields", line: 4 }]);
  assert.equal(result.workouts[0].note, "First", "imported with the first note");
});

test("S1-N2: the report states each problem's effect", async () => {
  const rows = [
    "2025-05-02 08:00:00,+02:00,Odd,abc,,Leg Press,1,95,10,,,,,,",
    "2025-05-03 08:00:00,+02:00,Odd,900,,Leg Press,1,,10,,,,,,",
    "2025-05-03 08:00:00,+02:00,Odd,900,,Leg Press,2,95,10,,,,,A,",
    "2025-05-03 08:00:00,+02:00,Odd,900,,Leg Press,3,95,10,,,,,B,",
  ];
  const text = formatReport(await dryRun(syntheticCsv(rows), ids)).join("\n");
  assert.match(text, /bad workout duration \(workout skipped\): 1 \(lines 2\)/);
  assert.match(text, /missing load \(row skipped\): 1 \(lines 3\)/);
  assert.match(text, /inconsistent workout fields \(imported with the first row's values\): 1 \(lines 5\)/);
});

test("S1-N3: an out-of-range value skips only its row", () => {
  const rows = [
    "2025-05-02 08:00:00,+02:00,Big,900,,Leg Press,1,95,10,,,,,,",
    "2025-05-02 08:00:00,+02:00,Big,900,,Leg Press,2,95,5000,,,,,,",
    "2025-05-02 08:00:00,+02:00,Big,900,,Leg Press,3,1500,10,,,,,,",
    "2025-05-02 08:00:00,+02:00,Big,900,,Copenhagen Plank,1,,,,,90000,,,",
  ];
  const { workouts, problems } = parseStrongCsv(syntheticCsv(rows), ids);
  assert.deepEqual(problems, [
    { category: "value out of range", line: 3 },
    { category: "value out of range", line: 4 },
    { category: "value out of range", line: 5 },
  ]);
  assert.equal(workouts.length, 1);
  assert.deepEqual(workouts[0].exercises.map((e) => e.sets.length), [1]);
});

test("S2-N2: a workout the schema would refuse is skipped with the failing field named", () => {
  const longTitle = "T".repeat(201);
  const longNote = "N".repeat(5001);
  const rows = [
    `2025-05-03 08:00:00,+02:00,${longTitle},900,,Leg Press,1,95,10,,,,,,`,
    `2025-05-04 08:00:00,+02:00,Fine,900,,Leg Press,1,95,10,,,,,${longNote},`,
    "2025-05-05 08:00:00,+02:00,Fine,900,,Leg Press,1,95,10,,,,,,",
  ];
  const { workouts, problems } = parseStrongCsv(syntheticCsv(rows), ids);
  assert.deepEqual(problems, [
    { category: "workout title too long", line: 2 },
    { category: "workout note too long", line: 3 },
  ]);
  assert.equal(workouts.length, 1);
});

test("#24: Strong's Triceps Extension maps to triceps_extension and unifies with live Workout A history", async () => {
  const rows = [
    "2025-05-02 08:00:00,+02:00,Example A,1800,,Triceps Extension (Machine),1,25,13,,,,,,",
    "2025-05-09 08:00:00,+02:00,Example A,1800,,Triceps Extension,1,27.5,12,,,,,,",
    "2025-05-09 08:00:00,+02:00,Example A,1800,,Triceps Extension,2,27.5,11,,,,,,",
  ];
  const csv = syntheticCsv(rows);
  const { workouts, unmapped, problems } = parseStrongCsv(csv, ids);
  assert.deepEqual(problems, []);
  assert.deepEqual([...unmapped], []);
  assert.equal(workouts.length, 2);
  for (const imported of workouts) {
    assert.deepEqual(validateWorkout(imported), []);
    assert.equal(imported.exercises[0].exercise_id, "triceps_extension");
    assert.equal(imported.exercises[0].label, "Triceps extension");
    assert.equal(imported.exercises[0].metric_type, "weight_reps");
  }

  const report = await dryRun(csv, ids);
  assert.deepEqual(counts(report.first), { fresh: 2, inserted: 2, unchanged: 0, mismatched: 0 });
  assert.deepEqual(counts(report.retry), { fresh: 0, inserted: 0, unchanged: 2, mismatched: 0 });
  assert.ok(isClean(report));

  const liveA = workout("2025-05-16T06:00:00.000Z", [lift("triceps_extension", sets(27.5, 14, 12))], "A");
  liveA.exercises[0].label = "Triceps extension";
  const history = [...workouts, liveA];

  // Before the live Workout A, Previous and PR come directly from the imported "Triceps Extension" session.
  const beforeLive = summarize(workouts, ["triceps_extension"]).triceps_extension;
  assert.deepEqual(
    previousFor(history, "triceps_extension", liveA.started_at)?.sets.map((set) => [set.weight_kg, set.reps]),
    [[27.5, 12], [27.5, 11]],
  );
  assert.deepEqual(beforeLive.previous?.sets.map((set) => [set.weight_kg, set.reps]), [[27.5, 12], [27.5, 11]]);
  assert.equal(exerciseBest(recordsFor(workouts, "triceps_extension"), 25), 13);
  assert.equal(exerciseBest(beforeLive.records, 27.5), 12);

  // Across full history, there is one unified triceps_extension entry with no duplicate Strong label.
  assert.deepEqual(
    loggedExercises(history).map((entry) => [entry.id, entry.label, entry.sessions]),
    [["triceps_extension", "Triceps extension", 3]],
  );
  assert.equal(workoutsWith(history, "triceps_extension").length, 3);
  assert.equal(e1rmPoints(history, "triceps_extension", "weight_reps", () => null).length, 3);
});
