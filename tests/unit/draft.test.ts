// The logger's draft: T4 (plan vs. history, Workout A), T6 (phone recovery:
// decimal comma, edits, undo, reload, timer) and the draft half of T7
// (frozen finish). Invented data only.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyDraftAction,
  applyEditAction,
  applyRestDefaults,
  buildEdit,
  buildSubmission,
  checkedRowProblems,
  createDraft,
  customTemplate,
  discardedText,
  editDraft,
  editSetSummary,
  editStateSignature,
  finishHint,
  isExerciseComplete,
  isPartialLoad,
  parseStoredDraft,
  presetTemplate,
  reconcileCollapsed,
  repeatTemplate,
  restRemaining,
  setRowState,
  shouldDeferPartialLoad,
  timerExercise,
  toDraftExercises,
  toggleCollapsed,
  workoutElapsed,
  type ActionContext,
  type DraftAction,
  type LocalDraft,
} from "../../src/domain/draft.ts";
import { catalogueDefinition, type ExerciseDefinition } from "../../src/domain/exercises.ts";
import { formatClock, formatElapsed, formatTarget } from "../../src/domain/format.ts";
import { ROUTINES } from "../../src/domain/routines.ts";
import { summarize } from "../../src/domain/summaries.ts";
import type { Workout } from "../../src/domain/types.ts";
import { hold, lift, sets, timed, workout } from "./helpers.ts";

const legPress = catalogueDefinition("leg_press")!;

const T0 = Date.parse("2026-03-02T17:00:00Z");
let keys = 0;
const ctx = (now = T0): ActionContext => ({ now, newKey: () => `n${++keys}` });

function start(history: Workout[] = []): LocalDraft {
  return createDraft(presetTemplate(ROUTINES.A, history), "11111111-1111-4111-8111-111111111111", new Date(T0).toISOString());
}

function run(state: LocalDraft, ...actions: (DraftAction | [DraftAction, number])[]): LocalDraft {
  return actions.reduce((current, item) => {
    const [action, now] = Array.isArray(item) ? item : [item, T0];
    return applyDraftAction(current, action, ctx(now));
  }, state);
}

function entry(state: LocalDraft, exerciseId: string) {
  const found = state.exercises.find((e) => e.exercise_id === exerciseId);
  assert.ok(found, exerciseId);
  return found;
}

const legCurl = "seated_leg_curl";

test("T4 (A): the first Workout A has the routine's rows, blank loads, and Previous from imported history", () => {
  const imported = workout("2025-11-10T18:00:00Z", [lift(legCurl, sets(37.5, 12, 11, 10))], "import");
  const state = start([imported]);
  assert.equal(state.prefill, false);
  const curl = entry(state, legCurl);
  assert.equal(curl.sets.length, 2, "two leg-curl rows, as the routine says");
  assert.ok(curl.sets.every((set) => set.weight === "" && set.reps === "" && !set.done));
  // The routine fixes every row count; nothing is copied from history.
  assert.deepEqual(
    state.exercises.map((e) => e.sets.length),
    ROUTINES.A.slots.map((slot) => slot.sets),
  );
  const previous = summarize([imported], [legCurl])[legCurl].previous;
  assert.deepEqual(previous?.sets.map((set) => [set.weight_kg, set.reps]), [[37.5, 12], [37.5, 11], [37.5, 10]]);
});

test("T4 (A): a B session doesn't end the first-A rule; a finished A turns on prefill", () => {
  const b = workout("2026-01-05T18:00:00Z", [lift("leg_press", sets(90, 12))], "B");
  assert.equal(start([b]).prefill, false);
  const a = workout("2026-01-07T18:00:00Z", [lift(legCurl, sets(40, 12, 11))], "A");
  assert.equal(start([b, a]).prefill, true);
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
  assert.ok(entry(state, "leg_press_calf_raise").sets.every((s) => s.weight === "" && s.reps === ""));
  assert.ok(state.exercises.every((e) => e.sets.every((s) => !s.done && !s.is_warmup)));
});

test("#32: Workout A slot 6 shares B's leg_press_calf_raise history, uses its own rest, and keeps old seated_calf_raise drafts", () => {
  const priorA = workout("2026-01-05T18:00:00Z", [lift("seated_calf_raise", sets(45, 14, 13))], "A");
  const priorB = workout("2026-01-08T18:00:00Z", [lift("leg_press_calf_raise", sets(110, 15, 14))], "B");
  const template = applyRestDefaults(presetTemplate(ROUTINES.A, [priorA, priorB]), {
    seated_calf_raise: 60,
    leg_press_calf_raise: 120,
  });
  const calf = template.exercises[5];
  assert.equal(calf.exercise_id, "leg_press_calf_raise");
  assert.equal(calf.rest_sec, 120, "uses leg_press_calf_raise remembered rest, not seated_calf_raise");
  assert.deepEqual(calf.sets.map((s) => [s.weight, s.reps]), [["110", "15"], ["110", "14"]]);

  // An existing draft saved before #32 with seated_calf_raise still parses and stays intact.
  const oldDraft = createDraft(template, "33333333-3333-4333-8333-333333333333", new Date(T0).toISOString());
  oldDraft.exercises[5] = {
    ...oldDraft.exercises[5],
    exercise_id: "seated_calf_raise",
    label: "Seated calf raise",
  };
  const parsed = parseStoredDraft(JSON.stringify(oldDraft));
  assert.equal(parsed?.exercises[5].exercise_id, "seated_calf_raise");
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

  const reloaded = parseStoredDraft(JSON.stringify(state));
  assert.deepEqual(reloaded, state);
  const sets = entry(reloaded as LocalDraft, legCurl).sets;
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
  assert.deepEqual(state.timer, { ends_at: T0 + 150_000, duration_sec: 150, exercise_label: "Incline DB press", exercise_key: press.key, exercise_id: "incline_db_press" });
  const reloaded = parseStoredDraft(JSON.stringify(state)) as LocalDraft;
  assert.equal(restRemaining(reloaded.timer!, T0 + 45_000), 105);
  assert.equal(restRemaining(reloaded.timer!, T0 + 200_000), 0, "clamped to zero");
});

test("the timer: checking a complete working set starts or replaces it; warm-ups, unchecking and undo do not", () => {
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
  assert.equal(state.timer, null);
  // A warm-up never starts one.
  state = run(state, ...fill(a.key), { type: "toggle_warmup", exercise: press.key, set: a.key }, { type: "toggle_done", exercise: press.key, set: a.key });
  assert.equal(state.timer, null);
  state = run(state, { type: "toggle_done", exercise: press.key, set: a.key }, { type: "toggle_warmup", exercise: press.key, set: a.key });
  state = run(state, [{ type: "toggle_done", exercise: press.key, set: a.key }, T0]);
  assert.equal(state.timer?.ends_at, T0 + 150_000);
  // Unchecking and undo leave the countdown alone.
  state = run(state, [{ type: "toggle_done", exercise: press.key, set: a.key }, T0 + 5_000]);
  assert.equal(state.timer?.ends_at, T0 + 150_000);
  state = run(state, { type: "remove_set", exercise: press.key, set: a.key }, [{ type: "undo" }, T0 + 6_000]);
  assert.equal(state.timer?.ends_at, T0 + 150_000);
  // The next checked set replaces it.
  state = run(state, ...fill(b.key), [{ type: "toggle_done", exercise: press.key, set: b.key }, T0 + 60_000]);
  assert.equal(state.timer?.ends_at, T0 + 60_000 + 150_000);
  // ±15 s from the time left, never below zero; +15 after the end gives 15 s.
  state = run(state, [{ type: "timer_adjust", delta_sec: -15 }, T0 + 60_000]);
  assert.equal(state.timer?.ends_at, T0 + 195_000);
  state = run(state, [{ type: "timer_adjust", delta_sec: 15 }, T0 + 400_000]);
  assert.equal(state.timer?.ends_at, T0 + 415_000);
  state = run(state, { type: "timer_skip" });
  assert.equal(state.timer, null);
});

test("the timer (#23): completing a checked working set via edit or unmarking warm-up starts or replaces rest", () => {
  let state = start();
  const pull = entry(state, "pull_up");
  const [s1, s2] = pull.sets;

  // Check set 1 before filling in required fields (0 for BW and reps): no timer yet.
  state = run(state, [{ type: "toggle_done", exercise: pull.key, set: s1.key }, T0]);
  assert.equal(state.timer, null);
  state = run(state, [{ type: "set_value", exercise: pull.key, set: s1.key, field: "reps", text: "8" }, T0 + 1_000]);
  assert.equal(state.timer, null, "still missing load (0 for BW)");

  // Reloading mid-error keeps the row awaiting completion, and entering 0 starts the timer.
  const reloaded = parseStoredDraft(JSON.stringify(state)) as LocalDraft;
  assert.deepEqual(reloaded, state);
  state = reloaded;
  state = run(state, [{ type: "set_value", exercise: pull.key, set: s1.key, field: "weight", text: "0" }, T0 + 2_000]);
  assert.deepEqual(state.timer, {
    ends_at: T0 + 2_000 + pull.rest_sec * 1000,
    duration_sec: pull.rest_sec,
    exercise_label: "Pull-up",
    exercise_key: pull.key,
    exercise_id: "pull_up",
  });

  // Ordinary corrections on an already-complete checked set—including clearing to blank or typing a
  // trailing decimal comma—never restart the timer.
  state = run(
    state,
    [{ type: "set_value", exercise: pull.key, set: s1.key, field: "reps", text: "9" }, T0 + 10_000],
    [{ type: "set_value", exercise: pull.key, set: s1.key, field: "reps", text: "" }, T0 + 11_000],
    [{ type: "set_value", exercise: pull.key, set: s1.key, field: "reps", text: "10" }, T0 + 12_000],
    [{ type: "set_value", exercise: pull.key, set: s1.key, field: "weight", text: "2," }, T0 + 13_000],
    [{ type: "set_value", exercise: pull.key, set: s1.key, field: "weight", text: "2,5" }, T0 + 14_000],
  );
  assert.equal(state.timer?.ends_at, T0 + 2_000 + pull.rest_sec * 1000);

  // Even after a reload (including reloading mid-correction while blank), correcting an
  // already-complete set leaves the timer untouched.
  state = run(state, [{ type: "set_value", exercise: pull.key, set: s1.key, field: "reps", text: "" }, T0 + 20_000]);
  state = parseStoredDraft(JSON.stringify(state)) as LocalDraft;
  state = run(state, [{ type: "set_value", exercise: pull.key, set: s1.key, field: "reps", text: "11" }, T0 + 21_000]);
  assert.equal(state.timer?.ends_at, T0 + 2_000 + pull.rest_sec * 1000);

  // Completing set 2 by editing after the older timer has already expired ("Rest over") replaces it.
  const expiredAt = T0 + 2_000 + pull.rest_sec * 1000 + 30_000;
  assert.equal(restRemaining(state.timer!, expiredAt), 0);
  state = run(
    state,
    [{ type: "toggle_done", exercise: pull.key, set: s2.key }, expiredAt],
    [{ type: "set_value", exercise: pull.key, set: s2.key, field: "weight", text: "0" }, expiredAt + 1_000],
  );
  assert.equal(state.timer?.ends_at, T0 + 2_000 + pull.rest_sec * 1000, "expired timer stays until valid");
  state = run(
    state,
    [{ type: "set_value", exercise: pull.key, set: s2.key, field: "reps", text: "1" }, expiredAt + 2_000],
    [{ type: "set_value", exercise: pull.key, set: s2.key, field: "reps", text: "10" }, expiredAt + 3_000],
  );
  assert.equal(
    state.timer?.ends_at,
    expiredAt + 2_000 + pull.rest_sec * 1000,
    "starts on first valid keystroke and does not restart on the second digit",
  );

  // Checking an already-valid working set while an active or expired timer is showing also replaces it.
  const press = entry(state, "incline_db_press");
  const [p1, p2] = press.sets;
  state = run(
    state,
    { type: "set_value", exercise: press.key, set: p1.key, field: "weight", text: "20" },
    { type: "set_value", exercise: press.key, set: p1.key, field: "reps", text: "10" },
    [{ type: "toggle_done", exercise: press.key, set: p1.key }, expiredAt + 10_000],
  );
  assert.equal(state.timer?.ends_at, expiredAt + 10_000 + press.rest_sec * 1000);
  const afterPressExpired = expiredAt + 10_000 + press.rest_sec * 1000 + 20_000;
  assert.equal(restRemaining(state.timer!, afterPressExpired), 0);
  state = run(
    state,
    { type: "set_value", exercise: press.key, set: p2.key, field: "weight", text: "20" },
    { type: "set_value", exercise: press.key, set: p2.key, field: "reps", text: "10" },
    [{ type: "toggle_done", exercise: press.key, set: p2.key }, afterPressExpired],
  );
  assert.equal(state.timer?.ends_at, afterPressExpired + press.rest_sec * 1000);

  // Unmarking a checked warm-up starts/replaces rest (immediately if valid, or once completed if invalid).
  const curl = entry(state, legCurl);
  const [c1] = curl.sets;
  state = run(
    state,
    { type: "toggle_warmup", exercise: curl.key, set: c1.key },
    { type: "set_value", exercise: curl.key, set: c1.key, field: "weight", text: "40" },
    { type: "set_value", exercise: curl.key, set: c1.key, field: "reps", text: "12" },
    [{ type: "toggle_done", exercise: curl.key, set: c1.key }, afterPressExpired + 5_000],
  );
  assert.equal(state.timer?.ends_at, afterPressExpired + press.rest_sec * 1000, "checked warm-up leaves timer alone");
  state = run(state, [{ type: "toggle_warmup", exercise: curl.key, set: c1.key }, afterPressExpired + 10_000]);
  assert.deepEqual(state.timer, {
    ends_at: afterPressExpired + 10_000 + curl.rest_sec * 1000,
    duration_sec: curl.rest_sec,
    exercise_label: "Seated leg curl",
    exercise_key: entry(state, legCurl).key,
    exercise_id: legCurl,
  });

  // Unmarking a checked incomplete warm-up waits until its missing field is entered.
  state = run(
    state,
    { type: "toggle_warmup", exercise: curl.key, set: c1.key },
    { type: "set_value", exercise: curl.key, set: c1.key, field: "reps", text: "" },
    [{ type: "toggle_warmup", exercise: curl.key, set: c1.key }, afterPressExpired + 20_000],
  );
  assert.equal(state.timer?.ends_at, afterPressExpired + 10_000 + curl.rest_sec * 1000);
  state = run(state, [{ type: "set_value", exercise: curl.key, set: c1.key, field: "reps", text: "12" }, afterPressExpired + 25_000]);
  assert.equal(state.timer?.ends_at, afterPressExpired + 25_000 + curl.rest_sec * 1000);
});

