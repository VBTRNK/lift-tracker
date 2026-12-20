// What each logger row is compared with, and the per-exercise rest
// (ADR-013). Invented data only.

import assert from "node:assert/strict";
import { test } from "node:test";
import { rowComparisons, unshownPrevious } from "../../src/domain/comparisons.ts";
import {
  applyDraftAction,
  applyRestDefaults,
  buildSubmission,
  checkedRowProblems,
  clampRest,
  createDraft,
  doneRowProblem,
  presetTemplate,
  setRowState,
  toDraftExercises,
  type DraftAction,
  type DraftState,
} from "../../src/domain/draft.ts";
import { catalogueDefinition } from "../../src/domain/exercises.ts";
import { liveFeedback } from "../../src/domain/records.ts";
import { ROUTINES } from "../../src/domain/routines.ts";
import { loggableExerciseIds, summarize } from "../../src/domain/summaries.ts";
import type { Workout } from "../../src/domain/types.ts";
import { hold, lift, sets, timed, workout } from "./helpers.ts";

const legPress = catalogueDefinition("leg_press")!;

const T0 = Date.parse("2026-03-02T17:00:00Z");
let keys = 0;
const ctx = { now: T0, newKey: () => `k${++keys}` };
const press = "incline_db_press";

function start(history: Workout[], defaults: Record<string, number> = {}): DraftState {
  const template = applyRestDefaults(presetTemplate(ROUTINES.A, history), defaults);
  return { draft: createDraft(template, "22222222-2222-4222-8222-222222222222", new Date(T0).toISOString()), undo: null };
}

function run(state: DraftState, ...actions: DraftAction[]): DraftState {
  return actions.reduce((current, action) => applyDraftAction(current, action, ctx), state);
}

const history = [workout("2026-02-23T17:00:00Z", [lift(press, sets(20, 10, 9, 8))], "A")];

function pressRows(state: DraftState) {
  const index = state.draft.exercises.findIndex((e) => e.exercise_id === press);
  return { entry: state.draft.exercises[index], rows: rowComparisons(state.draft, summarize(history, loggableExerciseIds()))[index] };
}

test("each row keeps its number and is compared with the previous set at its place", () => {
  const state = start(history);
  const { entry, rows } = pressRows(state);
  assert.equal(entry.sets.length, 3);
  assert.deepEqual(
    rows.map((row) => [row?.row_number, row?.position, row?.previous?.reps, row?.position_best, row?.status]),
    [
      [1, 1, 10, 10, null],
      [2, 2, 9, 9, null],
      [3, 3, 8, 8, null],
    ],
  );
});

test("a skipped row moves the later checked rows up, and the row says which set it is compared with", () => {
  let state = start(history);
  const { entry } = pressRows(state);
  const [, second] = entry.sets;
  state = run(state, { type: "set_value", exercise: entry.key, set: second.key, field: "reps", text: "10" }, { type: "toggle_done", exercise: entry.key, set: second.key });
  const { rows } = pressRows(state);
  // Row 2 is the first set done, so it counts as set 1: 10 at 20 kg ties set 1's best.
  assert.deepEqual([rows[1]?.row_number, rows[1]?.position, rows[1]?.previous?.reps, rows[1]?.status], [2, 1, 10, "none"]);
  // The unchecked rows keep the places they take if they are done too.
  assert.deepEqual([rows[0]?.position, rows[2]?.position], [1, 3]);
});

test("every set of last time stays visible when skipped rows move the comparisons", () => {
  let state = start(history);
  const { entry } = pressRows(state);
  const [, second, third] = entry.sets;
  state = run(
    state,
    { type: "set_value", exercise: entry.key, set: second.key, field: "reps", text: "10" },
    { type: "toggle_done", exercise: entry.key, set: second.key },
    { type: "set_value", exercise: entry.key, set: third.key, field: "reps", text: "9" },
    { type: "toggle_done", exercise: entry.key, set: third.key },
  );
  const { rows } = pressRows(state);
  // Row 1 (unchecked) and row 2 both show previous set 1; row 3 shows set 2.
  assert.deepEqual(rows.map((row) => row?.position), [1, 1, 2]);
  const previous = summarize(history, loggableExerciseIds())[press].previous;
  assert.deepEqual(unshownPrevious(rows, previous).map(({ position, set }) => [position, set.reps]), [[3, 8]]);
});

test("before Done, a row shows the exercise best at its exact load, even where its place has none", () => {
  const mixed = [workout("2026-02-23T17:00:00Z", [lift(press, [...sets(20, 10, 9), ...sets(22.5, 6)])], "A")];
  let state = start(mixed);
  const index = state.draft.exercises.findIndex((e) => e.exercise_id === press);
  const entry = state.draft.exercises[index];
  state = run(state, { type: "set_value", exercise: entry.key, set: entry.sets[0].key, field: "weight", text: "22,5" });
  const row = rowComparisons(state.draft, summarize(mixed, loggableExerciseIds()))[index][0];
  assert.deepEqual([row?.load_kg, row?.exercise_best, row?.position_best], [22.5, 6, null]);
});

