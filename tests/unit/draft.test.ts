// The logger's draft: T4 (plan vs. history, Workout A), T6 (phone recovery:
// decimal comma, edits, undo, reload, timer) and the draft half of T7
// (frozen finish). Invented data only.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyDraftAction,
  applyRestDefaults,
  buildSubmission,
  checkedRowProblems,
  createDraft,
  discardedText,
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
  toDraftExercises,
  toggleCollapsed,
  workoutElapsed,
  type ActionContext,
  type DraftAction,
  type LocalDraft,
} from "../../src/domain/draft.ts";
import { catalogueDefinition } from "../../src/domain/exercises.ts";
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
  assert.deepEqual(state.timer, { ends_at: T0 + 150_000, duration_sec: 150, exercise_label: "Incline DB press" });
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
  assert.deepEqual(draft.timer, { ends_at: T0 + 150_000, duration_sec: 150, exercise_label: "Incline DB press" });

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

  // 5. Bar adjustments never mutate the exercise's configured rest_sec, and the next rest starts fresh from rest_sec.
  assert.equal(entry(restarted, "incline_db_press").rest_sec, 150);
  const nextRest = run(
    restarted,
    { type: "set_value", exercise: press.key, set: p2.key, field: "weight", text: "20" },
    { type: "set_value", exercise: press.key, set: p2.key, field: "reps", text: "9" },
    [{ type: "toggle_done", exercise: press.key, set: p2.key }, expiredAt + 5_000],
  );
  assert.deepEqual(nextRest.timer, {
    ends_at: expiredAt + 5_000 + 150_000,
    duration_sec: 150,
    exercise_label: "Incline DB press",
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
