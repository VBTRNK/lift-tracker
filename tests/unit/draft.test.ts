// The logger's draft: T4 (plan vs. history, Workout A), T6 (phone recovery:
// decimal comma, edits, undo, reload, timer) and the draft half of T7
// (frozen finish). Invented data only.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyDraftAction,
  buildSubmission,
  createDraft,
  discardedText,
  finishHint,
  parseStoredDraft,
  presetTemplate,
  restRemaining,
  toDraftExercises,
  type ActionContext,
  type DraftAction,
  type DraftState,
  type LocalDraft,
} from "../../src/domain/draft.ts";
import { catalogueDefinition } from "../../src/domain/exercises.ts";
import { ROUTINES } from "../../src/domain/routines.ts";
import { summarize } from "../../src/domain/summaries.ts";
import type { Workout } from "../../src/domain/types.ts";
import { hold, lift, sets, timed, workout } from "./helpers.ts";

const legPress = catalogueDefinition("leg_press")!;

const T0 = Date.parse("2026-03-02T17:00:00Z");
let keys = 0;
const ctx = (now = T0): ActionContext => ({ now, newKey: () => `n${++keys}` });

function start(history: Workout[] = []): DraftState {
  const draft = createDraft(presetTemplate(ROUTINES.A, history), "11111111-1111-4111-8111-111111111111", new Date(T0).toISOString());
  return { draft, undo: null };
}

function run(state: DraftState, ...actions: (DraftAction | [DraftAction, number])[]): DraftState {
  return actions.reduce((current, item) => {
    const [action, now] = Array.isArray(item) ? item : [item, T0];
    return applyDraftAction(current, action, ctx(now));
  }, state);
}

function entry(state: DraftState, exerciseId: string) {
  const found = state.draft.exercises.find((e) => e.exercise_id === exerciseId);
  assert.ok(found, exerciseId);
  return found;
}

const legCurl = "seated_leg_curl";

test("T4 (A): the first Workout A has the routine's rows, blank loads, and Previous from imported history", () => {
  const imported = workout("2025-11-10T18:00:00Z", [lift(legCurl, sets(37.5, 12, 11, 10))], "import");
  const state = start([imported]);
  assert.equal(state.draft.prefill, false);
  const curl = entry(state, legCurl);
  assert.equal(curl.sets.length, 2, "two leg-curl rows, as the routine says");
  assert.ok(curl.sets.every((set) => set.weight === "" && set.reps === "" && !set.done));
  // The routine fixes every row count; nothing is copied from history.
  assert.deepEqual(
    state.draft.exercises.map((e) => e.sets.length),
    ROUTINES.A.slots.map((slot) => slot.sets),
  );
  const previous = summarize([imported], [legCurl])[legCurl].previous;
  assert.deepEqual(previous?.sets.map((set) => [set.weight_kg, set.reps]), [[37.5, 12], [37.5, 11], [37.5, 10]]);
});

test("T4 (A): a B session doesn't end the first-A rule; a finished A turns on prefill", () => {
  const b = workout("2026-01-05T18:00:00Z", [lift("leg_press", sets(90, 12))], "B");
  assert.equal(start([b]).draft.prefill, false);
  const a = workout("2026-01-07T18:00:00Z", [lift(legCurl, sets(40, 12, 11))], "A");
  assert.equal(start([b, a]).draft.prefill, true);
});

