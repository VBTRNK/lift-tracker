// Previous, records and live feedback, including T3 (PR separation) with
// invented numbers. D6: there is no best-three-set-session metric to test.

import assert from "node:assert/strict";
import { test } from "node:test";
import { previousFor } from "../../src/domain/previous.ts";
import {
  exerciseBest,
  liveFeedback,
  positionBest,
  recordsFor,
  type ExerciseRecords,
} from "../../src/domain/records.ts";
import type { DraftExercise } from "../../src/domain/types.ts";
import { draftSet, hold, lift, sets, timed, warmup, workout } from "./helpers.ts";

const BW = 0;

// BW pull-up history: position bests 10/8/10, exercise best 10; the latest
// BW session (an import) did 8/7/5.
const pullUpHistory = [
  workout("2025-01-06T17:00:00Z", [lift("pull_up", sets(BW, 10, 8, 7), "bw_plus")], "A"),
  workout("2025-01-13T17:00:00Z", [lift("pull_up", sets(BW, 9, 7, 10), "bw_plus")], "custom"),
  workout("2025-01-20T17:00:00Z", [lift("pull_up", [...sets(5, 6), ...sets(BW, 6, 6)], "bw_plus")], "A"),
  workout("2025-01-27T17:00:00Z", [lift("pull_up", [warmup(BW, 4), ...sets(BW, 8, 7, 5)], "bw_plus")], "import"),
  workout("2025-01-29T17:00:00Z", [lift("pull_up", sets(-15, 9, 9), "bw_plus")], "custom"),
  workout("2025-02-03T17:00:00Z", [lift("chest_dip_machine", sets(BW, 20))], "B"),
];

test("Previous is the latest workout with working sets for the variant, of any source", () => {
  const previous = previousFor(pullUpHistory, "pull_up", "2025-01-28T00:00:00Z");
  assert.ok(previous);
  assert.equal(previous.started_at, "2025-01-27T17:00:00.000Z");
  assert.deepEqual(previous.sets.map((set) => set.reps), [8, 7, 5], "warm-up left out");
});

test("Previous shows the actual sets even when the load differs", () => {
  const previous = previousFor(pullUpHistory, "pull_up");
  assert.deepEqual(previous?.sets.map((set) => [set.weight_kg, set.reps]), [[-15, 9], [-15, 9]]);
});

test("Previous never fills missing positions from older workouts", () => {
  const history = [
    workout("2025-03-03T17:00:00Z", [lift("leg_press", sets(95, 12, 12, 11))], "B"),
    workout("2025-03-10T17:00:00Z", [lift("leg_press", sets(95, 13))], "B"),
  ];
  assert.deepEqual(previousFor(history, "leg_press")?.sets.map((set) => set.reps), [13]);
});

test("Previous skips a workout with only warm-ups for the variant, and continues numbering across repeats", () => {
  const history = [
    workout("2025-03-03T17:00:00Z", [
      lift("leg_press", sets(70, 12)),
      lift("db_bicep_curl", sets(12, 10)),
      lift("leg_press", sets(130, 8)),
    ], "B"),
    workout("2025-03-10T17:00:00Z", [lift("leg_press", [warmup(60, 10)])], "B"),
  ];
  const previous = previousFor(history, "leg_press");
  assert.deepEqual(previous?.sets.map((set) => [set.weight_kg, set.reps]), [[70, 12], [130, 8]]);
  assert.equal(previousFor(history, "seated_leg_curl"), null);
});

test("T3: position and exercise records at the exact load", () => {
  const records = recordsFor(pullUpHistory, "pull_up");
  assert.deepEqual(records.loads.find((load) => load.weight_kg === BW)?.by_position, [10, 8, 10]);
  assert.equal(exerciseBest(records, BW), 10);
  assert.equal(positionBest(records, 2, BW), 8);
  assert.equal(positionBest(records, 4, BW), null);
});

test("T3: BW, added load, assistance and the machine variant stay separate", () => {
  const records = recordsFor(pullUpHistory, "pull_up");
  assert.equal(exerciseBest(records, 5), 6);
  assert.equal(exerciseBest(records, -15), 9);
  assert.equal(exerciseBest(records, -0), 10, "-0 is BW");
  assert.equal(exerciseBest(records, null), null, "a missing load is not BW");
  assert.equal(exerciseBest(recordsFor(pullUpHistory, "chest_dip_bw"), BW), null);
  assert.equal(exerciseBest(recordsFor(pullUpHistory, "chest_dip_machine"), BW), 20);
});

test("T3: a load change doesn't restart position numbering", () => {
  // 2025-01-20: +5 kg at position 1, then BW at positions 2 and 3.
  const records = recordsFor(pullUpHistory.slice(2, 3), "pull_up");
  assert.deepEqual(records.loads.find((load) => load.weight_kg === BW)?.by_position, [null, 6, 6]);
  assert.deepEqual(records.loads.find((load) => load.weight_kg === 5)?.by_position, [6]);
});