test("the timer (#27): final working set skips rest and auto-dismisses any older timer", () => {
  let state = start();
  const curl = entry(state, legCurl);
  const [c1, c2] = curl.sets;
  const fillCurl = (key: string): DraftAction[] => [
    { type: "set_value", exercise: curl.key, set: key, field: "weight", text: "40" },
    { type: "set_value", exercise: curl.key, set: key, field: "reps", text: "12" },
  ];

  // Checking set 1 starts rest; checking the final working set (set 2) skips rest and dismisses it.
  state = run(state, ...fillCurl(c1.key), [{ type: "toggle_done", exercise: curl.key, set: c1.key }, T0]);
  assert.equal(state.timer?.ends_at, T0 + curl.rest_sec * 1000);
  state = run(state, ...fillCurl(c2.key), [{ type: "toggle_done", exercise: curl.key, set: c2.key }, T0 + 30_000]);
  assert.equal(state.timer, null, "final working set dismisses active timer");

  // Out-of-order completion on a 3-set exercise: checking sets 3 then 2 still starts rest; checking
  // the skipped set 1 last skips rest and auto-dismisses even an expired ("Rest over") timer.
  const press = entry(state, "incline_db_press");
  const [p1, p2, p3] = press.sets;
  const fillPress = (key: string): DraftAction[] => [
    { type: "set_value", exercise: press.key, set: key, field: "weight", text: "20" },
    { type: "set_value", exercise: press.key, set: key, field: "reps", text: "10" },
  ];
  state = run(state, ...fillPress(p3.key), [{ type: "toggle_done", exercise: press.key, set: p3.key }, T0 + 40_000]);
  assert.equal(state.timer?.ends_at, T0 + 40_000 + press.rest_sec * 1000);
  state = run(state, ...fillPress(p2.key), [{ type: "toggle_done", exercise: press.key, set: p2.key }, T0 + 80_000]);
  assert.equal(state.timer?.ends_at, T0 + 80_000 + press.rest_sec * 1000);
  const expiredAt = T0 + 80_000 + press.rest_sec * 1000 + 60_000;
  assert.equal(restRemaining(state.timer!, expiredAt), 0);
  state = run(state, ...fillPress(p1.key), [{ type: "toggle_done", exercise: press.key, set: p1.key }, expiredAt]);
  assert.equal(state.timer, null, "last remaining working set dismisses expired timer");

  // Adding a set before checking the current last set keeps rest running; checking the added last set skips it.
  const lateral = entry(state, "db_lateral_raise");
  const fillLateral = (key: string): DraftAction[] => [
    { type: "set_value", exercise: lateral.key, set: key, field: "weight", text: "10" },
    { type: "set_value", exercise: lateral.key, set: key, field: "reps", text: "14" },
  ];
  state = run(
    state,
    ...fillLateral(lateral.sets[0].key),
    [{ type: "toggle_done", exercise: lateral.key, set: lateral.sets[0].key }, expiredAt + 10_000],
    { type: "add_set", exercise: lateral.key },
  );
  const extraSet = entry(state, "db_lateral_raise").sets[2];
  state = run(
    state,
    ...fillLateral(lateral.sets[1].key),
    [{ type: "toggle_done", exercise: lateral.key, set: lateral.sets[1].key }, expiredAt + 20_000],
  );
  assert.equal(state.timer?.ends_at, expiredAt + 20_000 + lateral.rest_sec * 1000);
  state = run(
    state,
    ...fillLateral(extraSet.key),
    [{ type: "toggle_done", exercise: lateral.key, set: extraSet.key }, expiredAt + 30_000],
  );
  assert.equal(state.timer, null);

  // Unchecked warm-up sets do not count as remaining working sets.
  const pull = entry(state, "pull_up");
  const [u1, u2, u3] = pull.sets;
  state = run(
    state,
    { type: "toggle_warmup", exercise: pull.key, set: u3.key },
    { type: "set_value", exercise: pull.key, set: u1.key, field: "weight", text: "0" },
    { type: "set_value", exercise: pull.key, set: u1.key, field: "reps", text: "8" },
    [{ type: "toggle_done", exercise: pull.key, set: u1.key }, expiredAt + 40_000],
  );
  assert.equal(state.timer?.ends_at, expiredAt + 40_000 + pull.rest_sec * 1000);
  state = run(
    state,
    { type: "set_value", exercise: pull.key, set: u2.key, field: "weight", text: "0" },
    { type: "set_value", exercise: pull.key, set: u2.key, field: "reps", text: "8" },
    [{ type: "toggle_done", exercise: pull.key, set: u2.key }, expiredAt + 50_000],
  );
  assert.equal(state.timer, null, "unchecked warm-up does not keep rest timer going");

  // Single-set exercise skips rest and auto-dismisses an older timer from an earlier exercise.
  const tris = entry(state, "triceps_extension");
  state = run(
    state,
    { type: "set_value", exercise: tris.key, set: tris.sets[0].key, field: "weight", text: "25" },
    { type: "set_value", exercise: tris.key, set: tris.sets[0].key, field: "reps", text: "12" },
    [{ type: "toggle_done", exercise: tris.key, set: tris.sets[0].key }, expiredAt + 60_000],
  );
  assert.equal(state.timer?.exercise_label, "Triceps extension");
  const plank = entry(state, "copenhagen_plank");
  assert.equal(plank.sets.length, 1);
  state = run(
    state,
    { type: "set_value", exercise: plank.key, set: plank.sets[0].key, field: "duration", text: "20" },
    [{ type: "toggle_done", exercise: plank.key, set: plank.sets[0].key }, expiredAt + 70_000],
  );
  assert.equal(state.timer, null, "single-set finisher skips rest and dismisses older timer");

  // Checking an incomplete final working set keeps the timer until the missing values are filled in,
  // then auto-dismisses without starting a new countdown. Also confirm add_set doesn't copy rest_pending.
  state = run(
    state,
    { type: "toggle_done", exercise: tris.key, set: tris.sets[0].key },
    [{ type: "toggle_done", exercise: tris.key, set: tris.sets[0].key }, expiredAt + 80_000],
  );
  assert.equal(state.timer?.ends_at, expiredAt + 80_000 + tris.rest_sec * 1000);
  state = run(state, [{ type: "toggle_done", exercise: tris.key, set: tris.sets[1].key }, expiredAt + 85_000]);
  assert.equal(state.timer?.ends_at, expiredAt + 80_000 + tris.rest_sec * 1000);
  const withCopied = run(state, { type: "add_set", exercise: tris.key });
  assert.equal(entry(withCopied, "triceps_extension").sets[2].rest_pending, undefined);
  state = run(
    state,
    [{ type: "set_value", exercise: tris.key, set: tris.sets[1].key, field: "weight", text: "25" }, expiredAt + 86_000],
    [{ type: "set_value", exercise: tris.key, set: tris.sets[1].key, field: "reps", text: "12" }, expiredAt + 87_000],
  );
  assert.equal(state.timer, null, "completing final checked set via edit auto-dismisses older timer");

  // Unmarking a checked warm-up when it is the final working set also skips rest and auto-dismisses.
  state = run(
    state,
    { type: "toggle_done", exercise: tris.key, set: tris.sets[1].key },
    { type: "toggle_done", exercise: tris.key, set: tris.sets[0].key },
    [{ type: "toggle_done", exercise: tris.key, set: tris.sets[0].key }, expiredAt + 95_000],
  );
  assert.equal(state.timer?.ends_at, expiredAt + 95_000 + tris.rest_sec * 1000);
  // Editing an already-complete final working set of an earlier exercise does not dismiss another
  // exercise's active rest timer.
  state = run(
    state,
    [{ type: "set_value", exercise: curl.key, set: c2.key, field: "reps", text: "" }, expiredAt + 96_000],
    [{ type: "set_value", exercise: curl.key, set: c2.key, field: "reps", text: "13" }, expiredAt + 97_000],
  );
  assert.equal(state.timer?.ends_at, expiredAt + 95_000 + tris.rest_sec * 1000);
  state = run(
    state,
    { type: "toggle_warmup", exercise: tris.key, set: tris.sets[1].key },
    [{ type: "toggle_done", exercise: tris.key, set: tris.sets[1].key }, expiredAt + 98_000],
  );
  assert.equal(state.timer?.ends_at, expiredAt + 95_000 + tris.rest_sec * 1000);
  state = run(state, [{ type: "toggle_warmup", exercise: tris.key, set: tris.sets[1].key }, expiredAt + 99_000]);
  assert.equal(state.timer, null, "unmarking checked warm-up as final working set auto-dismisses timer");
});

test("the timer (#23/#27): legacy v1 drafts without rest_pending use the conservative fallback on checked invalid rows", () => {
  // Build a draft serialized in the base v1 format (no `rest_pending` property on any set).
  const base = start();
  const stripPending = (draft: LocalDraft): string =>
    JSON.stringify({
      ...draft,
      exercises: draft.exercises.map((ex) => ({
        ...ex,
        sets: ex.sets.map(({ key, is_warmup, done, weight, reps, duration }) => ({
          key,
          is_warmup,
          done,
          weight,
          reps,
          duration,
        })),
      })),
    });

  // Case 1: No timer + checked invalid first working set (other working sets unchecked).
  const press = base.exercises.find((e) => e.exercise_id === "incline_db_press")!;
  const legacyNoTimer: LocalDraft = {
    ...base,
    timer: null,
    exercises: base.exercises.map((ex) =>
      ex.key === press.key
        ? {
            ...ex,
            sets: ex.sets.map((s, i) => (i === 0 ? { ...s, weight: "20", reps: "", done: true } : s)),
          }
        : ex,
    ),
  };
  const resumedNoTimer = parseStoredDraft(stripPending(legacyNoTimer)) as LocalDraft;
  assert.equal(resumedNoTimer.exercises.find((e) => e.key === press.key)?.sets[0].rest_pending, undefined);
  let state: LocalDraft = resumedNoTimer;
  state = run(state, [{ type: "set_value", exercise: press.key, set: press.sets[0].key, field: "reps", text: "10" }, T0 + 5_000]);
  assert.equal(state.timer, null, "conservative fallback does not start rest for ambiguous legacy row");
  // Unchecking and re-checking arms/applies the normal rule.
  state = run(
    state,
    { type: "toggle_done", exercise: press.key, set: press.sets[0].key },
    [{ type: "toggle_done", exercise: press.key, set: press.sets[0].key }, T0 + 6_000],
  );
  assert.equal(state.timer?.ends_at, T0 + 6_000 + press.rest_sec * 1000);

  // Case 2: Active or expired timer + checked invalid working set with remaining unchecked sets.
  const olderTimer = { ends_at: T0 + 90_000, duration_sec: 90, exercise_label: "Seated leg curl" };
  const legacyWithTimer: LocalDraft = { ...legacyNoTimer, timer: olderTimer };
  const resumedWithTimer = parseStoredDraft(stripPending(legacyWithTimer)) as LocalDraft;
  state = run(
    resumedWithTimer,
    [{ type: "set_value", exercise: press.key, set: press.sets[0].key, field: "reps", text: "10" }, T0 + 20_000],
  );
  assert.deepEqual(state.timer, olderTimer, "active timer is left untouched on legacy row");
  state = run(
    resumedWithTimer,
    [{ type: "set_value", exercise: press.key, set: press.sets[0].key, field: "reps", text: "10" }, T0 + 120_000],
  );
  assert.deepEqual(state.timer, olderTimer, "expired timer is left untouched on legacy row");

  // Case 3: Absent, active, or expired timer + checked invalid final working set (all other working sets already done).
  const curl = base.exercises.find((e) => e.exercise_id === legCurl)!;
  const legacyFinalNoTimer: LocalDraft = {
    ...base,
    timer: null,
    exercises: base.exercises.map((ex) =>
      ex.key === curl.key
        ? {
            ...ex,
            sets: [
              { ...ex.sets[0], weight: "40", reps: "12", done: true },
              { ...ex.sets[1], weight: "40", reps: "", done: true },
            ],
          }
        : ex,
    ),
  };
  const resumedFinalNoTimer = parseStoredDraft(stripPending(legacyFinalNoTimer)) as LocalDraft;
  state = run(
    resumedFinalNoTimer,
    [{ type: "set_value", exercise: curl.key, set: curl.sets[1].key, field: "reps", text: "12" }, T0 + 25_000],
  );
  assert.equal(state.timer, null, "absent timer stays absent on legacy final row");

  const resumedFinalWithTimer = parseStoredDraft(stripPending({ ...legacyFinalNoTimer, timer: olderTimer })) as LocalDraft;
  state = run(
    resumedFinalWithTimer,
    [{ type: "set_value", exercise: curl.key, set: curl.sets[1].key, field: "reps", text: "12" }, T0 + 30_000],
  );
  assert.deepEqual(state.timer, olderTimer, "active timer is left untouched on legacy final row");
  const expiredFinalState = run(
    resumedFinalWithTimer,
    [{ type: "set_value", exercise: curl.key, set: curl.sets[1].key, field: "reps", text: "12" }, T0 + 120_000],
  );
  assert.deepEqual(expiredFinalState.timer, olderTimer, "expired timer is left untouched on legacy final row");
  // Unchecking and re-checking the final working set applies the normal auto-dismiss rule.
  state = run(
    state,
    { type: "toggle_done", exercise: curl.key, set: curl.sets[1].key },
    [{ type: "toggle_done", exercise: curl.key, set: curl.sets[1].key }, T0 + 31_000],
  );
  assert.equal(state.timer, null);
  const dismissedExpired = run(
    expiredFinalState,
    { type: "toggle_done", exercise: curl.key, set: curl.sets[1].key },
    [{ type: "toggle_done", exercise: curl.key, set: curl.sets[1].key }, T0 + 121_000],
  );
  assert.equal(dismissedExpired.timer, null);
});

test("removing and restoring an exercise puts it back in place", () => {
  let state = start();
  const before = state.exercises.map((e) => e.key);
  const removed = state.exercises[2];
  state = run(state, { type: "remove_exercise", exercise: removed.key });
  assert.equal(state.exercises.length, before.length - 1);
  state = run(state, { type: "undo" });
  assert.deepEqual(state.exercises.map((e) => e.key), before);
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
    (buildSubmission(state, T0 + 1) as { ok: false; problems: { message: string }[] }).problems.map((p) => p.message),
    ["Check at least one set to finish."],
  );
  const pull = entry(state, "pull_up");
  const plank = entry(state, "copenhagen_plank");
  state = run(
    state,
    { type: "toggle_done", exercise: pull.key, set: pull.sets[0].key },
  );
  const blocked = buildSubmission(state, T0 + 1);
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
  const built = buildSubmission(state, T0 + 3_600_000);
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
  const built = buildSubmission(state, T0 + 1000);
  assert.ok(built.ok);
  const editable = state;
  state = run(state, { type: "submit", workout: built.workout });
  assert.deepEqual(state.submission, built.workout);
  assert.equal(state.timer, null);
  const locked = state;
  state = run(state, { type: "set_value", exercise: pull.key, set: pull.sets[0].key, field: "reps", text: "10" }, { type: "add_set", exercise: pull.key });
  assert.equal(state, locked, "edits are ignored while a finish is frozen");
  // The frozen submission survives a reload as it was.
  assert.deepEqual(parseStoredDraft(JSON.stringify(state))?.submission, built.workout);
  state = run(state, { type: "unlock" });
  assert.equal(state.submission, null);
  assert.deepEqual(state.exercises, editable.exercises);
});