test("a hold shows its exercise best and its place's best before Done", () => {
  const plank = "copenhagen_plank";
  const holds = [workout("2026-02-23T17:00:00Z", [timed(plank, [hold(15), hold(20)])], "A")];
  const state = start(holds);
  const index = state.draft.exercises.findIndex((e) => e.exercise_id === plank);
  const row = rowComparisons(state.draft, summarize(holds, loggableExerciseIds()))[index][0];
  assert.deepEqual([row?.exercise_best, row?.position_best, row?.previous?.duration_sec], [20, 15, 15]);
});

test("a warm-up has no number and no comparison; the rows after it keep theirs", () => {
  let state = start(history);
  const { entry } = pressRows(state);
  state = run(state, { type: "toggle_warmup", exercise: entry.key, set: entry.sets[0].key });
  const { rows } = pressRows(state);
  assert.equal(rows[0], null);
  assert.deepEqual(rows.slice(1).map((row) => [row?.row_number, row?.position]), [[1, 1], [2, 2]]);
});

test("a beaten set at its place is a record, labelled with its place", () => {
  let state = start(history);
  const { entry } = pressRows(state);
  const third = entry.sets[2];
  state = run(
    state,
    ...entry.sets.slice(0, 2).map((set): DraftAction => ({ type: "toggle_done", exercise: entry.key, set: set.key })),
    { type: "set_value", exercise: entry.key, set: third.key, field: "reps", text: "9" },
    { type: "toggle_done", exercise: entry.key, set: third.key },
  );
  const { rows } = pressRows(state);
  assert.equal(rows[2]?.status, "position_record");
  assert.equal(rows[2]?.load_kg, 20);
});

test("rest: whole 15-second steps from 15 s to 10 min", () => {
  assert.deepEqual([clampRest(0), clampRest(97), clampRest(150), clampRest(9999), clampRest(Number.NaN)], [15, 90, 150, 600, 90]);
});

test("rest: the remembered rest replaces the routine's, and a change applies to the next ticked set", () => {
  let state = start(history, { [press]: 120, unknown_exercise: 60 });
  const { entry } = pressRows(state);
  assert.equal(entry.rest_sec, 120);
  state = run(state, { type: "set_rest", exercise: entry.key, rest_sec: 135 });
  const changed = pressRows(state).entry;
  assert.equal(changed.rest_sec, 135);
  state = run(state, { type: "toggle_done", exercise: entry.key, set: changed.sets[0].key });
  assert.deepEqual(
    [state.draft.timer?.duration_sec, state.draft.timer?.ends_at, state.draft.timer?.exercise_label],
    [135, T0 + 135_000, changed.label],
  );
  // Changing the exercise's rest leaves the running countdown alone.
  state = run(state, { type: "set_rest", exercise: entry.key, rest_sec: 60 });
  assert.equal(state.draft.timer?.ends_at, T0 + 135_000);
});

test("rest: an added exercise takes its remembered rest", () => {
  const state = run(start(history), { type: "add_exercise", exercise: legPress, previous: null, rest_sec: 75 });
  assert.equal(state.draft.exercises.at(-1)?.rest_sec, 75);
});

test("#55: invalid checked sets earn no PR and do not advance the working position of valid sets below", () => {
  const pullHistory = [
    workout("2026-02-23T17:00:00Z", [lift("pull_up", sets(10, 9, 8), "bw_plus")], "A"),
  ];
  let state = start(pullHistory);
  const pullIndex = state.draft.exercises.findIndex((e) => e.exercise_id === "pull_up");
  const pull = state.draft.exercises[pullIndex];
  const [s1, s2, s3] = pull.sets;

  // Row 1 checked with 1001 reps (over limit); row 2 checked with 10 reps (valid, beats prior 9 at +10 kg).
  state = run(
    state,
    { type: "set_value", exercise: pull.key, set: s1.key, field: "weight", text: "10" },
    { type: "set_value", exercise: pull.key, set: s1.key, field: "reps", text: "1001" },
    { type: "toggle_done", exercise: pull.key, set: s1.key },
    { type: "set_value", exercise: pull.key, set: s2.key, field: "weight", text: "10" },
    { type: "set_value", exercise: pull.key, set: s2.key, field: "reps", text: "10" },
    { type: "toggle_done", exercise: pull.key, set: s2.key },
    { type: "set_value", exercise: pull.key, set: s3.key, field: "weight", text: "10" },
    { type: "set_value", exercise: pull.key, set: s3.key, field: "reps", text: "9" },
    { type: "toggle_done", exercise: pull.key, set: s3.key },
  );

  const rows = rowComparisons(state.draft, summarize(pullHistory, loggableExerciseIds()))[pullIndex];
  // Row 1 stays invalid with no PR, while keeping its load, Previous, and historical exercise best intact.
  assert.deepEqual(
    [rows[0]?.row_number, rows[0]?.position, rows[0]?.load_kg, rows[0]?.exercise_best, rows[0]?.previous?.reps, rows[0]?.status],
    [1, 1, 10, 9, 9, null],
  );
  // Row 2 takes position 1 (not 2!), compares with set 1 (9 reps), and earns exercise_record.
  assert.deepEqual(
    [rows[1]?.row_number, rows[1]?.position, rows[1]?.previous?.reps, rows[1]?.status],
    [2, 1, 9, "exercise_record"],
  );
  // Row 3 takes position 2, compares with set 2 (8 reps), and earns position_record (9 > 8, tied with exercise best 9).
  assert.deepEqual(
    [rows[2]?.row_number, rows[2]?.position, rows[2]?.previous?.reps, rows[2]?.status],
    [3, 2, 8, "position_record"],
  );
});