test("T3: a missing load keeps its own records", () => {
  const history = [workout("2025-02-10T17:00:00Z", [lift("pull_up", sets(null, 6), "bw_plus")], "import")];
  const records = recordsFor(history, "pull_up");
  assert.equal(exerciseBest(records, null), 6);
  assert.equal(exerciseBest(records, BW), null);
});

test("holds compare by seconds; the treadmill has no records", () => {
  const history = [
    workout("2025-02-10T17:00:00Z", [timed("copenhagen_plank", [hold(20), hold(25)])], "A"),
    workout("2025-02-11T17:00:00Z", [timed("treadmill", [hold(600)])], "custom"),
  ];
  const plank = recordsFor(history, "copenhagen_plank");
  assert.equal(exerciseBest(plank, null), 25);
  assert.equal(positionBest(plank, 1, null), 20);
  assert.deepEqual(recordsFor(history, "treadmill").loads, []);
});

test("records only count workouts before a given start", () => {
  const records = recordsFor(pullUpHistory, "pull_up", "2025-01-13T17:00:00Z");
  assert.equal(exerciseBest(records, BW), 10);
  assert.deepEqual(records.loads.find((load) => load.weight_kg === BW)?.by_position, [10, 8, 7]);
});

function pullUpDraft(rows: ReturnType<typeof draftSet>[]): DraftExercise[] {
  return [{ exercise_id: "pull_up", label: "Pull-up", metric_type: "bw_plus", sets: rows }];
}

const book = new Map<string, ExerciseRecords>([["pull_up", recordsFor(pullUpHistory, "pull_up")]]);

test("T3: set two above its position best but below the exercise best is a position record only", () => {
  const [feedback] = liveFeedback(pullUpDraft([draftSet(BW, 7, true), draftSet(BW, 9, true)]), book);
  assert.equal(feedback[1]?.position, 2);
  assert.equal(feedback[1]?.position_best, 8);
  assert.equal(feedback[1]?.exercise_best, 10);
  assert.equal(feedback[1]?.status, "position_record");
  assert.equal(feedback[0]?.status, "none");
});

test("live feedback: above the exercise best is an exercise record; a tie is not a record", () => {
  const [feedback] = liveFeedback(
    pullUpDraft([draftSet(BW, 11, true), draftSet(BW, 8, true), draftSet(BW, 10, true)]),
    book,
  );
  assert.deepEqual(feedback.map((f) => f?.status), ["exercise_record", "none", "none"]);
});

test("live feedback: a first attempt at a load or position is reported apart", () => {
  const [feedback] = liveFeedback(
    pullUpDraft([draftSet(10, 4, true), draftSet(5, 3, true), draftSet(BW, 6, true), draftSet(BW, 6, true)]),
    book,
  );
  assert.equal(feedback[0]?.status, "first_at_load");
  assert.equal(feedback[1]?.status, "first_at_position", "+5 kg was only done at position 1");
  assert.equal(feedback[3]?.position, 4);
  assert.equal(feedback[3]?.status, "first_at_position");
});

test("live feedback: positions follow done sets in display order and renumber on uncheck", () => {
  const rows = [draftSet(BW, null, false), draftSet(BW, 9, true), draftSet(BW, null, false), draftSet(BW, 7, true)];
  const [before] = liveFeedback(pullUpDraft(rows), book);
  assert.deepEqual(before.map((f) => [f?.position, f?.prospective]), [[1, true], [1, false], [2, true], [2, false]]);
  assert.equal(before[0]?.position_best, 10, "prospective reference before completion");
  assert.equal(before[0]?.status, null);

  rows[1] = { ...rows[1], done: false };
  const [after] = liveFeedback(pullUpDraft(rows), book);
  assert.deepEqual(after.map((f) => f?.position), [1, 1, 1, 1]);
  assert.equal(after[3]?.status, "none", "7 against position 1's best of 10");
});

test("live feedback: warm-ups get none and repeated instances continue numbering", () => {
  const draft: DraftExercise[] = [
    { exercise_id: "pull_up", label: "Pull-up", metric_type: "bw_plus", sets: [draftSet(BW, 4, true, true), draftSet(BW, 7, true)] },
    { exercise_id: "incline_db_press", label: "Incline DB press", metric_type: "weight_reps", sets: [draftSet(20, 10, true)] },
    { exercise_id: "pull_up", label: "Pull-up", metric_type: "bw_plus", sets: [draftSet(BW, 9, true)] },
  ];
  const feedback = liveFeedback(draft, book);
  assert.equal(feedback[0][0], null);
  assert.equal(feedback[0][1]?.position, 1);
  assert.equal(feedback[1][0]?.status, "first_at_load", "no incline history");
  assert.equal(feedback[2][0]?.position, 2);
  assert.equal(feedback[2][0]?.status, "position_record");
});