test("later Workout As prefill position by position from the last performance of any source", () => {
  const a = workout(
    "2026-01-07T18:00:00Z",
    [
      lift("incline_db_press", [...sets(22.5, 10), ...sets(20, 9, 8)]),
      lift("pull_up", sets(0, 8, 7), "bw_plus"),
      timed("copenhagen_plank", [hold(20)]),
    ],
    "A",
  );
  // A newer custom session supplies the leg curl's last performance.
  const custom = workout("2026-01-09T18:00:00Z", [lift(legCurl, sets(7.75, 15))], "custom");
  const state = start([a, custom]);
  const press = entry(state, "incline_db_press").sets.map((s) => [s.weight, s.reps]);
  assert.deepEqual(press, [["22,5", "10"], ["20", "9"], ["20", "8"]]);
  // A row past the last performance takes its last load and leaves reps blank.
  assert.deepEqual(entry(state, "pull_up").sets.map((s) => [s.weight, s.reps]), [["0", "8"], ["0", "7"], ["0", ""]]);
  assert.deepEqual(entry(state, legCurl).sets.map((s) => [s.weight, s.reps]), [["7,75", "15"], ["7,75", ""]]);
  assert.deepEqual(entry(state, "copenhagen_plank").sets.map((s) => s.duration), ["20"]);
  // Variants without history stay blank, and nothing starts checked.
  assert.ok(entry(state, "seated_calf_raise").sets.every((s) => s.weight === "" && s.reps === ""));
  assert.ok(state.draft.exercises.every((e) => e.sets.every((s) => !s.done && !s.is_warmup)));
});

test("T6: 7,75 kg, a check, an edit, a removal and its undo all survive a reload", () => {
  let state = start();
  const curl = entry(state, legCurl);
  const [first, second] = curl.sets;
  state = run(
    state,
    { type: "set_value", exercise: curl.key, set: first.key, field: "weight", text: "7,75" },
    { type: "set_value", exercise: curl.key, set: first.key, field: "reps", text: "12" },
    { type: "toggle_done", exercise: curl.key, set: first.key },
    { type: "set_value", exercise: curl.key, set: second.key, field: "weight", text: "7.5" },
    { type: "remove_set", exercise: curl.key, set: second.key },
  );
  assert.equal(entry(state, legCurl).sets.length, 1);
  assert.equal(state.undo?.kind, "set");
  state = run(state, { type: "undo" });
  assert.equal(state.undo, null);

  const reloaded = parseStoredDraft(JSON.stringify(state.draft));
  assert.deepEqual(reloaded, state.draft);
  const sets = entry({ draft: reloaded as LocalDraft, undo: null }, legCurl).sets;
  assert.deepEqual(sets.map((s) => [s.key, s.weight, s.reps, s.done]), [
    [first.key, "7,75", "12", true],
    [second.key, "7.5", "", false],
  ]);
  const numbers = toDraftExercises(reloaded as LocalDraft).find((e) => e.exercise_id === legCurl);
  assert.deepEqual(numbers?.sets.map((s) => s.weight_kg), [7.75, 7.5]);
});

test("T6: a 150 s rest locked for 45 s has 105 s left, recomputed from the stored deadline", () => {
  let state = start();
  const press = entry(state, "incline_db_press");
  const set = press.sets[0];
  state = run(
    state,
    { type: "set_value", exercise: press.key, set: set.key, field: "weight", text: "20" },
    { type: "set_value", exercise: press.key, set: set.key, field: "reps", text: "10" },
    { type: "toggle_done", exercise: press.key, set: set.key },
  );
  assert.deepEqual(state.draft.timer, { ends_at: T0 + 150_000, duration_sec: 150, exercise_label: "Incline DB press" });
  const reloaded = parseStoredDraft(JSON.stringify(state.draft)) as LocalDraft;
  assert.equal(restRemaining(reloaded.timer!, T0 + 45_000), 105);
  assert.equal(restRemaining(reloaded.timer!, T0 + 200_000), 0, "clamped to zero");
});