test("#55: invalid checked negative load on weight_reps and over-limit hold stay uncounted", () => {
  const plankHistory = [
    workout("2026-02-23T17:00:00Z", [lift(press, sets(20, 10, 9)), timed("copenhagen_plank", [hold(20)])], "A"),
  ];
  let state = start(plankHistory);
  const pressIndex = state.draft.exercises.findIndex((e) => e.exercise_id === press);
  const pressEntry = state.draft.exercises[pressIndex];
  state = run(
    state,
    { type: "set_value", exercise: pressEntry.key, set: pressEntry.sets[0].key, field: "weight", text: "-5" },
    { type: "set_value", exercise: pressEntry.key, set: pressEntry.sets[0].key, field: "reps", text: "10" },
    { type: "toggle_done", exercise: pressEntry.key, set: pressEntry.sets[0].key },
    { type: "set_value", exercise: pressEntry.key, set: pressEntry.sets[1].key, field: "weight", text: "20" },
    { type: "set_value", exercise: pressEntry.key, set: pressEntry.sets[1].key, field: "reps", text: "11" },
    { type: "toggle_done", exercise: pressEntry.key, set: pressEntry.sets[1].key },
  );
  const pRows = rowComparisons(state.draft, summarize(plankHistory, loggableExerciseIds()))[pressIndex];
  assert.deepEqual([pRows[0]?.load_kg, pRows[0]?.status], [null, null]);
  assert.deepEqual([pRows[1]?.row_number, pRows[1]?.position, pRows[1]?.status], [2, 1, "exercise_record"]);

  const plankIndex = state.draft.exercises.findIndex((e) => e.exercise_id === "copenhagen_plank");
  const plankEntry = state.draft.exercises[plankIndex];
  state = run(
    state,
    { type: "add_set", exercise: plankEntry.key },
  );
  const updatedPlank = state.draft.exercises[plankIndex];
  state = run(
    state,
    { type: "set_value", exercise: updatedPlank.key, set: updatedPlank.sets[0].key, field: "duration", text: "86401" },
    { type: "toggle_done", exercise: updatedPlank.key, set: updatedPlank.sets[0].key },
    { type: "set_value", exercise: updatedPlank.key, set: updatedPlank.sets[1].key, field: "duration", text: "25" },
    { type: "toggle_done", exercise: updatedPlank.key, set: updatedPlank.sets[1].key },
  );
  const hRows = rowComparisons(state.draft, summarize(plankHistory, loggableExerciseIds()))[plankIndex];
  assert.deepEqual([hRows[0]?.status, hRows[0]?.exercise_best], [null, 20]);
  assert.deepEqual([hRows[1]?.row_number, hRows[1]?.position, hRows[1]?.status], [2, 1, "exercise_record"]);
});