test("stored text that isn't a draft of this version is not restored", () => {
  const draft = start();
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

test("#55: checkedRowProblems tracks currently present checked-invalid rows across fix, uncheck, removal, and Undo", () => {
  let state = start();
  const pull = entry(state, "pull_up");
  const curl = entry(state, legCurl);
  const [p1, p2] = pull.sets;
  const [c1] = curl.sets;

  // Check two invalid sets across two exercises: blank load on pull-up, over-limit reps on leg curl.
  state = run(
    state,
    { type: "set_value", exercise: pull.key, set: p1.key, field: "reps", text: "8" },
    { type: "toggle_done", exercise: pull.key, set: p1.key },
    { type: "set_value", exercise: curl.key, set: c1.key, field: "weight", text: "40" },
    { type: "set_value", exercise: curl.key, set: c1.key, field: "reps", text: "1001" },
    { type: "toggle_done", exercise: curl.key, set: c1.key },
  );
  assert.deepEqual(
    checkedRowProblems(state).map((p) => [p.set_key, p.message]),
    [
      [p1.key, "Enter the load, 0 for BW"],
      [c1.key, "At most 1000"],
    ],
  );

  // Fixing set 1 immediately drops the count to 1.
  state = run(state, { type: "set_value", exercise: pull.key, set: p1.key, field: "weight", text: "0" });
  assert.deepEqual(checkedRowProblems(state).map((p) => p.set_key), [c1.key]);

  // Removing the remaining invalid set clears row problems; Undo restores it immediately.
  state = run(state, { type: "remove_set", exercise: curl.key, set: c1.key });
  assert.deepEqual(checkedRowProblems(state), []);
  state = run(state, { type: "undo" });
  assert.deepEqual(checkedRowProblems(state).map((p) => p.set_key), [c1.key]);

  // Removing the entire exercise containing an invalid checked set clears row problems; Undo restores it.
  state = run(state, { type: "remove_exercise", exercise: curl.key });
  assert.deepEqual(checkedRowProblems(state), []);
  state = run(state, { type: "undo" });
  assert.deepEqual(checkedRowProblems(state).map((p) => p.set_key), [c1.key]);

  // Unchecking clears row problems.
  state = run(state, { type: "toggle_done", exercise: curl.key, set: c1.key });
  assert.deepEqual(checkedRowProblems(state), []);

  // Checking another invalid set still reports it.
  state = run(state, { type: "toggle_done", exercise: pull.key, set: p2.key });
  assert.deepEqual(checkedRowProblems(state).map((p) => p.set_key), [p2.key]);
});

test("#55: isPartialLoad and setRowState handle the four row states and visual partial-load deferral", () => {
  // Partial load token rules: comma/point/sign prefixes on loads, never reps/seconds or over-limit prefixes.
  for (const token of ["7,", "7.", "+", "+7,", "+7.", "0,", "1000,"]) {
    assert.equal(isPartialLoad("weight_reps", token), true, `weight_reps ${token}`);
    assert.equal(isPartialLoad("bw_plus", token), true, `bw_plus ${token}`);
    assert.equal(isPartialLoad("duration", token), false, `duration ${token}`);
  }
  for (const token of ["-", "-7,", "-7.", "-0,", "-1000,"]) {
    assert.equal(isPartialLoad("bw_plus", token), true, `bw_plus ${token}`);
    assert.equal(isPartialLoad("weight_reps", token), false, `weight_reps ${token}`);
    assert.equal(isPartialLoad("duration", token), false, `duration ${token}`);
  }
  for (const nonPartial of ["", "7", "7,5", "7,555", ",5", "7,,", "--", "+-", "1001,", "-1001,", "abc"]) {
    assert.equal(isPartialLoad("bw_plus", nonPartial), false, `bw_plus non-partial ${nonPartial}`);
    assert.equal(isPartialLoad("weight_reps", nonPartial), false, `weight_reps non-partial ${nonPartial}`);
  }

  let state = start();
  const pull = entry(state, "pull_up");
  const [p1] = pull.sets;

  // 1. Unchecked blank bw_plus stays neutral with no errors.
  assert.deepEqual(setRowState(pull, p1), {
    status: "unchecked",
    loadInvalid: false,
    countInvalid: false,
    problem: null,
    loadDeferred: false,
  });

  // 2. Focused partial load on unchecked row suppresses only load error; blur reveals it.
  state = run(state, { type: "set_value", exercise: pull.key, set: p1.key, field: "weight", text: "-7," });
  const pullPartial = entry(state, "pull_up");
  assert.deepEqual(setRowState(pullPartial, pullPartial.sets[0], { deferPartialLoad: true }), {
    status: "unchecked",
    loadInvalid: false,
    countInvalid: false,
    problem: null,
    loadDeferred: true,
  });
  assert.deepEqual(setRowState(pullPartial, pullPartial.sets[0], { deferPartialLoad: false }), {
    status: "unchecked",
    loadInvalid: true,
    countInvalid: false,
    problem: "Use a number like 7,5",
    loadDeferred: false,
  });

  // 3. Focused partial load on checked row keeps true invalid_done status (amber !), suppresses load error,
  //    and keeps other offending field errors (missing reps) visible.
  state = run(state, { type: "toggle_done", exercise: pull.key, set: p1.key });
  const checkedMissingReps = entry(state, "pull_up");
  assert.deepEqual(setRowState(checkedMissingReps, checkedMissingReps.sets[0], { deferPartialLoad: true }), {
    status: "invalid_done",
    loadInvalid: false,
    countInvalid: true,
    problem: "Enter the reps",
    loadDeferred: true,
  });

  // Once reps are filled in, checked row with focused "-7," still stays invalid_done (never turns valid_done)
  // while suppressing the flashing load border and line until blur/Done/Finish.
  state = run(state, { type: "set_value", exercise: pull.key, set: p1.key, field: "reps", text: "8" });
  const checkedPartialOnly = entry(state, "pull_up");
  assert.deepEqual(setRowState(checkedPartialOnly, checkedPartialOnly.sets[0], { deferPartialLoad: true }), {
    status: "invalid_done",
    loadInvalid: false,
    countInvalid: false,
    problem: null,
    loadDeferred: true,
  });
  // On blur/Done/Finish, the load error shows immediately.
  assert.deepEqual(setRowState(checkedPartialOnly, checkedPartialOnly.sets[0], { deferPartialLoad: false }), {
    status: "invalid_done",
    loadInvalid: true,
    countInvalid: false,
    problem: "Use a number like 7,5",
    loadDeferred: false,
  });

  // Raw text and rest_pending were dispatched unchanged: typing "5" completes "-7,5", turns valid_done, and starts rest.
  assert.equal(checkedPartialOnly.sets[0].weight, "-7,");
  assert.equal(checkedPartialOnly.sets[0].rest_pending, true);
  state = run(state, [{ type: "set_value", exercise: pull.key, set: p1.key, field: "weight", text: "-7,5" }, T0 + 5_000]);
  const checkedValid = entry(state, "pull_up");
  assert.deepEqual(setRowState(checkedValid, checkedValid.sets[0], { deferPartialLoad: true }), {
    status: "valid_done",
    loadInvalid: false,
    countInvalid: false,
    problem: null,
    loadDeferred: false,
  });
  assert.equal(state.timer?.ends_at, T0 + 5_000 + pull.rest_sec * 1000);

  // 4. Checked row with over-limit reps highlights only reps (not load), and reps never defer partial decimals.
  state = run(state, { type: "set_value", exercise: pull.key, set: p1.key, field: "reps", text: "1001" });
  const overLimit = entry(state, "pull_up");
  assert.deepEqual(setRowState(overLimit, overLimit.sets[0], { deferPartialLoad: true }), {
    status: "invalid_done",
    loadInvalid: false,
    countInvalid: true,
    problem: "At most 1000",
    loadDeferred: false,
  });
  state = run(state, { type: "set_value", exercise: pull.key, set: p1.key, field: "reps", text: "7," });
  const partialReps = entry(state, "pull_up");
  assert.deepEqual(setRowState(partialReps, partialReps.sets[0], { deferPartialLoad: true }), {
    status: "invalid_done",
    loadInvalid: false,
    countInvalid: true,
    problem: "Whole number",
    loadDeferred: false,
  });

  // Zero reps on a checked row marks only reps invalid.
  state = run(state, { type: "set_value", exercise: pull.key, set: p1.key, field: "reps", text: "0" });
  const zeroReps = entry(state, "pull_up");
  assert.deepEqual(setRowState(zeroReps, zeroReps.sets[0]), {
    status: "invalid_done",
    loadInvalid: false,
    countInvalid: true,
    problem: "Enter the reps",
    loadDeferred: false,
  });
});

test("#55 (N2): shouldDeferPartialLoad ends on blur, Done, Finish, or lock and re-arms on the next load edit", () => {
  const base = { locked: false, focused: true, revealedByDone: false, revealedAtFinish: 0, finishAttempt: 0 };
  assert.equal(shouldDeferPartialLoad(base), true, "active while focused and unlocked");
  assert.equal(shouldDeferPartialLoad({ ...base, focused: false }), false, "ends on blur");
  assert.equal(shouldDeferPartialLoad({ ...base, revealedByDone: true }), false, "ends on Done");
  assert.equal(shouldDeferPartialLoad({ ...base, finishAttempt: 1 }), false, "ends on Finish attempt");
  assert.equal(shouldDeferPartialLoad({ ...base, locked: true }), false, "never defers when draft is locked");
  assert.equal(
    shouldDeferPartialLoad({ ...base, revealedByDone: false, revealedAtFinish: 1, finishAttempt: 1 }),
    true,
    "re-arms once a subsequent load edit syncs finishAttempt and clears revealedByDone",
  );
});

test("#56: durable single-slot Undo survives reload, replaces on second removal, dismisses with a new draft, and leaves timer alone", () => {
  let draft = start();
  const press = entry(draft, "incline_db_press");
  const curl = entry(draft, legCurl);
  const [p1, p2, p3] = press.sets;

  // Start a rest countdown on press set 1, check set 2, then remove checked set 2.
  draft = run(
    draft,
    { type: "set_value", exercise: press.key, set: p1.key, field: "weight", text: "20" },
    { type: "set_value", exercise: press.key, set: p1.key, field: "reps", text: "10" },
    [{ type: "toggle_done", exercise: press.key, set: p1.key }, T0],
    { type: "set_value", exercise: press.key, set: p2.key, field: "weight", text: "20" },
    { type: "set_value", exercise: press.key, set: p2.key, field: "reps", text: "9" },
    [{ type: "toggle_done", exercise: press.key, set: p2.key }, T0 + 10_000],
    { type: "remove_set", exercise: press.key, set: p2.key },
  );
  const timerEnds = T0 + 10_000 + press.rest_sec * 1000;
  assert.equal(draft.timer?.ends_at, timerEnds);
  assert.equal(draft.undo?.kind, "set");

  // Reloading preserves Undo and restoring puts the checked set back at index 1 without touching the timer.
  const reloadedSet = parseStoredDraft(JSON.stringify(draft)) as LocalDraft;
  assert.deepEqual(reloadedSet, draft);
  const restoredSet = run(reloadedSet, [{ type: "undo" }, T0 + 30_000]);
  assert.equal(restoredSet.undo, null);
  assert.equal(restoredSet.timer?.ends_at, timerEnds, "Undo leaves countdown alone");
  assert.deepEqual(
    entry(restoredSet, "incline_db_press").sets.map((s) => [s.key, s.reps, s.done]),
    [
      [p1.key, "10", true],
      [p2.key, "9", true],
      [p3.key, "", false],
    ],
  );

  // A second removal replaces the single Undo slot (set removal replaced by exercise removal).
  draft = run(draft, { type: "remove_exercise", exercise: curl.key });
  assert.equal(draft.undo?.kind, "exercise");
  assert.equal(draft.undo.kind === "exercise" && draft.undo.exercise.key, curl.key);
  const reloadedExercise = parseStoredDraft(JSON.stringify(draft)) as LocalDraft;
  assert.deepEqual(reloadedExercise, draft);
  const restoredExercise = run(reloadedExercise, [{ type: "undo" }, T0 + 35_000]);
  assert.equal(restoredExercise.undo, null);
  assert.equal(restoredExercise.exercises[2].key, curl.key, "restored at original exercise index");
  assert.equal(entry(restoredExercise, "incline_db_press").sets.length, 2, "earlier replaced set removal stays gone");
  assert.equal(restoredExercise.timer?.ends_at, timerEnds);

  // Dismissing Undo produces a new draft object (so Logger bumps rev & stores) and stays dismissed across reload.
  const dismissed = run(reloadedExercise, { type: "dismiss_undo" });
  assert.notEqual(dismissed, reloadedExercise, "dismissal changes draft identity so rev bumps");
  assert.equal(dismissed.undo, null);
  assert.equal(parseStoredDraft(JSON.stringify(dismissed))?.undo, null);
  assert.equal(run(dismissed, { type: "dismiss_undo" }), dismissed, "dismissing when empty is a no-op");

  // Freezing a finish clears any pending Undo, never includes Undo in Workout, and blocks undo/dismiss while locked.
  const withPendingUndo = run(restoredSet, { type: "remove_set", exercise: press.key, set: p3.key });
  assert.equal(withPendingUndo.undo?.kind, "set");
  const built = buildSubmission(withPendingUndo, T0 + 40_000);
  assert.ok(built.ok);
  assert.equal("undo" in built.workout, false);
  const frozen = run(withPendingUndo, { type: "submit", workout: built.workout });
  assert.equal(frozen.undo, null);
  assert.equal(run(frozen, { type: "undo" }), frozen);
  assert.equal(run(frozen, { type: "dismiss_undo" }), frozen);
});

test("#56: parseStoredDraft defaults legacy drafts without undo to null and rejects malformed undo or targets", () => {
  const draft = start();
  const press = entry(draft, "incline_db_press");
  const pull = entry(draft, "pull_up");
  const curl = entry(draft, legCurl);
  const plank = entry(draft, "copenhagen_plank");

  // Legacy v1 draft saved before #56 (no `undo` key) loads cleanly with undo: null.
  const legacyObj = JSON.parse(JSON.stringify(draft)) as Record<string, unknown>;
  delete legacyObj.undo;
  const parsedLegacy = parseStoredDraft(JSON.stringify(legacyObj));
  assert.ok(parsedLegacy);
  assert.equal(parsedLegacy.undo, null);

  // Legacy frozen v1 draft (real Workout submission, no `undo` key) stays readable with submission intact.
  const ready = run(
    draft,
    { type: "set_value", exercise: pull.key, set: pull.sets[0].key, field: "weight", text: "0" },
    { type: "set_value", exercise: pull.key, set: pull.sets[0].key, field: "reps", text: "8" },
    { type: "toggle_done", exercise: pull.key, set: pull.sets[0].key },
  );
  const built = buildSubmission(ready, T0 + 1000);
  assert.ok(built.ok);
  const legacyFrozenObj = JSON.parse(JSON.stringify(run(ready, { type: "submit", workout: built.workout }))) as Record<
    string,
    unknown
  >;
  delete legacyFrozenObj.undo;
  const parsedLegacyFrozen = parseStoredDraft(JSON.stringify(legacyFrozenObj));
  assert.ok(parsedLegacyFrozen);
  assert.equal(parsedLegacyFrozen.undo, null);
  assert.deepEqual(parsedLegacyFrozen.submission, built.workout);

  // Valid set removal, exercise removal, and boundary/historical targets round-trip cleanly.
  const withSetUndo = run(draft, { type: "remove_set", exercise: press.key, set: press.sets[1].key });
  assert.deepEqual(parseStoredDraft(JSON.stringify(withSetUndo)), withSetUndo);
  const withExUndo = run(draft, { type: "remove_exercise", exercise: curl.key });
  assert.deepEqual(parseStoredDraft(JSON.stringify(withExUndo)), withExUndo);
  const boundaryTargets = {
    ...draft,
    exercises: draft.exercises.map((e) => {
      if (e.key === press.key) return { ...e, target: { min: 1, max: 1000, unit: "reps" as const } };
      if (e.key === pull.key) return { ...e, target: { min: 1, max: 1000, unit: "reps" as const } };
      if (e.key === plank.key) return { ...e, target: { min: 1, max: 86400, unit: "seconds" as const } };
      return e;
    }),
  };
  assert.deepEqual(parseStoredDraft(JSON.stringify(boundaryTargets)), boundaryTargets);

  // Invalid undo structures, indices, keys, live duplicate keys (R1-2), target units/bounds (R1-3),
  // and frozen-submission combinations are rejected.
  const validRemovedSet = withSetUndo.undo!;
  const validRemovedEx = withExUndo.undo!;
  assert.equal(validRemovedSet.kind, "set");
  assert.equal(validRemovedEx.kind, "exercise");
  const withRemovedPress = run(draft, { type: "remove_exercise", exercise: press.key });
  assert.equal(withRemovedPress.undo?.kind, "exercise");
  const withRemovedPlank = run(draft, { type: "remove_exercise", exercise: plank.key });
  assert.equal(withRemovedPlank.undo?.kind, "exercise");

  const badDrafts: unknown[] = [
    { ...draft, undo: "set" },
    { ...draft, undo: { kind: "other", index: 0 } },
    { ...withSetUndo, undo: { ...validRemovedSet, exercise_key: "missing" } },
    { ...withSetUndo, undo: { ...validRemovedSet, exercise_key: "" } },
    { ...withSetUndo, undo: { ...validRemovedSet, index: -1 } },
    { ...withSetUndo, undo: { ...validRemovedSet, index: 1.5 } },
    { ...withSetUndo, undo: { ...validRemovedSet, index: 3 } }, // owner has 2 sets left -> max index is 2
    { ...withSetUndo, undo: { ...validRemovedSet, set: { ...validRemovedSet.set, key: "" } } },
    { ...withSetUndo, undo: { ...validRemovedSet, set: { ...validRemovedSet.set, key: press.sets[0].key } } }, // collides within owner
    { ...withSetUndo, undo: { ...validRemovedSet, set: { ...validRemovedSet.set, key: curl.sets[0].key } } }, // collides with another exercise
    { ...withSetUndo, undo: { ...validRemovedSet, set: { ...validRemovedSet.set, done: "yes" } } },
    // R1-2: duplicate live exercise keys (with or without pending set Undo) and duplicate live set keys.
    {
      ...withSetUndo,
      exercises: withSetUndo.exercises.map((e) => (e.key === pull.key ? { ...e, key: press.key } : e)),
    },
    {
      ...draft,
      exercises: draft.exercises.map((e) => (e.key === pull.key ? { ...e, key: press.key } : e)),
    },
    {
      ...draft,
      exercises: draft.exercises.map((e) =>
        e.key === press.key ? { ...e, sets: [e.sets[0], { ...e.sets[1], key: e.sets[0].key }, e.sets[2]] } : e,
      ),
    },
    {
      ...draft,
      exercises: draft.exercises.map((e) =>
        e.key === pull.key ? { ...e, sets: [{ ...e.sets[0], key: press.sets[0].key }, ...e.sets.slice(1)] } : e,
      ),
    },
    { ...withExUndo, undo: { ...validRemovedEx, index: -1 } },
    { ...withExUndo, undo: { ...validRemovedEx, index: withExUndo.exercises.length + 1 } },
    { ...withExUndo, undo: { ...validRemovedEx, exercise: { ...validRemovedEx.exercise, key: press.key } } }, // duplicate exercise key
    {
      ...withExUndo,
      undo: {
        ...validRemovedEx,
        exercise: {
          ...validRemovedEx.exercise,
          sets: [validRemovedEx.exercise.sets[0], { ...validRemovedEx.exercise.sets[1], key: validRemovedEx.exercise.sets[0].key }],
        },
      },
    }, // duplicate set keys inside removed exercise
    {
      ...withExUndo,
      undo: {
        ...validRemovedEx,
        exercise: {
          ...validRemovedEx.exercise,
          sets: [{ ...validRemovedEx.exercise.sets[0], key: press.sets[0].key }],
        },
      },
    }, // removed exercise's set key collides with live draft set
    { ...withSetUndo, submission: built.workout }, // non-null undo alongside frozen submission
    // R1-3: invalid target units (seconds on rep lifts, reps on duration) and out-of-range endpoints (live & Undo).
    {
      ...draft,
      exercises: draft.exercises.map((e) => (e.key === press.key ? { ...e, target: { min: 8, max: 10, unit: "seconds" } } : e)),
    },
    {
      ...draft,
      exercises: draft.exercises.map((e) => (e.key === pull.key ? { ...e, target: { min: 6, max: 12, unit: "seconds" } } : e)),
    },
    {
      ...draft,
      exercises: draft.exercises.map((e) => (e.key === plank.key ? { ...e, target: { min: 15, max: 20, unit: "reps" } } : e)),
    },
    {
      ...draft,
      exercises: draft.exercises.map((e) => (e.key === press.key ? { ...e, target: { min: 1, max: 1e30, unit: "reps" } } : e)),
    },
    {
      ...draft,
      exercises: draft.exercises.map((e) => (e.key === press.key ? { ...e, target: { min: 1, max: 1001, unit: "reps" } } : e)),
    },
    {
      ...draft,
      exercises: draft.exercises.map((e) => (e.key === plank.key ? { ...e, target: { min: 1, max: 86401, unit: "seconds" } } : e)),
    },
    {
      ...withRemovedPress,
      undo: {
        ...withRemovedPress.undo,
        exercise: { ...withRemovedPress.undo.exercise, target: { min: 8, max: 10, unit: "seconds" } },
      },
    },
    {
      ...withRemovedPress,
      undo: {
        ...withRemovedPress.undo,
        exercise: { ...withRemovedPress.undo.exercise, target: { min: 1, max: 1e30, unit: "reps" } },
      },
    },
    {
      ...withRemovedPlank,
      undo: {
        ...withRemovedPlank.undo,
        exercise: { ...withRemovedPlank.undo.exercise, target: { min: 15, max: 20, unit: "reps" } },
      },
    },
    {
      ...draft,
      exercises: draft.exercises.map((e, i) => (i === 0 ? { ...e, target: { min: 10, max: 8, unit: "reps" } } : e)),
    },
    {
      ...draft,
      exercises: draft.exercises.map((e, i) => (i === 0 ? { ...e, target: {} } : e)),
    },
    { ...draft, rev: -1 },
  ];
  for (const [i, bad] of badDrafts.entries()) {
    assert.equal(parseStoredDraft(JSON.stringify(bad)), null, `badDrafts[${i}] must be rejected`);
  }
});

test("#28 & #56: card completion, manual collapse, warm-up distinction, and Undo reopen", () => {
  let draft = start();
  const pull = entry(draft, "pull_up");
  const curl = entry(draft, legCurl);
  const [u1, u2, u3] = pull.sets;
  const [c1, c2] = curl.sets;

  // Incomplete card cannot collapse.
  assert.equal(isExerciseComplete(pull), false);
  let collapsed: ReadonlySet<string> = new Set();
  collapsed = toggleCollapsed(collapsed, pull);
  assert.equal(collapsed.size, 0);

  // Unchecked warm-up: checking final working set clears rest timer (#27), while card stays incomplete (#28)!
  draft = run(
    draft,
    { type: "toggle_warmup", exercise: pull.key, set: u3.key },
    { type: "set_value", exercise: pull.key, set: u1.key, field: "weight", text: "0" },
    { type: "set_value", exercise: pull.key, set: u1.key, field: "reps", text: "8" },
    [{ type: "toggle_done", exercise: pull.key, set: u1.key }, T0],
    { type: "set_value", exercise: pull.key, set: u2.key, field: "weight", text: "0" },
    { type: "set_value", exercise: pull.key, set: u2.key, field: "reps", text: "7" },
    [{ type: "toggle_done", exercise: pull.key, set: u2.key }, T0 + 10_000],
  );
  assert.equal(draft.timer, null, "#27: final working set clears timer despite unchecked warm-up");
  assert.equal(isExerciseComplete(entry(draft, "pull_up")), false, "#28: unchecked warm-up keeps card incomplete");

  // Checking the warm-up with missing load stays incomplete; filling valid load+reps completes the card.
  draft = run(draft, { type: "toggle_done", exercise: pull.key, set: u3.key });
  assert.equal(isExerciseComplete(entry(draft, "pull_up")), false, "invalid checked warm-up is not complete");
  draft = run(
    draft,
    { type: "set_value", exercise: pull.key, set: u3.key, field: "weight", text: "-10" },
    { type: "set_value", exercise: pull.key, set: u3.key, field: "reps", text: "5" },
  );
  assert.equal(isExerciseComplete(entry(draft, "pull_up")), true);

  // Manual collapse only: completing a card does not collapse it until toggled.
  assert.equal(collapsed.has(pull.key), false);
  collapsed = toggleCollapsed(collapsed, entry(draft, "pull_up"));
  assert.equal(collapsed.has(pull.key), true);

  // Unchecking or adding a set clears completion and drops the key so it won't auto-collapse on re-completion.
  draft = run(draft, { type: "add_set", exercise: pull.key });
  assert.equal(isExerciseComplete(entry(draft, "pull_up")), false);
  collapsed = reconcileCollapsed(collapsed, draft);
  assert.equal(collapsed.has(pull.key), false);

  // Removing the incomplete added set makes the card complete again with pending set Undo, still open until tapped.
  const addedKey = entry(draft, "pull_up").sets[3].key;
  draft = run(draft, { type: "remove_set", exercise: pull.key, set: addedKey });
  assert.equal(isExerciseComplete(entry(draft, "pull_up")), true);
  assert.equal(draft.undo?.kind, "set");
  assert.equal(collapsed.has(pull.key), false, "never auto-collapses when re-completed");

  // Deliberately collapsing while Undo is pending stays collapsed on dismiss, and reopens on Undo.
  collapsed = toggleCollapsed(collapsed, entry(draft, "pull_up"));
  assert.equal(collapsed.has(pull.key), true);
  const dismissedWhileCollapsed = run(draft, { type: "dismiss_undo" });
  assert.equal(reconcileCollapsed(collapsed, dismissedWhileCollapsed).has(pull.key), true);

  const undoneIncomplete = run(draft, { type: "undo" });
  const afterUndoIncomplete = reconcileCollapsed(collapsed, undoneIncomplete, pull.key);
  assert.equal(afterUndoIncomplete.has(pull.key), false, "Undo of incomplete set reopens card");

  // Even when the removed set was checked and valid, tapping Undo on a collapsed card STILL reopens it (#56).
  draft = run(
    draft,
    { type: "set_value", exercise: curl.key, set: c1.key, field: "weight", text: "40" },
    { type: "set_value", exercise: curl.key, set: c1.key, field: "reps", text: "12" },
    { type: "toggle_done", exercise: curl.key, set: c1.key },
    { type: "set_value", exercise: curl.key, set: c2.key, field: "weight", text: "40" },
    { type: "set_value", exercise: curl.key, set: c2.key, field: "reps", text: "12" },
    { type: "toggle_done", exercise: curl.key, set: c2.key },
    { type: "remove_set", exercise: curl.key, set: c2.key },
  );
  assert.equal(isExerciseComplete(entry(draft, legCurl)), true);
  let curlCollapsed: ReadonlySet<string> = toggleCollapsed(new Set(), entry(draft, legCurl));
  assert.equal(curlCollapsed.has(curl.key), true);
  const undoneValid = run(draft, { type: "undo" });
  assert.equal(isExerciseComplete(entry(undoneValid, legCurl)), true, "still complete after restoring checked valid set");
  curlCollapsed = reconcileCollapsed(curlCollapsed, undoneValid, curl.key);
  assert.equal(curlCollapsed.has(curl.key), false, "Undo reopens collapsed card even when restored set was valid and checked");

  // Empty card (0 sets) is never complete and cannot collapse.
  const emptyCurl = run(
    draft,
    { type: "remove_set", exercise: curl.key, set: c1.key },
  );
  assert.equal(entry(emptyCurl, legCurl).sets.length, 0);
  assert.equal(isExerciseComplete(entry(emptyCurl, legCurl)), false);
  assert.equal(toggleCollapsed(new Set(), entry(emptyCurl, legCurl)).size, 0);
});

test("#57: formatTarget renders preset rep/hold ranges cleanly and omits null on added and repeated custom entries", () => {
  assert.equal(formatTarget({ min: 8, max: 10, unit: "reps" }), "8–10");
  assert.equal(formatTarget({ min: 15, max: 20, unit: "seconds" }), "15–20s");
  assert.equal(formatTarget({ min: 10, max: 10, unit: "reps" }), "10");
  assert.equal(formatTarget({ min: 30, max: 30, unit: "seconds" }), "30s");
  assert.equal(formatTarget(null), null);

  // Every Workout A and B slot formats without labels or spaces before 's'.
  assert.deepEqual(
    ROUTINES.A.slots.map((slot) => formatTarget(slot.target)),
    ["8–10", "6–12", "10–15", "12–15", "10–15", "12–15", "15–20s"],
  );
  assert.deepEqual(
    ROUTINES.B.slots.map((slot) => formatTarget(slot.target)),
    ["6–10", "10–15", "10–15", "8–10", "10–15", "12–15", "12–15"],
  );

  // Preset draft carries targets and leaves blank bw_plus loads empty (no "0" placeholder).
  let draft = start();
  assert.equal(formatTarget(entry(draft, "incline_db_press").target), "8–10");
  assert.equal(formatTarget(entry(draft, "copenhagen_plank").target), "15–20s");
  assert.equal(entry(draft, "pull_up").sets[0].weight, "");

  // Added exercises and repeated custom workouts carry target: null.
  draft = run(draft, { type: "add_exercise", exercise: legPress, previous: null });
  assert.equal(entry(draft, "leg_press").target, null);
  assert.equal(formatTarget(entry(draft, "leg_press").target), null);

  const customWorkout = workout("2026-02-01T17:00:00Z", [lift("pull_up", sets(0, 8), "bw_plus")], "custom");
  const repeated = repeatTemplate(customWorkout);
  assert.equal(repeated.exercises[0].target, null);
  assert.equal(formatTarget(repeated.exercises[0].target), null);
});

test("#26 / F15: rest timer captures and persists display max on overshoot, post-expiry restart, decreases, and reload", () => {
  let draft = start();
  const press = entry(draft, "incline_db_press");
  const [p1, p2] = press.sets;

  // Start a 150 s rest on set 1.
  draft = run(
    draft,
    { type: "set_value", exercise: press.key, set: p1.key, field: "weight", text: "20" },
    { type: "set_value", exercise: press.key, set: p1.key, field: "reps", text: "10" },
    [{ type: "toggle_done", exercise: press.key, set: p1.key }, T0],
  );
  assert.deepEqual(draft.timer, { ends_at: T0 + 150_000, duration_sec: 150, exercise_label: "Incline DB press", exercise_key: press.key, exercise_id: "incline_db_press" });

  // 1. Active overshoot: +15 s 5 s into 150 s leaves 160 s -> display max rises to 160 so the next tick moves (159/160).
  const overshot = run(draft, [{ type: "timer_adjust", delta_sec: 15 }, T0 + 5_000]);
  assert.equal(overshot.timer?.ends_at, T0 + 165_000);
  assert.equal(overshot.timer?.duration_sec, 160);
  assert.equal(restRemaining(overshot.timer!, T0 + 5_000), 160);
  assert.equal(restRemaining(overshot.timer!, T0 + 6_000), 159);
  const reloadedOvershot = parseStoredDraft(JSON.stringify(overshot)) as LocalDraft;
  assert.deepEqual(reloadedOvershot.timer, overshot.timer);

  // Fractional-second overshoot also starts unpinned on the next tick.
  const fracOvershot = run(draft, [{ type: "timer_adjust", delta_sec: 15 }, T0 + 5_300]);
  assert.equal(fracOvershot.timer?.duration_sec, 159.7);
  assert.ok(restRemaining(fracOvershot.timer!, T0 + 5_800) < fracOvershot.timer!.duration_sec);

  // 2. Active +15 s without overshoot retains original display max (150).
  const noOvershoot = run(draft, [{ type: "timer_adjust", delta_sec: 15 }, T0 + 50_000]);
  assert.equal(noOvershoot.timer?.ends_at, T0 + 165_000);
  assert.equal(noOvershoot.timer?.duration_sec, 150);

  // 3. Decreases retain display max (both from initial 150 and from overshot 160, including hitting 0).
  const decreased = run(overshot, [{ type: "timer_adjust", delta_sec: -15 }, T0 + 6_000]);
  assert.equal(decreased.timer?.ends_at, T0 + 150_000);
  assert.equal(decreased.timer?.duration_sec, 160);
  const hitZero = run(draft, [{ type: "timer_adjust", delta_sec: -15 }, T0 + 140_000]);
  assert.equal(hitZero.timer?.ends_at, T0 + 140_000);
  assert.equal(restRemaining(hitZero.timer!, T0 + 140_000), 0);
  assert.equal(hitZero.timer?.duration_sec, 150);

  // 4. Post-expiry +15 s restart resets display max to 15 (15/15 -> 14/15) and persists across reload.
  const expiredAt = T0 + 200_000;
  assert.equal(restRemaining(overshot.timer!, expiredAt), 0);
  const restarted = run(overshot, [{ type: "timer_adjust", delta_sec: 15 }, expiredAt]);
  assert.equal(restarted.timer?.ends_at, expiredAt + 15_000);
  assert.equal(restarted.timer?.duration_sec, 15);
  assert.equal(restRemaining(restarted.timer!, expiredAt + 1_000), 14);
  const reloadedRestarted = parseStoredDraft(JSON.stringify(restarted)) as LocalDraft;
  assert.deepEqual(reloadedRestarted.timer, restarted.timer);

  // Another +15 s while the 15 s restart is running overshoots and raises display max to the new remaining (29).
  const extendedRestart = run(restarted, [{ type: "timer_adjust", delta_sec: 15 }, expiredAt + 1_000]);
  assert.equal(extendedRestart.timer?.ends_at, expiredAt + 30_000);
  assert.equal(extendedRestart.timer?.duration_sec, 29);

  // Post-expiry -15 s keeps timer expired and display max positive.
  const expiredMinus = run(overshot, [{ type: "timer_adjust", delta_sec: -15 }, expiredAt]);
  assert.equal(restRemaining(expiredMinus.timer!, expiredAt), 0);
  assert.equal(expiredMinus.timer?.duration_sec, 160);

  // 5. Bar adjustments also move the exercise's rest_sec (#76: two +15 s here), and the next rest starts from it.
  assert.equal(entry(restarted, "incline_db_press").rest_sec, 180);
  const nextRest = run(
    restarted,
    { type: "set_value", exercise: press.key, set: p2.key, field: "weight", text: "20" },
    { type: "set_value", exercise: press.key, set: p2.key, field: "reps", text: "9" },
    [{ type: "toggle_done", exercise: press.key, set: p2.key }, expiredAt + 5_000],
  );
  assert.deepEqual(nextRest.timer, {
    ends_at: expiredAt + 5_000 + 180_000,
    duration_sec: 180,
    exercise_label: "Incline DB press",
    exercise_key: press.key,
    exercise_id: "incline_db_press",
  });

  // 6. parseStoredDraft rejects malformed timer bounds (non-positive duration_sec or non-finite values).
  assert.equal(parseStoredDraft(JSON.stringify({ ...draft, timer: { ends_at: T0, duration_sec: 0 } })), null);
  assert.equal(parseStoredDraft(JSON.stringify({ ...draft, timer: { ends_at: T0, duration_sec: -15 } })), null);
  const draftJson = JSON.stringify(draft);
  const badEndsAt = draftJson.replace(`"ends_at":${T0 + 150_000}`, `"ends_at":1e309`);
  const badDuration = draftJson.replace(`"duration_sec":150`, `"duration_sec":1e309`);
  assert.notEqual(badEndsAt, draftJson);
  assert.notEqual(badDuration, draftJson);
  assert.equal(parseStoredDraft(badEndsAt), null, "non-finite ends_at is rejected");
  assert.equal(parseStoredDraft(badDuration), null, "non-finite duration_sec is rejected");
});

test("#76: the bar's ±15 s also change the rest of the exercise that started the countdown", () => {
  const id = "incline_db_press";
  const fresh = start();
  const press = entry(fresh, id);
  const resting = run(
    fresh,
    { type: "set_value", exercise: press.key, set: press.sets[0].key, field: "weight", text: "20" },
    { type: "set_value", exercise: press.key, set: press.sets[0].key, field: "reps", text: "10" },
    { type: "toggle_done", exercise: press.key, set: press.sets[0].key },
  );
  const plus: DraftAction = { type: "timer_adjust", delta_sec: 15 };
  const minus: DraftAction = { type: "timer_adjust", delta_sec: -15 };
  const rest = (state: LocalDraft) => entry(state, id).rest_sec;

  // The planned rest is remembered, not the time left: 2:30 with 0:20 to go becomes 2:45, showing 0:35.
  const late = run(resting, [plus, T0 + 130_000]);
  assert.equal(rest(late), 165);
  assert.equal(restRemaining(late.timer!, T0 + 130_000), 35);

  // Two taps make 3:00, only for this exercise, and survive a reload; Skip changes nothing.
  const three = parseStoredDraft(JSON.stringify(run(resting, plus, plus)))!;
  assert.equal(rest(three), 180);
  assert.deepEqual(
    three.exercises.filter((e) => e.key !== press.key),
    resting.exercises.filter((e) => e.key !== press.key),
  );
  assert.equal(rest(run(three, { type: "timer_skip" })), 180);
  assert.equal(rest(run(three, minus)), 165);

  // The next workout with this exercise starts at the remembered rest.
  const nextWeek = applyRestDefaults(presetTemplate(ROUTINES.A, []), { [id]: rest(three) });
  assert.equal(nextWeek.exercises.find((e) => e.exercise_id === id)?.rest_sec, 180);

  // The card's limits hold: 0:15 and 10:00.
  assert.equal(rest(run(resting, ...Array<DraftAction>(20).fill(minus))), 15);
  assert.equal(rest(run(resting, ...Array<DraftAction>(40).fill(plus))), 600);

  // The same exercise twice: only the card that started the rest changes.
  const twice = run({ ...resting, exercises: [...resting.exercises, { ...press, key: "second", sets: [] }] }, plus);
  assert.deepEqual(twice.exercises.filter((e) => e.exercise_id === id).map((e) => e.rest_sec), [165, 150]);

  // A removed card, or a draft from before the key, changes only the countdown.
  const removed = run(resting, { type: "remove_exercise", exercise: press.key });
  const old = structuredClone(resting);
  delete old.timer!.exercise_key;
  for (const state of [removed, parseStoredDraft(JSON.stringify(old))!]) {
    const adjusted = run(state, plus);
    assert.equal(adjusted.timer?.ends_at, T0 + 165_000);
    assert.deepEqual(adjusted.exercises, state.exercises);
  }
});

test("#76: a malformed or inconsistent timer key keeps the draft and countdown, and changes no rest", () => {
  const fresh = start();
  const press = entry(fresh, "incline_db_press");
  const curl = entry(fresh, legCurl);
  const resting = run(
    fresh,
    { type: "set_value", exercise: press.key, set: press.sets[0].key, field: "weight", text: "20" },
    { type: "set_value", exercise: press.key, set: press.sets[0].key, field: "reps", text: "10" },
    { type: "toggle_done", exercise: press.key, set: press.sets[0].key },
  );
  const plus: DraftAction = { type: "timer_adjust", delta_sec: 15 };
  const minus: DraftAction = { type: "timer_adjust", delta_sec: -15 };
  const stored = (timer: object) => parseStoredDraft(JSON.stringify({ ...resting, timer: { ...resting.timer, ...timer } }));

  const steps: [DraftAction, number][] = [[plus, 165_000], [minus, 135_000]];
  const cases: [string, object][] = [
    ...[123, 0, null, true, {}, [press.key]].map((key): [string, object] => [JSON.stringify(key), { exercise_key: key }]),
    ["an empty key", { exercise_key: "" }],
    ["an unknown key", { exercise_key: "nope" }],
    ["another card's key", { exercise_key: curl.key }],
    ["another card's label", { exercise_label: curl.label }],
    ["a key without a label", { exercise_label: undefined }],
    ...[123, null, {}].map((id): [string, object] => [`ID ${JSON.stringify(id)}`, { exercise_id: id }]),
    ["another card's ID", { exercise_id: legCurl }],
    ["a key without an ID", { exercise_id: undefined }],
    ["another card's key and label", { exercise_key: curl.key, exercise_label: curl.label }],
  ];
  for (const [name, timer] of cases) {
    const draft = stored(timer);
    assert.ok(draft, `${name}: the draft opens`);
    assert.deepEqual(draft.exercises, resting.exercises, name);
    assert.equal(draft.timer?.ends_at, T0 + 150_000, name);
    assert.equal(draft.timer?.duration_sec, 150, name);
    for (const [action, ends] of steps) {
      const adjusted = run(draft, action);
      assert.equal(adjusted.timer?.ends_at, T0 + ends, `${name}: the countdown moves`);
      assert.deepEqual(adjusted.exercises, resting.exercises, `${name}: no rest changes`);
      assert.equal(timerExercise(adjusted), null, `${name}: nothing to remember`);
    }
  }
  // A key that isn't text is dropped; the same draft with its own key still finds its card.
  assert.equal("exercise_key" in stored({ exercise_key: 123 })!.timer!, false);
  assert.equal(timerExercise(stored({})!)?.key, press.key);
});

test("#76: a shared label never lets a wrong key change another exercise's rest", () => {
  const pairs: [ExerciseDefinition, ExerciseDefinition][] = [
    [
      { id: "custom:reps:boxmarch", label: "Box march", unit_label: "kg", metric_type: "weight_reps" },
      { id: "custom:hold:boxmarch", label: "Box march", unit_label: "s", metric_type: "duration", timing: "single" },
    ],
    [
      catalogueDefinition("incline_db_press")!,
      { ...catalogueDefinition("incline_db_press")!, id: "strong:incline_db_press" },
    ],
  ];
  const plus: DraftAction = { type: "timer_adjust", delta_sec: 15 };
  for (const [first, other] of pairs) {
    assert.equal(first.label, other.label);
    let state = run(
      createDraft(customTemplate("Test"), "44444444-4444-4444-8444-444444444444", new Date(T0).toISOString()),
      { type: "add_exercise", exercise: first, previous: null },
      { type: "add_exercise", exercise: other, previous: null },
    );
    const own = entry(state, first.id);
    const wrong = entry(state, other.id);
    state = run(state, { type: "add_set", exercise: own.key });
    const [set] = entry(state, first.id).sets;
    state = run(
      state,
      { type: "set_value", exercise: own.key, set: set.key, field: "weight", text: "20" },
      { type: "set_value", exercise: own.key, set: set.key, field: "reps", text: "10" },
      { type: "toggle_done", exercise: own.key, set: set.key },
    );
    const reload = (timer: object) => parseStoredDraft(JSON.stringify({ ...state, timer: { ...state.timer, ...timer } }))!;

    const corrupted = reload({ exercise_key: wrong.key });
    const adjusted = run(corrupted, plus);
    assert.equal(adjusted.timer!.ends_at, state.timer!.ends_at + 15_000, `${other.id}: the countdown moves`);
    assert.deepEqual(adjusted.exercises, state.exercises, `${other.id}: no rest changes`);
    assert.equal(timerExercise(adjusted), null);

    // The valid key changes its own card only, also once Undo brings it back after a reload.
    const removed = run(reload({}), { type: "remove_exercise", exercise: own.key });
    const back = run(parseStoredDraft(JSON.stringify(removed))!, { type: "undo" });
    for (const valid of [reload({}), back]) {
      const next = run(valid, plus);
      assert.equal(timerExercise(next)?.exercise_id, first.id);
      assert.equal(entry(next, first.id).rest_sec, own.rest_sec + 15);
      assert.equal(entry(next, other.id).rest_sec, wrong.rest_sec);
    }
  }
});

test("#76: after Undo of Remove or Replace, also across a reload, the bar changes its own card again", () => {
  const fresh = start();
  const press = entry(fresh, "incline_db_press");
  const [first, second] = press.sets;
  const resting = run(
    fresh,
    { type: "set_value", exercise: press.key, set: first.key, field: "weight", text: "20" },
    { type: "set_value", exercise: press.key, set: first.key, field: "reps", text: "10" },
    { type: "toggle_done", exercise: press.key, set: first.key },
  );
  assert.ok(second);
  const plus: DraftAction = { type: "timer_adjust", delta_sec: 15 };
  const reload = (state: LocalDraft) => parseStoredDraft(JSON.stringify(state))!;
  // Replace needs a card without checked sets; the countdown stays when the set is unchecked.
  const unchecked = run(resting, { type: "toggle_done", exercise: press.key, set: first.key });
  const replaced = run(unchecked, { type: "replace_exercise", exercise: press.key, substitute: legPress, previous: null });
  assert.ok(replaced.exercises.some((e) => e.exercise_id === "leg_press"));
  for (const gone of [run(resting, { type: "remove_exercise", exercise: press.key }), replaced]) {
    assert.deepEqual(run(gone, plus).exercises, gone.exercises, "only the countdown");
    const back = run(reload(gone), { type: "undo" });
    assert.equal(entry(run(back, plus), "incline_db_press").rest_sec, 165);
    assert.equal(timerExercise(back)?.key, press.key);
  }
});

test("#25: formatElapsed floors with total minutes past an hour, clamps negative skew, and stays separate from formatClock", () => {
  // Under an hour (floored).
  assert.equal(formatElapsed(0), "0:00");
  assert.equal(formatElapsed(0.001), "0:00");
  assert.equal(formatElapsed(0.999), "0:00");
  assert.equal(formatElapsed(1), "0:01");
  assert.equal(formatElapsed(59.999), "0:59");
  assert.equal(formatElapsed(60), "1:00");
  assert.equal(formatElapsed(24 * 60 + 18.7), "24:18");
  assert.equal(formatElapsed(3599.999), "59:59");

  // At and over an hour: total minutes (settled owner choice).
  assert.equal(formatElapsed(3600), "60:00");
  assert.equal(formatElapsed(75 * 60 + 12.9), "75:12");
  assert.equal(formatElapsed(100 * 60), "100:00");

  // Negative clock skew and non-finite inputs clamp to 0:00.
  assert.equal(formatElapsed(-0.001), "0:00");
  assert.equal(formatElapsed(-120), "0:00");
  assert.equal(formatElapsed(Number.NaN), "0:00");
  assert.equal(formatElapsed(Number.NEGATIVE_INFINITY), "0:00");
  assert.equal(formatElapsed(Number.POSITIVE_INFINITY), "0:00");

  // Rest countdown formatter continues to round up.
  assert.equal(formatClock(0), "0:00");
  assert.equal(formatClock(0.001), "0:01");
  assert.equal(formatClock(59.01), "1:00");
  assert.equal(formatClock(149.1), "2:30");
  assert.equal(formatClock(150), "2:30");
  assert.equal(formatClock(-5), "0:00");
});

test("#25: workoutElapsed derives from started_at, freezes only on draft.submission, and stays safe when stale without submission", () => {
  let draft = start();
  const pull = entry(draft, "pull_up");
  assert.equal(draft.timer, null);
  assert.equal(draft.submission, null);

  // Active draft without a rest timer: clamps negative skew and advances accurately past an hour.
  assert.equal(workoutElapsed(draft, T0 - 30_000), 0);
  assert.equal(formatElapsed(workoutElapsed(draft, T0 - 30_000)), "0:00");
  assert.equal(formatElapsed(workoutElapsed(draft, T0 + 999)), "0:00");
  assert.equal(formatElapsed(workoutElapsed(draft, T0 + 1_000)), "0:01");
  assert.equal(formatElapsed(workoutElapsed(draft, T0 + (24 * 60 + 18) * 1000 + 850)), "24:18");
  assert.equal(formatElapsed(workoutElapsed(draft, T0 + (75 * 60 + 12) * 1000 + 900)), "75:12");

  // Recomputes cleanly after reload without drift.
  const reloaded = parseStoredDraft(JSON.stringify(draft)) as LocalDraft;
  assert.equal(formatElapsed(workoutElapsed(reloaded, T0 + 60 * 60 * 1000)), "60:00");

  // Stale tab without a frozen submission (`draft.submission === null`) never requires `submission.ended_at`.
  assert.equal(reloaded.submission, null);
  assert.equal(formatElapsed(workoutElapsed(reloaded, T0 + 42 * 60 * 1000)), "42:00");

  // Frozen submission freezes elapsed at submission.ended_at even as `now` advances and across reloads.
  draft = run(
    draft,
    { type: "set_value", exercise: pull.key, set: pull.sets[0].key, field: "weight", text: "0" },
    { type: "set_value", exercise: pull.key, set: pull.sets[0].key, field: "reps", text: "8" },
    { type: "toggle_done", exercise: pull.key, set: pull.sets[0].key },
  );
  const finishAt = T0 + (48 * 60 + 33) * 1000 + 700;
  const built = buildSubmission(draft, finishAt);
  assert.ok(built.ok);
  const frozen = run(draft, { type: "submit", workout: built.workout });
  assert.equal(formatElapsed(workoutElapsed(frozen, finishAt)), "48:33");
  assert.equal(formatElapsed(workoutElapsed(frozen, finishAt + 30 * 60 * 1000)), "48:33");

  const reloadedFrozen = parseStoredDraft(JSON.stringify(frozen)) as LocalDraft;
  assert.equal(formatElapsed(workoutElapsed(reloadedFrozen, finishAt + 90 * 60 * 1000)), "48:33");

  // Unlocking returns to live elapsed time from started_at.
  const unlocked = run(reloadedFrozen, { type: "unlock" });
  assert.equal(unlocked.submission, null);
  assert.equal(formatElapsed(workoutElapsed(unlocked, finishAt + 12 * 60 * 1000)), "60:33");
});

test("#29: set-1 load cascade updates blank working rows live on valid loads, holds on partial tokens, and never overwrites reps", () => {
  let draft = start();
  const press = entry(draft, "incline_db_press");
  const pull = entry(draft, "pull_up");
  const plank = entry(draft, "copenhagen_plank");
  const [p1, p2, p3] = press.sets;
  const [u1, u2, u3] = pull.sets;

  // Editing reps on a follower never detaches load linkage or gets overwritten by cascade.
  draft = run(draft, { type: "set_value", exercise: press.key, set: p2.key, field: "reps", text: "9" });

  // Multi-digit live entry on weight_reps updates twice ("2" -> "20").
  draft = run(draft, { type: "set_value", exercise: press.key, set: p1.key, field: "weight", text: "2" });
  assert.deepEqual(entry(draft, "incline_db_press").sets.map((s) => [s.weight, s.reps]), [
    ["2", ""],
    ["2", "9"],
    ["2", ""],
  ]);
  draft = run(draft, { type: "set_value", exercise: press.key, set: p1.key, field: "weight", text: "20" });
  assert.deepEqual(entry(draft, "incline_db_press").sets.map((s) => [s.weight, s.reps]), [
    ["20", ""],
    ["20", "9"],
    ["20", ""],
  ]);

  // Partial decimal ("7" -> "7," -> "7,5"): followers hold "7" during "7,", then update to "7,5".
  draft = run(
    draft,
    { type: "set_value", exercise: press.key, set: p1.key, field: "weight", text: "7" },
    { type: "set_value", exercise: press.key, set: p1.key, field: "weight", text: "7," },
  );
  assert.deepEqual(entry(draft, "incline_db_press").sets.map((s) => s.weight), ["7,", "7", "7"]);
  draft = run(draft, { type: "set_value", exercise: press.key, set: p1.key, field: "weight", text: "7,5" });
  assert.deepEqual(entry(draft, "incline_db_press").sets.map((s) => s.weight), ["7,5", "7,5", "7,5"]);

  // Dot decimals keep raw typed text on set 1 and format followers with a comma; real zero cascades.
  draft = run(draft, { type: "set_value", exercise: press.key, set: p1.key, field: "weight", text: "7.25" });
  assert.deepEqual(entry(draft, "incline_db_press").sets.map((s) => s.weight), ["7.25", "7,25", "7,25"]);
  draft = run(draft, { type: "set_value", exercise: press.key, set: p1.key, field: "weight", text: "0" });
  assert.deepEqual(entry(draft, "incline_db_press").sets.map((s) => s.weight), ["0", "0", "0"]);

  // Blank, negative on weight_reps, over-limit, and non-numeric text never mirror down the column.
  for (const invalid of ["", "-5", "1001", "7,555", "abc"]) {
    draft = run(draft, { type: "set_value", exercise: press.key, set: p1.key, field: "weight", text: invalid });
    assert.deepEqual(entry(draft, "incline_db_press").sets.map((s) => s.weight), [invalid, "0", "0"]);
  }
  draft = run(draft, { type: "set_value", exercise: press.key, set: p1.key, field: "weight", text: "22,5" });
  assert.deepEqual(entry(draft, "incline_db_press").sets.map((s) => [s.weight, s.reps]), [
    ["22,5", ""],
    ["22,5", "9"],
    ["22,5", ""],
  ]);

  // bw_plus: real 0, negative assisted loads, partial "-", partial "-10,", "+2,5", "-0", and over-limit guard.
  draft = run(draft, { type: "set_value", exercise: pull.key, set: u1.key, field: "weight", text: "0" });
  assert.deepEqual(entry(draft, "pull_up").sets.map((s) => s.weight), ["0", "0", "0"]);
  draft = run(draft, { type: "set_value", exercise: pull.key, set: u1.key, field: "weight", text: "-" });
  assert.deepEqual(entry(draft, "pull_up").sets.map((s) => s.weight), ["-", "0", "0"]);
  draft = run(
    draft,
    { type: "set_value", exercise: pull.key, set: u1.key, field: "weight", text: "-10" },
    { type: "set_value", exercise: pull.key, set: u1.key, field: "weight", text: "-10," },
  );
  assert.deepEqual(entry(draft, "pull_up").sets.map((s) => s.weight), ["-10,", "-10", "-10"]);
  draft = run(draft, { type: "set_value", exercise: pull.key, set: u1.key, field: "weight", text: "-10,5" });
  assert.deepEqual(entry(draft, "pull_up").sets.map((s) => s.weight), ["-10,5", "-10,5", "-10,5"]);
  draft = run(draft, { type: "set_value", exercise: pull.key, set: u1.key, field: "weight", text: "-1001" });
  assert.deepEqual(entry(draft, "pull_up").sets.map((s) => s.weight), ["-1001", "-10,5", "-10,5"]);
  draft = run(draft, { type: "set_value", exercise: pull.key, set: u1.key, field: "weight", text: "+2,5" });
  assert.deepEqual(entry(draft, "pull_up").sets.map((s) => s.weight), ["+2,5", "2,5", "2,5"]);
  draft = run(draft, { type: "set_value", exercise: pull.key, set: u1.key, field: "weight", text: "-0" });
  assert.deepEqual(entry(draft, "pull_up").sets.map((s) => s.weight), ["-0", "0", "0"]);

  // Timed holds never carry cascade linkage or mirror duration across added rows.
  draft = run(draft, { type: "add_set", exercise: plank.key });
  const plankEntry = entry(draft, "copenhagen_plank");
  assert.equal(plankEntry.load_source, undefined);
  assert.equal(plankEntry.load_followers, undefined);
  draft = run(draft, { type: "set_value", exercise: plank.key, set: plankEntry.sets[0].key, field: "duration", text: "25" });
  assert.deepEqual(entry(draft, "copenhagen_plank").sets.map((s) => s.duration), ["25", ""]);
  assert.equal(p3.key.length > 0 && u2.key.length > 0 && u3.key.length > 0, true);
});

test("#29: uniform prefills cascade, mixed sequences stay unlinked as a group without accidental equality, and repeats respect warm-ups", () => {
  const prior = workout(
    "2026-01-07T18:00:00Z",
    [
      // Mixed sequence 20 / 20 / 15: must stay unlinked as a group.
      lift("incline_db_press", [...sets(20, 10, 9), ...sets(15, 8)]),
      // Uniform prefill (padded from 2 sets to 3): 0 / 0 / 0 must link.
      lift("pull_up", sets(0, 8, 7), "bw_plus"),
      // Uniform prefill: 40 / 40 must link.
      lift(legCurl, sets(40, 12, 11)),
      // Mixed descending 22,5 / 20 / 20: must stay unlinked.
      lift("db_lateral_raise", [...sets(12.5, 14), ...sets(10, 13)]),
    ],
    "A",
  );
  let draft = start([prior]);

  // 1. Mixed 20 / 20 / 15 stays preserved as a group (set 2 does not cascade either).
  const press = entry(draft, "incline_db_press");
  assert.equal(press.load_followers, undefined);
  draft = run(draft, { type: "set_value", exercise: press.key, set: press.sets[0].key, field: "weight", text: "22,5" });
  assert.deepEqual(entry(draft, "incline_db_press").sets.map((s) => [s.weight, s.reps]), [
    ["22,5", "10"],
    ["20", "9"],
    ["15", "8"],
  ]);

  // Accidental equality after edits never infers linkage: changing set 1 & set 3 to "20" keeps the group unlinked.
  draft = run(
    draft,
    { type: "set_value", exercise: press.key, set: press.sets[0].key, field: "weight", text: "20" },
    { type: "set_value", exercise: press.key, set: press.sets[2].key, field: "weight", text: "20" },
    { type: "set_value", exercise: press.key, set: press.sets[0].key, field: "weight", text: "25" },
  );
  assert.deepEqual(entry(draft, "incline_db_press").sets.map((s) => s.weight), ["25", "20", "20"]);

  // 2. Uniform 0 / 0 / 0 (padded 3rd row) and 40 / 40 cascade while preserving prefilled reps.
  const pull = entry(draft, "pull_up");
  draft = run(draft, { type: "set_value", exercise: pull.key, set: pull.sets[0].key, field: "weight", text: "2,5" });
  assert.deepEqual(entry(draft, "pull_up").sets.map((s) => [s.weight, s.reps]), [
    ["2,5", "8"],
    ["2,5", "7"],
    ["2,5", ""],
  ]);
  const curl = entry(draft, legCurl);
  draft = run(draft, { type: "set_value", exercise: curl.key, set: curl.sets[0].key, field: "weight", text: "42,5" });
  assert.deepEqual(entry(draft, legCurl).sets.map((s) => [s.weight, s.reps]), [
    ["42,5", "12"],
    ["42,5", "11"],
  ]);

  // 3. Imported bw_plus trailing blank (0 / "" / "") links; leading blank ("" / 0 / 0) preserves prefilled rows.
  const importedTrailing = workout(
    "2026-01-08T18:00:00Z",
    [
      lift(
        "pull_up",
        [
          { weight_kg: 0, reps: 8, duration_sec: null, is_warmup: false },
          { weight_kg: null, reps: 7, duration_sec: null, is_warmup: false },
          { weight_kg: null, reps: 6, duration_sec: null, is_warmup: false },
        ],
        "bw_plus",
      ),
    ],
    "import",
  );
  let trailingDraft = start([prior, importedTrailing]);
  const trailingPull = entry(trailingDraft, "pull_up");
  assert.deepEqual(trailingPull.sets.map((s) => s.weight), ["0", "", ""]);
  trailingDraft = run(trailingDraft, {
    type: "set_value",
    exercise: trailingPull.key,
    set: trailingPull.sets[0].key,
    field: "weight",
    text: "5",
  });
  assert.deepEqual(entry(trailingDraft, "pull_up").sets.map((s) => s.weight), ["5", "5", "5"]);

  const importedLeadingBlank = workout(
    "2026-01-08T18:00:00Z",
    [
      lift(
        "pull_up",
        [
          { weight_kg: null, reps: 8, duration_sec: null, is_warmup: false },
          { weight_kg: 0, reps: 7, duration_sec: null, is_warmup: false },
          { weight_kg: 0, reps: 6, duration_sec: null, is_warmup: false },
        ],
        "bw_plus",
      ),
    ],
    "import",
  );
  let leadingDraft = start([prior, importedLeadingBlank]);
  const leadingPull = entry(leadingDraft, "pull_up");
  assert.deepEqual(leadingPull.sets.map((s) => s.weight), ["", "0", "0"]);
  leadingDraft = run(leadingDraft, {
    type: "set_value",
    exercise: leadingPull.key,
    set: leadingPull.sets[0].key,
    field: "weight",
    text: "5",
  });
  assert.deepEqual(entry(leadingDraft, "pull_up").sets.map((s) => s.weight), ["5", "0", "0"]);

  // 4. Repeated custom workouts: leading warm-up does not block uniform working sets, and unmarking it does not hijack them.
  const customUniform = workout(
    "2026-02-01T17:00:00Z",
    [
      lift("incline_db_press", [
        { weight_kg: 10, reps: 8, duration_sec: null, is_warmup: true },
        ...sets(20, 10, 9, 8),
      ]),
      lift("pull_up", [
        { weight_kg: -10, reps: 5, duration_sec: null, is_warmup: true },
        ...sets(0, 8, 7),
        ...sets(-5, 6),
      ], "bw_plus"),
    ],
    "custom",
  );
  let repeated = createDraft(
    repeatTemplate(customUniform),
    "44444444-4444-4444-8444-444444444444",
    new Date(T0).toISOString(),
  );
  const repPress = entry(repeated, "incline_db_press");
  const [rw, r1, r2, r3] = repPress.sets;
  // Editing the leading warm-up never cascades.
  repeated = run(repeated, { type: "set_value", exercise: repPress.key, set: rw.key, field: "weight", text: "12,5" });
  assert.deepEqual(entry(repeated, "incline_db_press").sets.map((s) => s.weight), ["12,5", "20", "20", "20"]);
  // Editing working set 1 cascades to working sets 2 and 3, keeping warm-up and reps intact.
  repeated = run(repeated, { type: "set_value", exercise: repPress.key, set: r1.key, field: "weight", text: "22,5" });
  assert.deepEqual(entry(repeated, "incline_db_press").sets.map((s) => [s.weight, s.reps]), [
    ["12,5", "8"],
    ["22,5", "10"],
    ["22,5", "9"],
    ["22,5", "8"],
  ]);
  // Unmarking the original leading warm-up does not let it hijack r2/r3 behind r1,
  // and the surviving source r1 continues driving r2/r3 across reload while preserving rw.
  repeated = run(
    repeated,
    { type: "toggle_warmup", exercise: repPress.key, set: rw.key },
    { type: "set_value", exercise: repPress.key, set: rw.key, field: "weight", text: "15" },
  );
  assert.deepEqual(entry(repeated, "incline_db_press").sets.map((s) => s.weight), ["15", "22,5", "22,5", "22,5"]);
  repeated = parseStoredDraft(JSON.stringify(repeated)) as LocalDraft;
  repeated = run(repeated, { type: "set_value", exercise: repPress.key, set: r1.key, field: "weight", text: "27" });
  assert.deepEqual(entry(repeated, "incline_db_press").sets.map((s) => s.weight), ["15", "27", "27", "27"]);
  // Mixed working sets in a repeated custom workout stay unlinked.
  const repPull = entry(repeated, "pull_up");
  assert.equal(repPull.load_followers, undefined);
  repeated = run(repeated, { type: "set_value", exercise: repPull.key, set: repPull.sets[1].key, field: "weight", text: "2,5" });
  assert.deepEqual(entry(repeated, "pull_up").sets.map((s) => s.weight), ["-10", "2,5", "0", "-5"]);
  assert.ok(r2.key && r3.key);

  // 5. One-tap prefill (#22) & rest timer (#23): correcting a checked set 1 cascades to unchecked followers without restarting rest.
  let oneTap = start([prior]);
  const oneTapCurl = entry(oneTap, legCurl);
  oneTap = run(oneTap, [{ type: "toggle_done", exercise: oneTapCurl.key, set: oneTapCurl.sets[0].key }, T0]);
  assert.equal(oneTap.timer?.ends_at, T0 + oneTapCurl.rest_sec * 1000);
  oneTap = run(oneTap, [{ type: "set_value", exercise: oneTapCurl.key, set: oneTapCurl.sets[0].key, field: "weight", text: "42,5" }, T0 + 10_000]);
  assert.equal(oneTap.timer?.ends_at, T0 + oneTapCurl.rest_sec * 1000, "correcting already-complete set 1 leaves timer alone");
  assert.deepEqual(entry(oneTap, legCurl).sets.map((s) => s.weight), ["42,5", "42,5"]);
});

test("#29: detachment, checked/warm-up exclusion, row-key reload/Undo, and frozen finish boundaries", () => {
  let draft = start();
  const press = entry(draft, "incline_db_press");
  const curl = entry(draft, legCurl);
  const [p1, p2, p3] = press.sets;

  // Fill set 1 -> all 3 rows become "20". Manually edit set 2 to "15" (and clearing a follower also detaches it).
  draft = run(
    draft,
    { type: "set_value", exercise: press.key, set: p1.key, field: "weight", text: "20" },
    { type: "set_value", exercise: press.key, set: p2.key, field: "weight", text: "15" },
    { type: "set_value", exercise: press.key, set: p1.key, field: "weight", text: "22,5" },
  );
  assert.deepEqual(entry(draft, "incline_db_press").sets.map((s) => s.weight), ["22,5", "15", "22,5"]);

  // Even if detached set 2 is later edited to match set 1, it stays detached.
  draft = run(
    draft,
    { type: "set_value", exercise: press.key, set: p2.key, field: "weight", text: "22,5" },
    { type: "set_value", exercise: press.key, set: p1.key, field: "weight", text: "25" },
  );
  assert.deepEqual(entry(draft, "incline_db_press").sets.map((s) => s.weight), ["25", "22,5", "25"]);

  // Clearing a follower to blank or typing a partial token in it detaches it permanently.
  draft = run(
    draft,
    { type: "set_value", exercise: curl.key, set: curl.sets[0].key, field: "weight", text: "40" },
    { type: "set_value", exercise: curl.key, set: curl.sets[1].key, field: "weight", text: "" },
    { type: "set_value", exercise: curl.key, set: curl.sets[0].key, field: "weight", text: "45" },
  );
  assert.deepEqual(entry(draft, legCurl).sets.map((s) => s.weight), ["45", ""]);
  const latDetach = entry(draft, "db_lateral_raise");
  draft = run(
    draft,
    { type: "set_value", exercise: latDetach.key, set: latDetach.sets[0].key, field: "weight", text: "10" },
    { type: "set_value", exercise: latDetach.key, set: latDetach.sets[1].key, field: "weight", text: "7," },
    { type: "set_value", exercise: latDetach.key, set: latDetach.sets[0].key, field: "weight", text: "12,5" },
  );
  assert.deepEqual(entry(draft, "db_lateral_raise").sets.map((s) => s.weight), ["12,5", "7,"]);

  // Row-key tracking across index shifts, reload, and Undo: remove detached p2 so p3 shifts to index 1.
  draft = run(
    draft,
    { type: "remove_set", exercise: press.key, set: p2.key },
    { type: "set_value", exercise: press.key, set: p1.key, field: "weight", text: "27,5" },
  );
  assert.deepEqual(entry(draft, "incline_db_press").sets.map((s) => [s.key, s.weight]), [
    [p1.key, "27,5"],
    [p3.key, "27,5"],
  ]);
  draft = parseStoredDraft(JSON.stringify(draft)) as LocalDraft;
  draft = run(draft, { type: "undo" });
  assert.deepEqual(entry(draft, "incline_db_press").sets.map((s) => [s.key, s.weight]), [
    [p1.key, "27,5"],
    [p2.key, "22,5"],
    [p3.key, "27,5"],
  ]);
  draft = parseStoredDraft(JSON.stringify(draft)) as LocalDraft;
  draft = run(draft, { type: "set_value", exercise: press.key, set: p1.key, field: "weight", text: "30" });
  assert.deepEqual(entry(draft, "incline_db_press").sets.map((s) => s.weight), ["30", "22,5", "30"]);

  // Removing a linked follower (including the last follower), reloading, and tapping Undo restores linkage identically.
  const beforeRemoveFollower = entry(draft, "incline_db_press");
  draft = run(draft, { type: "remove_set", exercise: press.key, set: p3.key });
  assert.equal(entry(draft, "incline_db_press").load_source, undefined);
  assert.equal(entry(draft, "incline_db_press").load_followers, undefined);
  draft = parseStoredDraft(JSON.stringify(draft)) as LocalDraft;
  draft = run(draft, { type: "undo" });
  assert.deepEqual(entry(draft, "incline_db_press"), beforeRemoveFollower);
  draft = run(draft, { type: "set_value", exercise: press.key, set: p1.key, field: "weight", text: "32,5" });
  assert.deepEqual(entry(draft, "incline_db_press").sets.map((s) => s.weight), ["32,5", "22,5", "32,5"]);

  // Removing an entire exercise, reloading, and tapping Undo restores exact linked/detached state.
  draft = run(draft, { type: "remove_exercise", exercise: press.key });
  draft = parseStoredDraft(JSON.stringify(draft)) as LocalDraft;
  draft = run(draft, { type: "undo" });
  draft = run(draft, { type: "set_value", exercise: press.key, set: p1.key, field: "weight", text: "35" });
  assert.deepEqual(entry(draft, "incline_db_press").sets.map((s) => s.weight), ["35", "22,5", "35"]);

  // Checked sets and warm-up sets are excluded from cascade; warm-ups never cascade.
  const pull = entry(draft, "pull_up");
  const [u1, u2, u3] = pull.sets;
  draft = run(
    draft,
    { type: "set_value", exercise: pull.key, set: u1.key, field: "weight", text: "0" },
    { type: "set_value", exercise: pull.key, set: u2.key, field: "reps", text: "8" },
    { type: "toggle_done", exercise: pull.key, set: u2.key },
    { type: "toggle_warmup", exercise: pull.key, set: u3.key },
    { type: "set_value", exercise: pull.key, set: u1.key, field: "weight", text: "5" },
  );
  assert.deepEqual(entry(draft, "pull_up").sets.map((s) => s.weight), ["5", "0", "0"]);
  // Editing a warm-up never cascades.
  draft = run(draft, { type: "set_value", exercise: pull.key, set: u3.key, field: "weight", text: "-15" });
  assert.deepEqual(entry(draft, "pull_up").sets.map((s) => s.weight), ["5", "0", "-15"]);

  // Frozen finish never leaks load_source or load_followers into Workout, and unlock preserves linkage.
  const built = buildSubmission(draft, T0 + 60_000);
  assert.ok(built.ok);
  assert.equal("load_source" in built.workout.exercises[0], false);
  assert.equal("load_followers" in built.workout.exercises[0], false);
  const frozen = parseStoredDraft(JSON.stringify(run(draft, { type: "submit", workout: built.workout }))) as LocalDraft;
  const unlocked = run(frozen, { type: "unlock" });
  const afterUnlock = run(unlocked, { type: "set_value", exercise: press.key, set: p1.key, field: "weight", text: "37,5" });
  assert.deepEqual(entry(afterUnlock, "incline_db_press").sets.map((s) => s.weight), ["37,5", "22,5", "37,5"]);
});

test("#29: removed or warm-up source row recovery and newly added row linkage", () => {
  // 1. Removed source row: next working set claims cascade on edit (including after partial token).
  let removedClaim = start();
  const pressA = entry(removedClaim, "incline_db_press");
  const [a1, a2, a3] = pressA.sets;
  removedClaim = run(
    removedClaim,
    { type: "remove_set", exercise: pressA.key, set: a1.key },
    { type: "set_value", exercise: pressA.key, set: a2.key, field: "weight", text: "7," },
  );
  assert.deepEqual(entry(removedClaim, "incline_db_press").sets.map((s) => s.weight), ["7,", ""]);
  removedClaim = run(removedClaim, { type: "set_value", exercise: pressA.key, set: a2.key, field: "weight", text: "7,5" });
  assert.deepEqual(entry(removedClaim, "incline_db_press").sets.map((s) => s.weight), ["7,5", "7,5"]);

  // If original source is restored via Undo after a2 already claimed cascade, a1 does not clobber a2 or hijack a3,
  // and surviving source a2 continues driving a3 across reloads (including partial tokens and Finish submission).
  const afterClaimReload = parseStoredDraft(JSON.stringify(removedClaim)) as LocalDraft;
  let undoneAfterClaim = run(
    afterClaimReload,
    { type: "undo" },
    { type: "set_value", exercise: pressA.key, set: a1.key, field: "weight", text: "25" },
  );
  assert.deepEqual(entry(undoneAfterClaim, "incline_db_press").sets.map((s) => s.weight), ["25", "7,5", "7,5"]);
  undoneAfterClaim = parseStoredDraft(JSON.stringify(undoneAfterClaim)) as LocalDraft;
  undoneAfterClaim = run(
    undoneAfterClaim,
    { type: "set_value", exercise: pressA.key, set: a2.key, field: "weight", text: "27," },
  );
  assert.deepEqual(entry(undoneAfterClaim, "incline_db_press").sets.map((s) => s.weight), ["25", "27,", "7,5"]);
  undoneAfterClaim = run(
    undoneAfterClaim,
    { type: "set_value", exercise: pressA.key, set: a2.key, field: "weight", text: "27" },
    { type: "set_value", exercise: pressA.key, set: a2.key, field: "reps", text: "10" },
    { type: "toggle_done", exercise: pressA.key, set: a2.key },
    { type: "set_value", exercise: pressA.key, set: a3.key, field: "reps", text: "9" },
    { type: "toggle_done", exercise: pressA.key, set: a3.key },
  );
  assert.deepEqual(entry(undoneAfterClaim, "incline_db_press").sets.map((s) => s.weight), ["25", "27", "27"]);
  const builtRecovered = buildSubmission(undoneAfterClaim, T0 + 30_000);
  assert.ok(builtRecovered.ok);
  assert.deepEqual(
    builtRecovered.workout.exercises[0].sets.map((s) => s.weight_kg),
    [27, 27],
  );

  // 2. Removed source row + immediate Undo (surviving reload): original source cascades to all untouched followers.
  let removedUndo = start();
  const pressB = entry(removedUndo, "incline_db_press");
  const [b1, b2, b3] = pressB.sets;
  const beforeRemoveSource = entry(removedUndo, "incline_db_press");
  removedUndo = run(removedUndo, { type: "remove_set", exercise: pressB.key, set: b1.key });
  removedUndo = parseStoredDraft(JSON.stringify(removedUndo)) as LocalDraft;
  removedUndo = run(removedUndo, { type: "undo" });
  assert.deepEqual(entry(removedUndo, "incline_db_press"), beforeRemoveSource);
  removedUndo = run(removedUndo, { type: "set_value", exercise: pressB.key, set: b1.key, field: "weight", text: "20" });
  assert.deepEqual(entry(removedUndo, "incline_db_press").sets.map((s) => s.weight), ["20", "20", "20"]);

  // Removing source, detaching set 3, then Undo of source keeps set 2 linked and set 3 detached.
  let removedDetach = start();
  const pressC = entry(removedDetach, "incline_db_press");
  removedDetach = run(
    removedDetach,
    { type: "remove_set", exercise: pressC.key, set: pressC.sets[0].key },
    { type: "set_value", exercise: pressC.key, set: pressC.sets[2].key, field: "weight", text: "15" },
    { type: "undo" },
    { type: "set_value", exercise: pressC.key, set: pressC.sets[0].key, field: "weight", text: "20" },
  );
  assert.deepEqual(entry(removedDetach, "incline_db_press").sets.map((s) => s.weight), ["20", "20", "15"]);

  // 3. Warm-up source row: warm-up never cascades, new working set 1 claims cascade, unmarking warm-up won't hijack,
  // and surviving source d2 continues driving its follower across reload while preserving d1.
  let warmupSource = start();
  const pressD = entry(warmupSource, "incline_db_press");
  const [d1, d2] = pressD.sets;
  warmupSource = run(
    warmupSource,
    { type: "toggle_warmup", exercise: pressD.key, set: d1.key },
    { type: "set_value", exercise: pressD.key, set: d1.key, field: "weight", text: "10" },
  );
  assert.deepEqual(entry(warmupSource, "incline_db_press").sets.map((s) => s.weight), ["10", "", ""]);
  warmupSource = run(warmupSource, { type: "set_value", exercise: pressD.key, set: d2.key, field: "weight", text: "22,5" });
  assert.deepEqual(entry(warmupSource, "incline_db_press").sets.map((s) => s.weight), ["10", "22,5", "22,5"]);
  warmupSource = run(
    warmupSource,
    { type: "toggle_warmup", exercise: pressD.key, set: d1.key },
    { type: "set_value", exercise: pressD.key, set: d1.key, field: "weight", text: "12,5" },
  );
  assert.deepEqual(entry(warmupSource, "incline_db_press").sets.map((s) => s.weight), ["12,5", "22,5", "22,5"]);
  warmupSource = parseStoredDraft(JSON.stringify(warmupSource)) as LocalDraft;
  warmupSource = run(warmupSource, { type: "set_value", exercise: pressD.key, set: d2.key, field: "weight", text: "27" });
  assert.deepEqual(entry(warmupSource, "incline_db_press").sets.map((s) => s.weight), ["12,5", "27", "27"]);

  // Accidental warm-up toggle on source (no edit to set 2) + reload + unmark restores cascade to all rows.
  let reversibleWarmup = start();
  const pressE = entry(reversibleWarmup, "incline_db_press");
  reversibleWarmup = run(reversibleWarmup, { type: "toggle_warmup", exercise: pressE.key, set: pressE.sets[0].key });
  reversibleWarmup = parseStoredDraft(JSON.stringify(reversibleWarmup)) as LocalDraft;
  reversibleWarmup = run(
    reversibleWarmup,
    { type: "toggle_warmup", exercise: pressE.key, set: pressE.sets[0].key },
    { type: "set_value", exercise: pressE.key, set: pressE.sets[0].key, field: "weight", text: "24" },
  );
  assert.deepEqual(entry(reversibleWarmup, "incline_db_press").sets.map((s) => s.weight), ["24", "24", "24"]);

  // 4. Newly added rows: added exercise (blank & prefilled), 4th set on linked card, mixed/detached/trailing-warmup isolation.
  let added = start();
  added = run(added, { type: "add_exercise", exercise: legPress, previous: null });
  const lpBlank = entry(added, "leg_press");
  added = run(added, { type: "add_set", exercise: lpBlank.key }, { type: "add_set", exercise: lpBlank.key });
  added = parseStoredDraft(JSON.stringify(added)) as LocalDraft;
  added = run(added, { type: "set_value", exercise: lpBlank.key, set: lpBlank.sets[0].key, field: "weight", text: "90" });
  assert.deepEqual(entry(added, "leg_press").sets.map((s) => s.weight), ["90", "90", "90"]);

  // Prefilled added exercise: add_set copies set 1's load and links the new rows.
  const priorA = workout("2026-01-07T18:00:00Z", [lift(legCurl, sets(40, 12)), lift("incline_db_press", [...sets(20, 10, 9), ...sets(15, 8)])], "A");
  let prefilledAdded = start([priorA]);
  const lpPrev = { workout_id: "p1", started_at: "2026-01-05T18:00:00Z", sets: sets(80, 10) };
  prefilledAdded = run(
    prefilledAdded,
    { type: "add_exercise", exercise: legPress, previous: lpPrev },
  );
  const lpPref = entry(prefilledAdded, "leg_press");
  prefilledAdded = run(
    prefilledAdded,
    { type: "add_set", exercise: lpPref.key },
    { type: "set_value", exercise: lpPref.key, set: lpPref.sets[0].key, field: "weight", text: "85" },
  );
  assert.deepEqual(entry(prefilledAdded, "leg_press").sets.map((s) => [s.weight, s.reps]), [
    ["85", "10"],
    ["85", "10"],
  ]);

  // Adding a row to a mixed exercise (20 / 20 / 15) or after a customized last row does not link it.
  const mixedPress = entry(prefilledAdded, "incline_db_press");
  prefilledAdded = run(
    prefilledAdded,
    { type: "add_set", exercise: mixedPress.key },
    { type: "set_value", exercise: mixedPress.key, set: mixedPress.sets[0].key, field: "weight", text: "22,5" },
  );
  assert.deepEqual(entry(prefilledAdded, "incline_db_press").sets.map((s) => s.weight), ["22,5", "20", "15", "15"]);

  const curlCard = entry(prefilledAdded, legCurl);
  prefilledAdded = run(
    prefilledAdded,
    { type: "set_value", exercise: curlCard.key, set: curlCard.sets[1].key, field: "weight", text: "35" },
    { type: "add_set", exercise: curlCard.key },
    { type: "set_value", exercise: curlCard.key, set: curlCard.sets[0].key, field: "weight", text: "45" },
  );
  assert.deepEqual(entry(prefilledAdded, legCurl).sets.map((s) => s.weight), ["45", "35", "35"]);

  // Adding a row after a trailing warm-up set does not link it.
  let trailingWarmup = start();
  const lat = entry(trailingWarmup, "db_lateral_raise");
  trailingWarmup = run(
    trailingWarmup,
    { type: "set_value", exercise: lat.key, set: lat.sets[0].key, field: "weight", text: "10" },
    { type: "toggle_warmup", exercise: lat.key, set: lat.sets[1].key },
    { type: "set_value", exercise: lat.key, set: lat.sets[1].key, field: "weight", text: "5" },
    { type: "add_set", exercise: lat.key },
    { type: "set_value", exercise: lat.key, set: lat.sets[0].key, field: "weight", text: "12,5" },
  );
  assert.deepEqual(entry(trailingWarmup, "db_lateral_raise").sets.map((s) => s.weight), ["12,5", "5", "5"]);

  // Removing source, adding a row, then either claiming on set 2 or Undo of source keeps the new row linked.
  let removedAdd = start();
  const pressF = entry(removedAdd, "incline_db_press");
  removedAdd = run(
    removedAdd,
    { type: "remove_set", exercise: pressF.key, set: pressF.sets[0].key },
    { type: "add_set", exercise: pressF.key },
  );
  const removedAddClaimed = run(removedAdd, {
    type: "set_value",
    exercise: pressF.key,
    set: pressF.sets[1].key,
    field: "weight",
    text: "22,5",
  });
  assert.deepEqual(entry(removedAddClaimed, "incline_db_press").sets.map((s) => s.weight), ["22,5", "22,5", "22,5"]);
  const removedAddUndone = run(
    removedAdd,
    { type: "undo" },
    { type: "set_value", exercise: pressF.key, set: pressF.sets[0].key, field: "weight", text: "25" },
  );
  assert.deepEqual(entry(removedAddUndone, "incline_db_press").sets.map((s) => s.weight), ["25", "25", "25", "25"]);

  // Removing source then removing next follower leaves load_source_key undefined; reload + Undo still lets it claim cascade.
  let doubleRemove = start();
  const pressG = entry(doubleRemove, "incline_db_press");
  doubleRemove = run(
    doubleRemove,
    { type: "remove_set", exercise: pressG.key, set: pressG.sets[0].key },
    { type: "remove_set", exercise: pressG.key, set: pressG.sets[1].key },
  );
  doubleRemove = parseStoredDraft(JSON.stringify(doubleRemove)) as LocalDraft;
  doubleRemove = run(
    doubleRemove,
    { type: "undo" },
    { type: "set_value", exercise: pressG.key, set: pressG.sets[1].key, field: "weight", text: "18" },
  );
  assert.deepEqual(entry(doubleRemove, "incline_db_press").sets.map((s) => s.weight), ["18", "18"]);

  // Warm-up source + remove follower + claim on next set + Undo keeps load_source strictly before load_followers across reload.
  let warmRemoveClaim = start();
  const pressH = entry(warmRemoveClaim, "incline_db_press");
  warmRemoveClaim = run(
    warmRemoveClaim,
    { type: "add_set", exercise: pressH.key },
    { type: "toggle_warmup", exercise: pressH.key, set: pressH.sets[0].key },
    { type: "remove_set", exercise: pressH.key, set: pressH.sets[1].key },
    { type: "set_value", exercise: pressH.key, set: pressH.sets[2].key, field: "weight", text: "26" },
    { type: "undo" },
  );
  const reloadedWarmRemove = parseStoredDraft(JSON.stringify(warmRemoveClaim)) as LocalDraft;
  assert.ok(reloadedWarmRemove);
  assert.deepEqual(entry(reloadedWarmRemove, "incline_db_press").sets.map((s) => s.weight), ["", "", "26", "26"]);

  // Adding two fresh rows to an emptied exercise links row 2 to row 1.
  let emptied = start();
  const tris = entry(emptied, "triceps_extension");
  emptied = run(
    emptied,
    { type: "remove_set", exercise: tris.key, set: tris.sets[1].key },
    { type: "remove_set", exercise: tris.key, set: tris.sets[0].key },
    { type: "add_set", exercise: tris.key },
    { type: "add_set", exercise: tris.key },
  );
  const freshTris = entry(emptied, "triceps_extension");
  emptied = run(emptied, { type: "set_value", exercise: tris.key, set: freshTris.sets[0].key, field: "weight", text: "30" });
  assert.deepEqual(entry(emptied, "triceps_extension").sets.map((s) => s.weight), ["30", "30"]);
  assert.ok(a3.key && b2.key && b3.key);
});

test("#29: legacy v1 drafts preserve ambiguous prefills and parseStoredDraft rejects malformed cascade metadata", () => {
  const prior = workout(
    "2026-01-07T18:00:00Z",
    [lift("incline_db_press", sets(20, 10, 9, 8)), lift(legCurl, sets(40, 12, 11))],
    "A",
  );
  const base = start([prior]);

  // Strip cascade fields to simulate a legacy v1 draft stored before #29 existed.
  const stripCascade = (draft: LocalDraft): string =>
    JSON.stringify({
      ...draft,
      exercises: draft.exercises.map((ex) => {
        const copy = { ...ex } as Record<string, unknown>;
        delete copy.load_source;
        delete copy.load_followers;
        return copy;
      }),
    });

  const legacy = parseStoredDraft(stripCascade(base)) as LocalDraft;
  assert.ok(legacy);
  const legacyPress = entry(legacy, "incline_db_press");
  assert.equal(legacyPress.load_source, undefined);
  assert.equal(legacyPress.load_followers, undefined);

  // Ambiguous legacy 20 / 20 / 20 prefills stay preserved (and adding a 4th set stays unlinked).
  const afterLegacyEdit = run(
    legacy,
    { type: "add_set", exercise: legacyPress.key },
    { type: "set_value", exercise: legacyPress.key, set: legacyPress.sets[0].key, field: "weight", text: "22,5" },
  );
  assert.deepEqual(entry(afterLegacyEdit, "incline_db_press").sets.map((s) => s.weight), ["22,5", "20", "20", "20"]);

  // Legacy set Undo without load_role / load_source_key loads cleanly and restores the row.
  const withRemoved = run(base, { type: "remove_set", exercise: legacyPress.key, set: legacyPress.sets[1].key });
  const legacyUndoObj = JSON.parse(stripCascade(withRemoved)) as Record<string, unknown>;
  const undoObj = legacyUndoObj.undo as Record<string, unknown>;
  delete undoObj.load_role;
  delete undoObj.load_source_key;
  const parsedLegacyUndo = parseStoredDraft(JSON.stringify(legacyUndoObj)) as LocalDraft;
  assert.ok(parsedLegacyUndo);
  assert.equal(entry(run(parsedLegacyUndo, { type: "undo" }), "incline_db_press").sets.length, 3);

  // Valid removed-source and removed-follower drafts round-trip cleanly.
  const removedSource = run(base, { type: "remove_set", exercise: legacyPress.key, set: legacyPress.sets[0].key });
  assert.deepEqual(parseStoredDraft(JSON.stringify(removedSource)), removedSource);
  assert.deepEqual(parseStoredDraft(JSON.stringify(withRemoved)), withRemoved);

  // Malformed cascade metadata on live exercises, removed exercises, and set Undo is rejected.
  const press = entry(base, "incline_db_press");
  const curl = entry(base, legCurl);
  const plank = entry(base, "copenhagen_plank");
  const removedPress = run(base, { type: "remove_exercise", exercise: press.key });
  const removedPlankSet = run(base, { type: "remove_set", exercise: plank.key, set: plank.sets[0].key });
  assert.equal(removedPress.undo?.kind, "exercise");
  assert.equal(withRemoved.undo?.kind, "set");
  assert.equal(removedPlankSet.undo?.kind, "set");

  const badCascadeDrafts: unknown[] = [
    // Duration exercise cannot carry load_followers or load_source.
    { ...base, exercises: base.exercises.map((e) => (e.key === plank.key ? { ...e, load_followers: [] } : e)) },
    { ...base, exercises: base.exercises.map((e) => (e.key === plank.key ? { ...e, load_followers: [plank.sets[0].key] } : e)) },
    { ...base, exercises: base.exercises.map((e) => (e.key === plank.key ? { ...e, load_source: plank.sets[0].key } : e)) },
    // Invalid load_followers types, empties (incl. standalone [] when load_source is absent), duplicates, dangling or cross-exercise keys.
    { ...base, exercises: base.exercises.map((e) => (e.key === press.key ? { ...e, load_source: undefined, load_followers: [] } : e)) },
    { ...base, exercises: base.exercises.map((e) => (e.key === press.key ? { ...e, load_followers: null } : e)) },
    { ...base, exercises: base.exercises.map((e) => (e.key === press.key ? { ...e, load_followers: "e0s1" } : e)) },
    { ...base, exercises: base.exercises.map((e) => (e.key === press.key ? { ...e, load_followers: [123] } : e)) },
    { ...base, exercises: base.exercises.map((e) => (e.key === press.key ? { ...e, load_followers: [""] } : e)) },
    { ...base, exercises: base.exercises.map((e) => (e.key === press.key ? { ...e, load_followers: [press.sets[1].key, press.sets[1].key] } : e)) },
    { ...base, exercises: base.exercises.map((e) => (e.key === press.key ? { ...e, load_followers: ["missing"] } : e)) },
    { ...base, exercises: base.exercises.map((e) => (e.key === press.key ? { ...e, load_followers: [curl.sets[0].key] } : e)) },
    // Invalid load_source: without followers, empty followers, non-string, missing, self-linked, or after a follower.
    { ...base, exercises: base.exercises.map((e) => (e.key === press.key ? { ...e, load_source: null } : e)) },
    { ...base, exercises: base.exercises.map((e) => (e.key === press.key ? { ...e, load_source: 123 } : e)) },
    { ...base, exercises: base.exercises.map((e) => (e.key === press.key ? { ...e, load_source: press.sets[0].key, load_followers: undefined } : e)) },
    { ...base, exercises: base.exercises.map((e) => (e.key === press.key ? { ...e, load_source: press.sets[0].key, load_followers: [] } : e)) },
    { ...base, exercises: base.exercises.map((e) => (e.key === press.key ? { ...e, load_source: "" } : e)) },
    { ...base, exercises: base.exercises.map((e) => (e.key === press.key ? { ...e, load_source: "missing" } : e)) },
    { ...base, exercises: base.exercises.map((e) => (e.key === press.key ? { ...e, load_source: press.sets[0].key, load_followers: [press.sets[0].key] } : e)) },
    { ...base, exercises: base.exercises.map((e) => (e.key === press.key ? { ...e, load_source: press.sets[2].key, load_followers: [press.sets[1].key] } : e)) },
    // Malformed cascade on removed exercise in Undo.
    {
      ...removedPress,
      undo: {
        ...removedPress.undo,
        exercise: { ...removedPress.undo.exercise, load_followers: ["missing"] },
      },
    },
    // Malformed load_role / load_source_key on set Undo.
    { ...withRemoved, undo: { ...withRemoved.undo, load_role: "other" } },
    { ...withRemoved, undo: { ...withRemoved.undo, load_role: true } },
    { ...withRemoved, undo: { ...withRemoved.undo, load_role: "source", load_source_key: press.sets[0].key } },
    { ...withRemoved, undo: { ...withRemoved.undo, load_role: undefined, load_source_key: press.sets[0].key } },
    { ...withRemoved, undo: { ...withRemoved.undo, load_role: "follower", load_source_key: "" } },
    { ...withRemoved, undo: { ...withRemoved.undo, load_role: "follower", load_source_key: "missing" } },
    { ...withRemoved, undo: { ...withRemoved.undo, load_role: "follower", load_source_key: curl.sets[0].key } },
    // load_source_key at index >= undo.index (p3 is at index 1 after p2 was removed from index 1).
    { ...withRemoved, undo: { ...withRemoved.undo, load_role: "follower", load_source_key: press.sets[2].key } },
    // Duration set Undo cannot carry load_role or load_source_key.
    { ...removedPlankSet, undo: { ...removedPlankSet.undo, load_role: "source" } },
    { ...removedPlankSet, undo: { ...removedPlankSet.undo, load_source_key: plank.sets[0].key } },
  ];
  for (const [i, bad] of badCascadeDrafts.entries()) {
    assert.equal(parseStoredDraft(JSON.stringify(bad)), null, `badCascadeDrafts[${i}] must be rejected`);
  }
});

test("#85 S5c: editSetSummary, editStateSignature and buildEdit cover collapsed rows, dirty tracking and E2 problems", () => {
  const finished: Workout = {
    ...workout(
      "2026-12-23T10:00:00Z",
      [
        lift("leg_press", sets(110, 11, 10)),
        lift(
          "pull_up",
          [
            { weight_kg: -10, reps: 6, duration_sec: null, is_warmup: true },
            { weight_kg: 0, reps: 9, duration_sec: null, is_warmup: false },
            { weight_kg: 2.5, reps: 8, duration_sec: null, is_warmup: false },
          ],
          "bw_plus",
        ),
        timed("copenhagen_plank", [hold(30)]),
      ],
      "B",
    ),
    title: "Workout B",
    note: "Felt strong",
  };

  const initial = editDraft(finished);
  assert.equal(editSetSummary(initial.exercises[0]), "110 × 11, 110 × 10");
  assert.equal(editSetSummary(initial.exercises[1]), "W BW −10 × 6, BW × 9, BW +2,5 × 8");
  assert.equal(editSetSummary(initial.exercises[2]), "30 s");

  const sig0 = editStateSignature(initial);
  const ctx: ActionContext = { now: T0, newKey: () => "k-extra" };

  // Clearing a load shows "–" in the collapsed summary and flips the dirty signature.
  const blankLoad = applyEditAction(
    initial,
    { type: "set_value", exercise: initial.exercises[0].key, set: initial.exercises[0].sets[0].key, field: "weight", text: "" },
    ctx,
  );
  assert.equal(editSetSummary(blankLoad.exercises[0]), "– × 11, 110 × 10");
  assert.notEqual(editStateSignature(blankLoad), sig0);

  // Restoring the exact text brings the signature back to clean.
  const restored = applyEditAction(
    blankLoad,
    { type: "set_value", exercise: initial.exercises[0].key, set: initial.exercises[0].sets[0].key, field: "weight", text: "110" },
    ctx,
  );
  assert.equal(editStateSignature(restored), sig0);

  // Removing an exercise and undoing it also returns to the clean signature.
  const removed = applyEditAction(initial, { type: "remove_exercise", exercise: initial.exercises[1].key }, ctx);
  assert.notEqual(editStateSignature(removed), sig0);
  const undone = applyEditAction(removed, { type: "undo" }, ctx);
  assert.equal(editStateSignature(undone), sig0);

  // E2: buildEdit reports blank title, empty exercises, and multi-exercise set gaps with exercise_key + set_key.
  const noTitle = buildEdit({ ...initial, title: "   " });
  assert.deepEqual(noTitle, { ok: false, problems: [{ exercise_key: null, set_key: null, message: "Enter a title." }] });

  const noExercises = buildEdit({ ...initial, exercises: [] });
  assert.deepEqual(noExercises, { ok: false, problems: [{ exercise_key: null, set_key: null, message: "Add an exercise." }] });

  const twoGaps = applyEditAction(
    blankLoad,
    { type: "set_value", exercise: blankLoad.exercises[2].key, set: blankLoad.exercises[2].sets[0].key, field: "duration", text: "" },
    ctx,
  );
  const builtGaps = buildEdit(twoGaps);
  assert.equal(builtGaps.ok, false);
  if (!builtGaps.ok) {
    assert.deepEqual(
      builtGaps.problems.map((p) => [p.exercise_key, p.set_key, p.message]),
      [
        [twoGaps.exercises[0].key, twoGaps.exercises[0].sets[0].key, "Enter the load"],
        [twoGaps.exercises[2].key, twoGaps.exercises[2].sets[0].key, "Enter the seconds"],
      ],
    );
  }
});