test("the timer: only checking a complete working set starts or replaces it", () => {
  let state = start();
  const press = entry(state, "incline_db_press");
  const curl = entry(state, legCurl);
  const [a, b] = press.sets;
  const fill = (key: string): DraftAction[] => [
    { type: "set_value", exercise: press.key, set: key, field: "weight", text: "20" },
    { type: "set_value", exercise: press.key, set: key, field: "reps", text: "10" },
  ];
  // A checked row with a blank value is not complete.
  state = run(state, { type: "toggle_done", exercise: curl.key, set: curl.sets[0].key });
  assert.equal(state.draft.timer, null);
  // A warm-up never starts one.
  state = run(state, ...fill(a.key), { type: "toggle_warmup", exercise: press.key, set: a.key }, { type: "toggle_done", exercise: press.key, set: a.key });
  assert.equal(state.draft.timer, null);
  state = run(state, { type: "toggle_done", exercise: press.key, set: a.key }, { type: "toggle_warmup", exercise: press.key, set: a.key });
  state = run(state, [{ type: "toggle_done", exercise: press.key, set: a.key }, T0]);
  assert.equal(state.draft.timer?.ends_at, T0 + 150_000);
  // Unchecking and undo leave the countdown alone.
  state = run(state, [{ type: "toggle_done", exercise: press.key, set: a.key }, T0 + 5_000]);
  assert.equal(state.draft.timer?.ends_at, T0 + 150_000);
  state = run(state, { type: "remove_set", exercise: press.key, set: a.key }, [{ type: "undo" }, T0 + 6_000]);
  assert.equal(state.draft.timer?.ends_at, T0 + 150_000);
  // The next checked set replaces it.
  state = run(state, ...fill(b.key), [{ type: "toggle_done", exercise: press.key, set: b.key }, T0 + 60_000]);
  assert.equal(state.draft.timer?.ends_at, T0 + 60_000 + 150_000);
  // ±15 s from the time left, never below zero; +15 after the end gives 15 s.
  state = run(state, [{ type: "timer_adjust", delta_sec: -15 }, T0 + 60_000]);
  assert.equal(state.draft.timer?.ends_at, T0 + 195_000);
  state = run(state, [{ type: "timer_adjust", delta_sec: 15 }, T0 + 400_000]);
  assert.equal(state.draft.timer?.ends_at, T0 + 415_000);
  state = run(state, { type: "timer_skip" });
  assert.equal(state.draft.timer, null);
});

test("removing and restoring an exercise puts it back in place", () => {
  let state = start();
  const before = state.draft.exercises.map((e) => e.key);
  const removed = state.draft.exercises[2];
  state = run(state, { type: "remove_exercise", exercise: removed.key });
  assert.equal(state.draft.exercises.length, before.length - 1);
  state = run(state, { type: "undo" });
  assert.deepEqual(state.draft.exercises.map((e) => e.key), before);
});

test("Add set copies the last row unchecked; an added exercise prefills only after the first A", () => {
  let state = start();
  const curl = entry(state, legCurl);
  state = run(
    state,
    { type: "set_value", exercise: curl.key, set: curl.sets[1].key, field: "weight", text: "40" },
    { type: "set_value", exercise: curl.key, set: curl.sets[1].key, field: "reps", text: "11" },
    { type: "toggle_done", exercise: curl.key, set: curl.sets[1].key },
    { type: "add_set", exercise: curl.key },
  );
  const added = entry(state, legCurl).sets[2];
  assert.deepEqual([added.weight, added.reps, added.done, added.is_warmup], ["40", "11", false, false]);

  const previous = { workout_id: "x", started_at: "2025-01-01T00:00:00Z", sets: sets(60, 10) };
  const blank = run(state, { type: "add_exercise", exercise: legPress, previous });
  assert.equal(entry(blank, "leg_press").sets[0].weight, "", "first A: nothing adopted");
  const later = start([workout("2026-01-07T18:00:00Z", [lift(legCurl, sets(40, 12))], "A")]);
  const prefilled = run(later, { type: "add_exercise", exercise: legPress, previous });
  assert.deepEqual([entry(prefilled, "leg_press").sets[0].weight, entry(prefilled, "leg_press").target], ["60", null]);
});

