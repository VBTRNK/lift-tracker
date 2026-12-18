// What each logger row is compared with, and the per-exercise rest
// (ADR-013). Invented data only.

import assert from "node:assert/strict";
import { test } from "node:test";
import { rowComparisons, unshownPrevious } from "../../src/domain/comparisons.ts";
import {
  applyDraftAction,
  applyRestDefaults,
  clampRest,
  createDraft,
  presetTemplate,
  type DraftAction,
  type DraftState,
} from "../../src/domain/draft.ts";
import { catalogueDefinition } from "../../src/domain/exercises.ts";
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