test("#55 (N1): liveFeedback completeness matches done && doneRowProblem === null across token tables, repeats, and non-counted lifts", () => {
  const loadTokens = [
    "", "0", "-0", "+7", "7,", "7.", "7,5", "7.25", "7,555", "-5", "-1000",
    "-1000,01", "-1001", "1000", "1000,00", "1000,01", "1001", "1e3", "00012", " 20 ", "abc",
  ];
  const countTokens = [
    "", "0", "1", "10", "1000", "1001", "86400", "86401", "7,", "-1", " 8 ", "abc",
  ];

  for (const metric of ["weight_reps", "bw_plus"] as const) {
    const base = start(history).draft;
    const exerciseId = metric === "bw_plus" ? "pull_up" : press;
    for (const weight of loadTokens) {
      for (const reps of countTokens) {
        for (const done of [false, true]) {
          const entry = {
            key: "e0",
            exercise_id: exerciseId,
            label: metric === "bw_plus" ? "Pull-up" : "Incline DB press",
            unit_label: metric === "bw_plus" ? "kg added" : "kg",
            target: null,
            rest_sec: 90,
            metric_type: metric,
            sets: [{ key: "s0", is_warmup: false, done, weight, reps, duration: "" }],
          };
          const draft = { ...base, exercises: [entry] };
          const [[fb]] = liveFeedback(toDraftExercises(draft), new Map());
          const expectedComplete = done && doneRowProblem(entry, entry.sets[0]) === null;
          assert.equal(
            fb !== null && !fb.prospective,
            expectedComplete,
            `${metric} weight=${JSON.stringify(weight)} reps=${JSON.stringify(reps)} done=${done}`,
          );
        }
      }
    }
  }

  for (const duration of countTokens) {
    for (const done of [false, true]) {
      const base = start(history).draft;
      const entry = {
        key: "e0",
        exercise_id: "copenhagen_plank",
        label: "Copenhagen plank",
        unit_label: "s per side",
        target: null,
        rest_sec: 90,
        metric_type: "duration" as const,
        timing: "per_side" as const,
        sets: [{ key: "s0", is_warmup: false, done, weight: "", reps: "", duration }],
      };
      const draft = { ...base, exercises: [entry] };
      const [[fb]] = liveFeedback(toDraftExercises(draft), new Map());
      const expectedComplete = done && doneRowProblem(entry, entry.sets[0]) === null;
      assert.equal(
        fb !== null && !fb.prospective,
        expectedComplete,
        `duration=${JSON.stringify(duration)} done=${done}`,
      );
    }
  }

  // Repeated instance: invalid over-limit row in instance 1 never blocks instance 2 from taking position 1.
  const legPressHistory = [workout("2026-02-23T17:00:00Z", [lift("leg_press", sets(100, 12))], "B")];
  let repeatState = run(
    start(legPressHistory),
    { type: "add_exercise", exercise: legPress, previous: null },
    { type: "add_exercise", exercise: legPress, previous: null },
  );
  const lpIndices = repeatState.draft.exercises
    .map((e, idx) => (e.exercise_id === "leg_press" ? idx : -1))
    .filter((idx) => idx >= 0);
  const [firstLp, secondLp] = lpIndices.map((idx) => repeatState.draft.exercises[idx]);
  repeatState = run(
    repeatState,
    { type: "set_value", exercise: firstLp.key, set: firstLp.sets[0].key, field: "weight", text: "100" },
    { type: "set_value", exercise: firstLp.key, set: firstLp.sets[0].key, field: "reps", text: "1001" },
    { type: "toggle_done", exercise: firstLp.key, set: firstLp.sets[0].key },
    { type: "set_value", exercise: secondLp.key, set: secondLp.sets[0].key, field: "weight", text: "100" },
    { type: "set_value", exercise: secondLp.key, set: secondLp.sets[0].key, field: "reps", text: "13" },
    { type: "toggle_done", exercise: secondLp.key, set: secondLp.sets[0].key },
  );
  const repeatedRows = rowComparisons(repeatState.draft, summarize(legPressHistory, loggableExerciseIds()));
  assert.equal(repeatedRows[lpIndices[0]][0]?.status, null);
  assert.deepEqual(
    [repeatedRows[lpIndices[1]][0]?.position, repeatedRows[lpIndices[1]][0]?.status],
    [1, "exercise_record"],
  );

  // Non-counted exercise (treadmill): valid done gets valid_done with no PR; over-limit blocks Finish.
  const treadmill = catalogueDefinition("treadmill")!;
  let cardioState = run(start(history), { type: "add_exercise", exercise: treadmill, previous: null });
  const tmIdx = cardioState.draft.exercises.length - 1;
  const tm = cardioState.draft.exercises[tmIdx];
  cardioState = run(
    cardioState,
    { type: "set_value", exercise: tm.key, set: tm.sets[0].key, field: "duration", text: "600" },
    { type: "toggle_done", exercise: tm.key, set: tm.sets[0].key },
  );
  assert.equal(setRowState(cardioState.draft.exercises[tmIdx], cardioState.draft.exercises[tmIdx].sets[0]).status, "valid_done");
  assert.equal(rowComparisons(cardioState.draft, summarize(history, loggableExerciseIds()))[tmIdx][0]?.status, null);

  cardioState = run(
    cardioState,
    { type: "set_value", exercise: tm.key, set: tm.sets[0].key, field: "duration", text: "86401" },
  );
  assert.equal(setRowState(cardioState.draft.exercises[tmIdx], cardioState.draft.exercises[tmIdx].sets[0]).status, "invalid_done");
  assert.equal(checkedRowProblems(cardioState.draft).length, 1);
  assert.equal(buildSubmission(cardioState.draft, T0 + 1000).ok, false);
});