// S1-R2: a blank load is never compared, and only completed sets take a position.
const importedMissingLoad = new Map<string, ExerciseRecords>([
  ["pull_up", recordsFor([workout("2025-02-10T17:00:00Z", [lift("pull_up", sets(null, 8, 7), "bw_plus")], "import")], "pull_up")],
]);

test("live feedback: a blank load on a lift isn't matched with imported missing-load sets", () => {
  const [feedback] = liveFeedback(pullUpDraft([draftSet(null, null, false), draftSet(null, 9, true)]), importedMissingLoad);
  for (const f of feedback) {
    assert.equal(f?.position_best, null);
    assert.equal(f?.exercise_best, null);
    assert.equal(f?.status, null);
    assert.equal(f?.prospective, true);
  }
  assert.equal(feedback[1]?.position, 1, "the blank checked set takes no position");
});

test("live feedback: an incomplete checked set doesn't shift the positions after it", () => {
  const draft: DraftExercise[] = [{
    exercise_id: "incline_db_press",
    label: "Incline DB press",
    metric_type: "weight_reps",
    sets: [draftSet(null, 10, true), draftSet(20, 0, true), draftSet(20, null, true), draftSet(20, 10, true)],
  }];
  const [feedback] = liveFeedback(draft, new Map());
  assert.deepEqual(feedback.map((f) => [f?.position, f?.prospective, f?.status]), [
    [1, true, null],
    [1, true, null],
    [1, true, null],
    [1, false, "first_at_load"],
  ]);
});

test("live feedback: holds still compare by seconds with no load", () => {
  const history = [workout("2025-02-10T17:00:00Z", [timed("copenhagen_plank", [hold(20)])], "A")];
  const book = new Map([["copenhagen_plank", recordsFor(history, "copenhagen_plank")]]);
  const draft: DraftExercise[] = [{
    exercise_id: "copenhagen_plank",
    label: "Copenhagen plank",
    metric_type: "duration",
    timing: "per_side",
    sets: [{ weight_kg: null, reps: null, duration_sec: 25, is_warmup: false, done: true }],
  }];
  const [[feedback]] = liveFeedback(draft, book);
  assert.equal(feedback?.exercise_best, 20);
  assert.equal(feedback?.status, "exercise_record");
});

test("#55: live feedback excludes over-limit and invalid-load checked sets from PRs and position advancement", () => {
  // Pull-up with prior best of 9 at +10 kg (from a separate history with +10 kg).
  const pullHistory = [workout("2025-02-01T17:00:00Z", [lift("pull_up", sets(10, 9), "bw_plus")], "A")];
  const pullBook = new Map<string, ExerciseRecords>([["pull_up", recordsFor(pullHistory, "pull_up")]]);
  const [pullFeedback] = liveFeedback(
    pullUpDraft([draftSet(10, 1001, true), draftSet(10, 10, true)]),
    pullBook,
  );
  assert.deepEqual(
    [pullFeedback[0]?.position, pullFeedback[0]?.prospective, pullFeedback[0]?.status, pullFeedback[0]?.exercise_best],
    [1, true, null, 9],
    "invalid over-limit reps earn no PR and keep historical exercise best intact",
  );
  assert.deepEqual(
    [pullFeedback[1]?.position, pullFeedback[1]?.prospective, pullFeedback[1]?.status],
    [1, false, "exercise_record"],
    "valid set immediately below keeps position 1",
  );

  // Negative load on weight_reps and over-limit load on bw_plus neither compare nor advance position.
  const [liftFeedback] = liveFeedback(
    [
      {
        exercise_id: "incline_db_press",
        label: "Incline DB press",
        metric_type: "weight_reps",
        sets: [draftSet(-5, 10, true), draftSet(1001, 10, true), draftSet(20, 10, true)],
      },
    ],
    new Map(),
  );
  assert.deepEqual(
    liftFeedback.map((f) => [f?.position, f?.prospective, f?.status]),
    [
      [1, true, null],
      [1, true, null],
      [1, false, "first_at_load"],
    ],
  );

  // Over-limit hold (> 86400 s) earns no PR and does not advance the valid hold below it.
  const holdHistory = [workout("2025-02-10T17:00:00Z", [timed("copenhagen_plank", [hold(20)])], "A")];
  const holdBook = new Map([["copenhagen_plank", recordsFor(holdHistory, "copenhagen_plank")]]);
  const [holdFeedback] = liveFeedback(
    [
      {
        exercise_id: "copenhagen_plank",
        label: "Copenhagen plank",
        metric_type: "duration",
        timing: "per_side",
        sets: [
          { weight_kg: null, reps: null, duration_sec: 86401, is_warmup: false, done: true },
          { weight_kg: null, reps: null, duration_sec: 25, is_warmup: false, done: true },
        ],
      },
    ],
    holdBook,
  );
  assert.deepEqual(
    holdFeedback.map((f) => [f?.position, f?.prospective, f?.status]),
    [
      [1, true, null],
      [1, false, "exercise_record"],
    ],
  );
});