test("finish keeps checked sets only, rejects checked rows without values and empty workouts", () => {
  let state = start();
  assert.deepEqual(
    (buildSubmission(state.draft, T0 + 1) as { ok: false; problems: { message: string }[] }).problems.map((p) => p.message),
    ["Check at least one set to finish."],
  );
  const pull = entry(state, "pull_up");
  const plank = entry(state, "copenhagen_plank");
  state = run(
    state,
    { type: "toggle_done", exercise: pull.key, set: pull.sets[0].key },
  );
  const blocked = buildSubmission(state.draft, T0 + 1);
  assert.equal(blocked.ok, false);
  assert.deepEqual(!blocked.ok && blocked.problems.map((p) => [p.set_key, p.message]), [[pull.sets[0].key, "Enter the load, 0 for BW"]]);

  state = run(
    state,
    { type: "set_value", exercise: pull.key, set: pull.sets[0].key, field: "weight", text: "-12,5" },
    { type: "set_value", exercise: pull.key, set: pull.sets[0].key, field: "reps", text: "8" },
    { type: "set_value", exercise: pull.key, set: pull.sets[1].key, field: "weight", text: "0" },
    { type: "set_value", exercise: pull.key, set: pull.sets[1].key, field: "reps", text: "5" },
    { type: "toggle_warmup", exercise: pull.key, set: pull.sets[1].key },
    { type: "toggle_done", exercise: pull.key, set: pull.sets[1].key },
    { type: "set_value", exercise: plank.key, set: plank.sets[0].key, field: "duration", text: "20" },
    { type: "toggle_done", exercise: plank.key, set: plank.sets[0].key },
    { type: "set_note", text: "  felt good  " },
  );
  const built = buildSubmission(state.draft, T0 + 3_600_000);
  assert.ok(built.ok);
  assert.equal(built.workout.ended_at, "2026-03-02T18:00:00.000Z");
  assert.equal(built.workout.note, "felt good");
  assert.deepEqual(built.workout.exercises, [
    {
      exercise_id: "pull_up",
      label: "Pull-up",
      metric_type: "bw_plus",
      sets: [
        { weight_kg: -12.5, reps: 8, duration_sec: null, is_warmup: false },
        { weight_kg: 0, reps: 5, duration_sec: null, is_warmup: true },
      ],
    },
    {
      exercise_id: "copenhagen_plank",
      label: "Copenhagen plank",
      metric_type: "duration",
      timing: "per_side",
      sets: [{ weight_kg: null, reps: null, duration_sec: 20, is_warmup: false }],
    },
  ]);
});

test("T7 (draft): a frozen finish locks edits; unlock returns the draft unchanged", () => {
  let state = start();
  const pull = entry(state, "pull_up");
  state = run(
    state,
    { type: "set_value", exercise: pull.key, set: pull.sets[0].key, field: "weight", text: "0" },
    { type: "set_value", exercise: pull.key, set: pull.sets[0].key, field: "reps", text: "9" },
    { type: "toggle_done", exercise: pull.key, set: pull.sets[0].key },
  );
  const built = buildSubmission(state.draft, T0 + 1000);
  assert.ok(built.ok);
  const editable = state.draft;
  state = run(state, { type: "submit", workout: built.workout });
  assert.deepEqual(state.draft.submission, built.workout);
  assert.equal(state.draft.timer, null);
  const locked = state;
  state = run(state, { type: "set_value", exercise: pull.key, set: pull.sets[0].key, field: "reps", text: "10" }, { type: "add_set", exercise: pull.key });
  assert.equal(state, locked, "edits are ignored while a finish is frozen");
  // The frozen submission survives a reload as it was.
  assert.deepEqual(parseStoredDraft(JSON.stringify(state.draft))?.submission, built.workout);
  state = run(state, { type: "unlock" });
  assert.equal(state.draft.submission, null);
  assert.deepEqual(state.draft.exercises, editable.exercises);
});

test("stored text that isn't a draft of this version is not restored", () => {
  const { draft } = start();
  assert.equal(parseStoredDraft("not json"), null);
  assert.equal(parseStoredDraft(JSON.stringify({ ...draft, version: 2 })), null);
  assert.equal(parseStoredDraft(JSON.stringify({ ...draft, exercises: [{ key: "x" }] })), null);
  assert.equal(parseStoredDraft(JSON.stringify({ ...draft, source: "strong_import" })), null);
});

test("discard and finish copy agree with the count", () => {
  assert.equal(discardedText(0), "The workout, with no checked sets, is deleted from this device.");
  assert.equal(discardedText(1), "The workout and its 1 checked set are deleted from this device.");
  assert.equal(discardedText(4), "The workout and its 4 checked sets are deleted from this device.");
  assert.equal(finishHint(0), "Check the sets you did to save them.");
  assert.equal(finishHint(1), "Saves 1 checked set.");
  assert.equal(finishHint(3), "Saves 3 checked sets.");
});
