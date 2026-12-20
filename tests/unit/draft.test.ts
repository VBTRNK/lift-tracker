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
  isPartialLoad,
  parseStoredDraft,
  presetTemplate,
  restRemaining,
  setRowState,
  shouldDeferPartialLoad,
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
  assert.ok(entry(state, "leg_press_calf_raise").sets.every((s) => s.weight === "" && s.reps === ""));
  assert.ok(state.draft.exercises.every((e) => e.sets.every((s) => !s.done && !s.is_warmup)));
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

test("the timer (#23): completing a checked working set via edit or unmarking warm-up starts or replaces rest", () => {
  let state = start();
  const pull = entry(state, "pull_up");
  const [s1, s2] = pull.sets;

  // Check set 1 before filling in required fields (0 for BW and reps): no timer yet.
  state = run(state, [{ type: "toggle_done", exercise: pull.key, set: s1.key }, T0]);
  assert.equal(state.draft.timer, null);
  state = run(state, [{ type: "set_value", exercise: pull.key, set: s1.key, field: "reps", text: "8" }, T0 + 1_000]);
  assert.equal(state.draft.timer, null, "still missing load (0 for BW)");

  // Reloading mid-error keeps the row awaiting completion, and entering 0 starts the timer.
  const reloaded = parseStoredDraft(JSON.stringify(state.draft)) as LocalDraft;
  assert.deepEqual(reloaded, state.draft);
  state = { draft: reloaded, undo: null };
  state = run(state, [{ type: "set_value", exercise: pull.key, set: s1.key, field: "weight", text: "0" }, T0 + 2_000]);
  assert.deepEqual(state.draft.timer, {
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
  assert.equal(state.draft.timer?.ends_at, T0 + 2_000 + pull.rest_sec * 1000);

  // Even after a reload (including reloading mid-correction while blank), correcting an
  // already-complete set leaves the timer untouched.
  state = run(state, [{ type: "set_value", exercise: pull.key, set: s1.key, field: "reps", text: "" }, T0 + 20_000]);
  state = { draft: parseStoredDraft(JSON.stringify(state.draft)) as LocalDraft, undo: null };
  state = run(state, [{ type: "set_value", exercise: pull.key, set: s1.key, field: "reps", text: "11" }, T0 + 21_000]);
  assert.equal(state.draft.timer?.ends_at, T0 + 2_000 + pull.rest_sec * 1000);

  // Completing set 2 by editing after the older timer has already expired ("Rest over") replaces it.
  const expiredAt = T0 + 2_000 + pull.rest_sec * 1000 + 30_000;
  assert.equal(restRemaining(state.draft.timer!, expiredAt), 0);
  state = run(
    state,
    [{ type: "toggle_done", exercise: pull.key, set: s2.key }, expiredAt],
    [{ type: "set_value", exercise: pull.key, set: s2.key, field: "weight", text: "0" }, expiredAt + 1_000],
  );
  assert.equal(state.draft.timer?.ends_at, T0 + 2_000 + pull.rest_sec * 1000, "expired timer stays until valid");
  state = run(
    state,
    [{ type: "set_value", exercise: pull.key, set: s2.key, field: "reps", text: "1" }, expiredAt + 2_000],
    [{ type: "set_value", exercise: pull.key, set: s2.key, field: "reps", text: "10" }, expiredAt + 3_000],
  );
  assert.equal(
    state.draft.timer?.ends_at,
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
  assert.equal(state.draft.timer?.ends_at, expiredAt + 10_000 + press.rest_sec * 1000);
  const afterPressExpired = expiredAt + 10_000 + press.rest_sec * 1000 + 20_000;
  assert.equal(restRemaining(state.draft.timer!, afterPressExpired), 0);
  state = run(
    state,
    { type: "set_value", exercise: press.key, set: p2.key, field: "weight", text: "20" },
    { type: "set_value", exercise: press.key, set: p2.key, field: "reps", text: "10" },
    [{ type: "toggle_done", exercise: press.key, set: p2.key }, afterPressExpired],
  );
  assert.equal(state.draft.timer?.ends_at, afterPressExpired + press.rest_sec * 1000);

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
  assert.equal(state.draft.timer?.ends_at, afterPressExpired + press.rest_sec * 1000, "checked warm-up leaves timer alone");
  state = run(state, [{ type: "toggle_warmup", exercise: curl.key, set: c1.key }, afterPressExpired + 10_000]);
  assert.deepEqual(state.draft.timer, {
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
  assert.equal(state.draft.timer?.ends_at, afterPressExpired + 10_000 + curl.rest_sec * 1000);
  state = run(state, [{ type: "set_value", exercise: curl.key, set: c1.key, field: "reps", text: "12" }, afterPressExpired + 25_000]);
  assert.equal(state.draft.timer?.ends_at, afterPressExpired + 25_000 + curl.rest_sec * 1000);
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
  assert.equal(state.draft.timer?.ends_at, T0 + curl.rest_sec * 1000);
  state = run(state, ...fillCurl(c2.key), [{ type: "toggle_done", exercise: curl.key, set: c2.key }, T0 + 30_000]);
  assert.equal(state.draft.timer, null, "final working set dismisses active timer");

  // Out-of-order completion on a 3-set exercise: checking sets 3 then 2 still starts rest; checking
  // the skipped set 1 last skips rest and auto-dismisses even an expired ("Rest over") timer.
  const press = entry(state, "incline_db_press");
  const [p1, p2, p3] = press.sets;
  const fillPress = (key: string): DraftAction[] => [
    { type: "set_value", exercise: press.key, set: key, field: "weight", text: "20" },
    { type: "set_value", exercise: press.key, set: key, field: "reps", text: "10" },
  ];
  state = run(state, ...fillPress(p3.key), [{ type: "toggle_done", exercise: press.key, set: p3.key }, T0 + 40_000]);
  assert.equal(state.draft.timer?.ends_at, T0 + 40_000 + press.rest_sec * 1000);
  state = run(state, ...fillPress(p2.key), [{ type: "toggle_done", exercise: press.key, set: p2.key }, T0 + 80_000]);
  assert.equal(state.draft.timer?.ends_at, T0 + 80_000 + press.rest_sec * 1000);
  const expiredAt = T0 + 80_000 + press.rest_sec * 1000 + 60_000;
  assert.equal(restRemaining(state.draft.timer!, expiredAt), 0);
  state = run(state, ...fillPress(p1.key), [{ type: "toggle_done", exercise: press.key, set: p1.key }, expiredAt]);
  assert.equal(state.draft.timer, null, "last remaining working set dismisses expired timer");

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
  assert.equal(state.draft.timer?.ends_at, expiredAt + 20_000 + lateral.rest_sec * 1000);
  state = run(
    state,
    ...fillLateral(extraSet.key),
    [{ type: "toggle_done", exercise: lateral.key, set: extraSet.key }, expiredAt + 30_000],
  );
  assert.equal(state.draft.timer, null);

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
  assert.equal(state.draft.timer?.ends_at, expiredAt + 40_000 + pull.rest_sec * 1000);
  state = run(
    state,
    { type: "set_value", exercise: pull.key, set: u2.key, field: "weight", text: "0" },
    { type: "set_value", exercise: pull.key, set: u2.key, field: "reps", text: "8" },
    [{ type: "toggle_done", exercise: pull.key, set: u2.key }, expiredAt + 50_000],
  );
  assert.equal(state.draft.timer, null, "unchecked warm-up does not keep rest timer going");

  // Single-set exercise skips rest and auto-dismisses an older timer from an earlier exercise.
  const tris = entry(state, "triceps_extension");
  state = run(
    state,
    { type: "set_value", exercise: tris.key, set: tris.sets[0].key, field: "weight", text: "25" },
    { type: "set_value", exercise: tris.key, set: tris.sets[0].key, field: "reps", text: "12" },
    [{ type: "toggle_done", exercise: tris.key, set: tris.sets[0].key }, expiredAt + 60_000],
  );
  assert.equal(state.draft.timer?.exercise_label, "Triceps extension");
  const plank = entry(state, "copenhagen_plank");
  assert.equal(plank.sets.length, 1);
  state = run(
    state,
    { type: "set_value", exercise: plank.key, set: plank.sets[0].key, field: "duration", text: "20" },
    [{ type: "toggle_done", exercise: plank.key, set: plank.sets[0].key }, expiredAt + 70_000],
  );
  assert.equal(state.draft.timer, null, "single-set finisher skips rest and dismisses older timer");

  // Checking an incomplete final working set keeps the timer until the missing values are filled in,
  // then auto-dismisses without starting a new countdown. Also confirm add_set doesn't copy rest_pending.
  state = run(
    state,
    { type: "toggle_done", exercise: tris.key, set: tris.sets[0].key },
    [{ type: "toggle_done", exercise: tris.key, set: tris.sets[0].key }, expiredAt + 80_000],
  );
  assert.equal(state.draft.timer?.ends_at, expiredAt + 80_000 + tris.rest_sec * 1000);
  state = run(state, [{ type: "toggle_done", exercise: tris.key, set: tris.sets[1].key }, expiredAt + 85_000]);
  assert.equal(state.draft.timer?.ends_at, expiredAt + 80_000 + tris.rest_sec * 1000);
  const withCopied = run(state, { type: "add_set", exercise: tris.key });
  assert.equal(entry(withCopied, "triceps_extension").sets[2].rest_pending, undefined);
  state = run(
    state,
    [{ type: "set_value", exercise: tris.key, set: tris.sets[1].key, field: "weight", text: "25" }, expiredAt + 86_000],
    [{ type: "set_value", exercise: tris.key, set: tris.sets[1].key, field: "reps", text: "12" }, expiredAt + 87_000],
  );
  assert.equal(state.draft.timer, null, "completing final checked set via edit auto-dismisses older timer");

  // Unmarking a checked warm-up when it is the final working set also skips rest and auto-dismisses.
  state = run(
    state,
    { type: "toggle_done", exercise: tris.key, set: tris.sets[1].key },
    { type: "toggle_done", exercise: tris.key, set: tris.sets[0].key },
    [{ type: "toggle_done", exercise: tris.key, set: tris.sets[0].key }, expiredAt + 95_000],
  );
  assert.equal(state.draft.timer?.ends_at, expiredAt + 95_000 + tris.rest_sec * 1000);
  // Editing an already-complete final working set of an earlier exercise does not dismiss another
  // exercise's active rest timer.
  state = run(
    state,
    [{ type: "set_value", exercise: curl.key, set: c2.key, field: "reps", text: "" }, expiredAt + 96_000],
    [{ type: "set_value", exercise: curl.key, set: c2.key, field: "reps", text: "13" }, expiredAt + 97_000],
  );
  assert.equal(state.draft.timer?.ends_at, expiredAt + 95_000 + tris.rest_sec * 1000);
  state = run(
    state,
    { type: "toggle_warmup", exercise: tris.key, set: tris.sets[1].key },
    [{ type: "toggle_done", exercise: tris.key, set: tris.sets[1].key }, expiredAt + 98_000],
  );
  assert.equal(state.draft.timer?.ends_at, expiredAt + 95_000 + tris.rest_sec * 1000);
  state = run(state, [{ type: "toggle_warmup", exercise: tris.key, set: tris.sets[1].key }, expiredAt + 99_000]);
  assert.equal(state.draft.timer, null, "unmarking checked warm-up as final working set auto-dismisses timer");
});

test("the timer (#23/#27): legacy v1 drafts without rest_pending use the conservative fallback on checked invalid rows", () => {
  // Build a draft serialized in the base v1 format (no `rest_pending` property on any set).
  const base = start().draft;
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
  let state: DraftState = { draft: resumedNoTimer, undo: null };
  state = run(state, [{ type: "set_value", exercise: press.key, set: press.sets[0].key, field: "reps", text: "10" }, T0 + 5_000]);
  assert.equal(state.draft.timer, null, "conservative fallback does not start rest for ambiguous legacy row");
  // Unchecking and re-checking arms/applies the normal rule.
  state = run(
    state,
    { type: "toggle_done", exercise: press.key, set: press.sets[0].key },
    [{ type: "toggle_done", exercise: press.key, set: press.sets[0].key }, T0 + 6_000],
  );
  assert.equal(state.draft.timer?.ends_at, T0 + 6_000 + press.rest_sec * 1000);

  // Case 2: Active or expired timer + checked invalid working set with remaining unchecked sets.
  const olderTimer = { ends_at: T0 + 90_000, duration_sec: 90, exercise_label: "Seated leg curl" };
  const legacyWithTimer: LocalDraft = { ...legacyNoTimer, timer: olderTimer };
  const resumedWithTimer = parseStoredDraft(stripPending(legacyWithTimer)) as LocalDraft;
  state = run(
    { draft: resumedWithTimer, undo: null },
    [{ type: "set_value", exercise: press.key, set: press.sets[0].key, field: "reps", text: "10" }, T0 + 20_000],
  );
  assert.deepEqual(state.draft.timer, olderTimer, "active timer is left untouched on legacy row");
  state = run(
    { draft: resumedWithTimer, undo: null },
    [{ type: "set_value", exercise: press.key, set: press.sets[0].key, field: "reps", text: "10" }, T0 + 120_000],
  );
  assert.deepEqual(state.draft.timer, olderTimer, "expired timer is left untouched on legacy row");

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
    { draft: resumedFinalNoTimer, undo: null },
    [{ type: "set_value", exercise: curl.key, set: curl.sets[1].key, field: "reps", text: "12" }, T0 + 25_000],
  );
  assert.equal(state.draft.timer, null, "absent timer stays absent on legacy final row");

  const resumedFinalWithTimer = parseStoredDraft(stripPending({ ...legacyFinalNoTimer, timer: olderTimer })) as LocalDraft;
  state = run(
    { draft: resumedFinalWithTimer, undo: null },
    [{ type: "set_value", exercise: curl.key, set: curl.sets[1].key, field: "reps", text: "12" }, T0 + 30_000],
  );
  assert.deepEqual(state.draft.timer, olderTimer, "active timer is left untouched on legacy final row");
  const expiredFinalState = run(
    { draft: resumedFinalWithTimer, undo: null },
    [{ type: "set_value", exercise: curl.key, set: curl.sets[1].key, field: "reps", text: "12" }, T0 + 120_000],
  );
  assert.deepEqual(expiredFinalState.draft.timer, olderTimer, "expired timer is left untouched on legacy final row");
  // Unchecking and re-checking the final working set applies the normal auto-dismiss rule.
  state = run(
    state,
    { type: "toggle_done", exercise: curl.key, set: curl.sets[1].key },
    [{ type: "toggle_done", exercise: curl.key, set: curl.sets[1].key }, T0 + 31_000],
  );
  assert.equal(state.draft.timer, null);
  const dismissedExpired = run(
    expiredFinalState,
    { type: "toggle_done", exercise: curl.key, set: curl.sets[1].key },
    [{ type: "toggle_done", exercise: curl.key, set: curl.sets[1].key }, T0 + 121_000],
  );
  assert.equal(dismissedExpired.draft.timer, null);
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
    checkedRowProblems(state.draft).map((p) => [p.set_key, p.message]),
    [
      [p1.key, "Enter the load, 0 for BW"],
      [c1.key, "At most 1000"],
    ],
  );

  // Fixing set 1 immediately drops the count to 1.
  state = run(state, { type: "set_value", exercise: pull.key, set: p1.key, field: "weight", text: "0" });
  assert.deepEqual(checkedRowProblems(state.draft).map((p) => p.set_key), [c1.key]);

  // Removing the remaining invalid set clears row problems; Undo restores it immediately.
  state = run(state, { type: "remove_set", exercise: curl.key, set: c1.key });
  assert.deepEqual(checkedRowProblems(state.draft), []);
  state = run(state, { type: "undo" });
  assert.deepEqual(checkedRowProblems(state.draft).map((p) => p.set_key), [c1.key]);

  // Removing the entire exercise containing an invalid checked set clears row problems; Undo restores it.
  state = run(state, { type: "remove_exercise", exercise: curl.key });
  assert.deepEqual(checkedRowProblems(state.draft), []);
  state = run(state, { type: "undo" });
  assert.deepEqual(checkedRowProblems(state.draft).map((p) => p.set_key), [c1.key]);

  // Unchecking clears row problems.
  state = run(state, { type: "toggle_done", exercise: curl.key, set: c1.key });
  assert.deepEqual(checkedRowProblems(state.draft), []);

  // Checking another invalid set still reports it.
  state = run(state, { type: "toggle_done", exercise: pull.key, set: p2.key });
  assert.deepEqual(checkedRowProblems(state.draft).map((p) => p.set_key), [p2.key]);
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
  assert.equal(state.draft.timer?.ends_at, T0 + 5_000 + pull.rest_sec * 1000);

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
