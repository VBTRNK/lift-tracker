// Hold timer domain tests (#48, #91, W3-15, W3-16). Invented data only.

import assert from "node:assert/strict";
import { test } from "node:test";
import { applyDraftAction, createDraft, presetTemplate, type ActionContext, type DraftAction, type LocalDraft } from "../../src/domain/draft.ts";
import { catalogueDefinition } from "../../src/domain/exercises.ts";
import {
  cancelHold,
  createHoldTimer,
  heldSeconds,
  HOLD_PREP_SEC,
  HOLD_TICK_MS,
  holdDuration,
  holdPhase,
  holdStillValid,
  holdVibration,
  interruptHold,
  isHoldButtonDisabled,
  isHoldOpen,
  isHoldTicking,
  startSecondSide,
  stopHold,
  untilHoldTick,
  type HoldTimer,
} from "../../src/domain/hold-timer.ts";
import { ROUTINES } from "../../src/domain/routines.ts";
import { MAX_DURATION_SEC } from "../../src/domain/validate.ts";

const T0 = Date.parse("2026-06-01T17:00:00Z");
let seq = 0;
const ctx = (now = T0): ActionContext => ({ now, newKey: () => `k${++seq}` });

function draftA(finisher: "copenhagen_plank" | "adductor_squeeze" = "copenhagen_plank"): LocalDraft {
  return createDraft(
    presetTemplate(ROUTINES.A, [], { finisher }),
    "11111111-1111-4111-8111-111111111111",
    new Date(T0).toISOString(),
  );
}

test("holdDuration reads valid seconds, falls back to target min when blank, and rejects invalid or non-timed rows", () => {
  const draft = draftA("copenhagen_plank");
  const lift = draft.exercises.find((e) => e.exercise_id === "incline_db_press")!;
  const plank = draft.exercises.find((e) => e.exercise_id === "copenhagen_plank")!;
  assert.equal(holdDuration(lift, lift.sets[0]), null);

  // Blank row with preset target 15–20s uses target min (15).
  assert.equal(holdDuration(plank, plank.sets[0]), 15);
  assert.equal(holdDuration(plank, { ...plank.sets[0], duration: "   " }), 15);

  // Explicit valid seconds override target min.
  assert.equal(holdDuration(plank, { ...plank.sets[0], duration: "20" }), 20);
  assert.equal(holdDuration(plank, { ...plank.sets[0], duration: "+25" }), 25);
  assert.equal(holdDuration(plank, { ...plank.sets[0], duration: String(MAX_DURATION_SEC) }), MAX_DURATION_SEC);

  // Invalid text returns null even when the exercise has a target.
  for (const bad of ["0", "-5", "12.5", "12,5", "abc", String(MAX_DURATION_SEC + 1)]) {
    assert.equal(holdDuration(plank, { ...plank.sets[0], duration: bad }), null, bad);
  }

  // Blank row without a target (added exercise) returns null until valid seconds are typed.
  const withTreadmill = applyDraftAction(
    draft,
    { type: "add_exercise", exercise: catalogueDefinition("treadmill")!, previous: null },
    ctx(),
  );
  const treadmill = withTreadmill.exercises.find((e) => e.exercise_id === "treadmill")!;
  assert.equal(treadmill.target, null);
  assert.equal(holdDuration(treadmill, treadmill.sets[0]), null);
  assert.equal(holdDuration(treadmill, { ...treadmill.sets[0], duration: "60" }), 60);
});

test("isHoldButtonDisabled turns ▶ off when checked, invalid, blank without target, locked, resting, or running", () => {
  const draft = draftA("adductor_squeeze");
  const squeeze = draft.exercises.find((e) => e.exercise_id === "adductor_squeeze")!;
  const idle = { locked: false, restShowing: false, holdRunning: false };

  // Preset finisher starts blank with target 15–20s: enabled.
  assert.equal(isHoldButtonDisabled(squeeze, squeeze.sets[0], idle), false);
  // Rest showing, locked, or hold running disables ▶.
  assert.equal(isHoldButtonDisabled(squeeze, squeeze.sets[0], { ...idle, restShowing: true }), true);
  assert.equal(isHoldButtonDisabled(squeeze, squeeze.sets[0], { ...idle, locked: true }), true);
  assert.equal(isHoldButtonDisabled(squeeze, squeeze.sets[0], { ...idle, holdRunning: true }), true);
  // Checked or invalid disables ▶.
  assert.equal(isHoldButtonDisabled(squeeze, { ...squeeze.sets[0], done: true }, idle), true);
  assert.equal(isHoldButtonDisabled(squeeze, { ...squeeze.sets[0], duration: "0" }, idle), true);
  assert.equal(isHoldButtonDisabled(squeeze, { ...squeeze.sets[0], duration: "bad" }, idle), true);
  // Blank without target disables ▶.
  assert.equal(isHoldButtonDisabled({ ...squeeze, target: null }, squeeze.sets[0], idle), true);
  // Valid seconds without target enables ▶.
  assert.equal(isHoldButtonDisabled({ ...squeeze, target: null }, { ...squeeze.sets[0], duration: "20" }, idle), false);
});

/** A hold started at T0, so its (first) side begins at `BEGIN`. */
const BEGIN = T0 + HOLD_PREP_SEC * 1000;
const hold = (timing: "single" | "per_side", duration_sec = 20): HoldTimer =>
  createHoldTimer({ exercise_key: "e6", set_key: "e6s0", exercise_label: "Invented hold", timing, duration_sec }, T0);
/** Side 1 stopped after `sec`, side 2 waiting. */
function waitingAfter(sec: number, duration = 20): HoldTimer {
  const stopped = stopHold(hold("per_side", duration), BEGIN + sec * 1000);
  assert.equal(stopped.save_sec, null);
  assert.ok(stopped.hold);
  return stopped.hold;
}

test("a side gets ready, counts down, and goes into overtime until a tap", () => {
  for (const timing of ["single", "per_side"] as const) {
    const h = hold(timing);
    // A clock set back can't show more than the lead-in.
    assert.deepEqual(holdPhase(h, T0 - 2_000), { status: "prep", left_sec: 5 });
    assert.deepEqual(holdPhase(h, T0), { status: "prep", left_sec: 5 });
    assert.deepEqual(holdPhase(h, BEGIN - 1), { status: "prep", left_sec: 0.001 });
    assert.deepEqual(holdPhase(h, BEGIN), { status: "countdown", left_sec: 20, exact_left_sec: 20 });
    assert.deepEqual(holdPhase(h, BEGIN + 16_900), { status: "countdown", left_sec: 4, exact_left_sec: 20 - 16.9 });
    assert.equal(holdPhase(h, BEGIN + 19_999).status, "countdown");
    assert.deepEqual(holdPhase(h, BEGIN + 20_000), { status: "overtime", over_sec: 0 });
    assert.deepEqual(holdPhase(h, BEGIN + 27_999), { status: "overtime", over_sec: 7 });
    assert.deepEqual(holdPhase(h, BEGIN + 3_600_000), { status: "overtime", over_sec: 3_580 });
  }
});

test("Stop saves a single hold early, at zero and in overtime", () => {
  for (const [ms, seconds] of [[1_000, 1], [16_900, 16], [19_999, 19], [20_000, 20], [27_999, 27]]) {
    assert.deepEqual(stopHold(hold("single"), BEGIN + ms), { hold: null, save_sec: seconds }, `${ms}`);
  }
});

test("the bar's digits and the saved seconds agree around every whole second (R1-1)", () => {
  for (const h of [hold("single"), startSecondSide(waitingAfter(90), T0)]) {
    for (let sec = 1; sec <= 45; sec++) {
      for (const ms of [0, 1, 500, 999]) {
        const sample = BEGIN + sec * 1000 + ms;
        const phase = holdPhase(h, sample);
        const shown = phase.status === "countdown" ? 20 - phase.left_sec : phase.status === "overtime" ? 20 + phase.over_sec : NaN;
        assert.equal(stopHold(h, sample).save_sec, shown, `${sec} s + ${ms}`);
      }
    }
  }
});

test("at the longest time a set may have, the bar and the saved seconds stand still", () => {
  const h = hold("single");
  for (const past of [0, 1, 1_000, 3_600_000]) {
    const sample = BEGIN + MAX_DURATION_SEC * 1000 + past;
    assert.deepEqual(holdPhase(h, sample), { status: "overtime", over_sec: MAX_DURATION_SEC - 20 });
    assert.equal(stopHold(h, sample).save_sec, MAX_DURATION_SEC);
  }
  assert.deepEqual(holdPhase(hold("single", MAX_DURATION_SEC), BEGIN + MAX_DURATION_SEC * 1000 + 5_000), {
    status: "overtime",
    over_sec: 0,
  });
});

test("side 2 waits for its own tap however long, then gets ready and runs like side 1", () => {
  const waiting = waitingAfter(27);
  const hourLater = BEGIN + 3_600_000;
  assert.deepEqual(holdPhase(waiting, hourLater), { status: "waiting", side_1_sec: 27 });
  assert.equal(heldSeconds(waiting, hourLater), 0);
  // An old Stop finds nothing to stop, and doesn't lose side 1.
  assert.deepEqual(stopHold(waiting, hourLater), { hold: waiting, save_sec: null });

  const second = startSecondSide(waiting, hourLater);
  const begins = hourLater + HOLD_PREP_SEC * 1000;
  assert.deepEqual(holdPhase(second, hourLater), { status: "prep", left_sec: 5 });
  assert.equal(holdPhase(second, begins).status, "countdown");
  assert.deepEqual(holdPhase(second, begins + 23_000), { status: "overtime", over_sec: 3 });
  // It starts side 2 only once, and never a side 1.
  assert.equal(startSecondSide(second, hourLater + 9_000), second);
  const first = hold("per_side");
  assert.equal(startSecondSide(first, T0 + 1_000), first);
});

test("the shorter side is saved", () => {
  for (const [first, second, saved] of [[27, 22, 22], [12, 25, 12], [20, 20, 20], [20, 3, 3]]) {
    const h = startSecondSide(waitingAfter(first), T0);
    assert.deepEqual(stopHold(h, BEGIN + second * 1000), { hold: null, save_sec: saved }, `${first} and ${second}`);
  }
});

test("Cancel never saves, and from side 2's lead-in goes back to waiting", () => {
  assert.equal(cancelHold(hold("single")), null);
  assert.equal(cancelHold(hold("per_side")), null);
  const waiting = waitingAfter(27);
  assert.equal(cancelHold(waiting), null);
  assert.deepEqual(cancelHold(startSecondSide(waiting, T0)), waiting);
  // Interrupted: Close on side 1, Cancel on side 2.
  assert.equal(cancelHold(interruptHold(hold("single"))), null);
  assert.equal(cancelHold(interruptHold(startSecondSide(waiting, T0))), null);
});

test("Stop within a side's first second does what Cancel does", () => {
  for (const ms of [0, 999]) {
    assert.deepEqual(stopHold(hold("single"), BEGIN + ms), { hold: null, save_sec: null });
    assert.deepEqual(stopHold(hold("per_side"), BEGIN + ms), { hold: null, save_sec: null });
    const waiting = waitingAfter(27);
    assert.deepEqual(stopHold(startSecondSide(waiting, T0), BEGIN + ms), { hold: waiting, save_sec: null });
  }
});

test("an interruption ends a running side only; side 1's time stays for another try", () => {
  for (const h of [hold("single"), hold("per_side")]) {
    const cut = interruptHold(h);
    for (const at of [T0, BEGIN + 5_000, BEGIN + 60_000]) assert.deepEqual(holdPhase(cut, at), { status: "interrupted" });
    assert.equal(stopHold(cut, BEGIN + 60_000).save_sec, null);
    // ▶ may start over without Close.
    assert.deepEqual([isHoldTicking(cut), isHoldOpen(cut)], [false, false]);
    assert.equal(interruptHold(cut), cut);
  }
  const waiting = waitingAfter(27);
  assert.equal(interruptHold(waiting), waiting);
  assert.deepEqual([isHoldTicking(waiting), isHoldOpen(waiting)], [false, true]);

  const cut = interruptHold(startSecondSide(waiting, T0));
  assert.deepEqual(holdPhase(cut, BEGIN + 60_000), { status: "interrupted" });
  assert.deepEqual([isHoldTicking(cut), isHoldOpen(cut)], [false, true]);
  const again = startSecondSide(cut, T0);
  assert.equal(holdPhase(again, BEGIN).status, "countdown");
  assert.equal(stopHold(again, BEGIN + 24_000).save_sec, 24);
  assert.deepEqual([isHoldTicking(again), isHoldOpen(again)], [true, true]);
});

test("the bar steps in line with the side's whole seconds", () => {
  for (const at of [T0, T0 + 1, BEGIN - 1, BEGIN, BEGIN + 199, BEGIN + 12_345]) {
    const wait = untilHoldTick(BEGIN, at);
    assert.ok(wait > 0 && wait <= HOLD_TICK_MS, `${at - T0}: ${wait}`);
    assert.equal(Math.abs((at + wait - BEGIN) % HOLD_TICK_MS), 0);
  }
  assert.equal(1000 % HOLD_TICK_MS, 0);
});

test("holdStillValid ends the hold on lock, a rest on another exercise, row removal, replace, or checking the row", () => {
  const base = draftA("copenhagen_plank");
  const plank = base.exercises.find((e) => e.exercise_id === "copenhagen_plank")!;
  const hold = createHoldTimer(
    {
      exercise_key: plank.key,
      set_key: plank.sets[0].key,
      exercise_label: plank.label,
      timing: "per_side",
      duration_sec: 15,
    },
    T0,
  );

  assert.equal(holdStillValid(hold, base, false), true);
  assert.equal(holdStillValid(hold, base, true), false);

  // Editing the duration or moving the exercise keeps the hold valid.
  const edited = applyDraftAction(
    base,
    { type: "set_value", exercise: plank.key, set: plank.sets[0].key, field: "duration", text: "20" },
    ctx(),
  );
  assert.equal(holdStillValid(hold, edited, false), true);
  const moved = applyDraftAction(base, { type: "move_exercise", exercise: plank.key, by: -1 }, ctx());
  assert.equal(holdStillValid(hold, moved, false), true);

  // Checking the row ends the hold.
  const checked = applyDraftAction(
    edited,
    { type: "toggle_done", exercise: plank.key, set: plank.sets[0].key },
    ctx(),
  );
  assert.equal(holdStillValid(hold, checked, false), false);

  // Removing the set, removing the exercise, or replacing the exercise ends the hold.
  const setRemoved = applyDraftAction(base, { type: "remove_set", exercise: plank.key, set: plank.sets[0].key }, ctx());
  assert.equal(holdStillValid(hold, setRemoved, false), false);
  const exRemoved = applyDraftAction(base, { type: "remove_exercise", exercise: plank.key }, ctx());
  assert.equal(holdStillValid(hold, exRemoved, false), false);
  const replaced = applyDraftAction(
    base,
    { type: "replace_exercise", exercise: plank.key, substitute: catalogueDefinition("adductor_squeeze")!, previous: null },
    ctx(),
  );
  assert.equal(holdStillValid(hold, replaced, false), false);

  // Starting a rest timer on another exercise ends the hold.
  const press = base.exercises.find((e) => e.exercise_id === "incline_db_press")!;
  let resting = applyDraftAction(
    base,
    { type: "set_value", exercise: press.key, set: press.sets[0].key, field: "weight", text: "20" },
    ctx(),
  );
  resting = applyDraftAction(
    resting,
    { type: "set_value", exercise: press.key, set: press.sets[0].key, field: "reps", text: "8" },
    ctx(),
  );
  resting = applyDraftAction(resting, { type: "toggle_done", exercise: press.key, set: press.sets[0].key }, ctx());
  assert.ok(resting.timer !== null);
  assert.equal(holdStillValid(hold, resting, false), false);
});

/** The plank with two sets and its first set waiting for side 2. */
function waitingOnFirstOfTwo() {
  const base = draftA("copenhagen_plank");
  const key = base.exercises.find((e) => e.exercise_id === "copenhagen_plank")!.key;
  const draft = applyDraftAction(base, { type: "add_set", exercise: key }, ctx());
  const plank = draft.exercises.find((e) => e.key === key)!;
  const waiting: HoldTimer = { ...waitingAfter(27), exercise_key: key, set_key: plank.sets[0].key };
  assert.equal(holdStillValid(waiting, draft, false), true);
  const act = (from: LocalDraft, ...actions: DraftAction[]) => actions.reduce((d, a) => applyDraftAction(d, a, ctx()), from);
  return { draft, plank, waiting, act, second: { exercise: key, set: plank.sets[plank.sets.length - 1].key } };
}

test("while side 2 waits, any rest that starts ends the hold, on the same exercise too (R1-3)", () => {
  const { draft, plank, waiting, act, second } = waitingOnFirstOfTwo();
  const typed: DraftAction = { type: "set_value", ...second, field: "duration", text: "20" };
  const check: DraftAction = { type: "toggle_done", ...second };
  const clear: DraftAction = { ...typed, text: "" };

  const paths: Record<string, LocalDraft> = {
    "checking another set": act(draft, typed, check),
    "filling in a checked set": act(draft, clear, check, typed),
    "a checked warm-up made a working set": act(draft, typed, { type: "toggle_warmup", ...second }, check, {
      type: "toggle_warmup",
      ...second,
    }),
  };
  for (const [path, next] of Object.entries(paths)) {
    assert.ok(next.timer !== null, path);
    assert.equal(holdStillValid(waiting, next, false), false, path);
    // The held row keeps its number, unchecked.
    assert.deepEqual(next.exercises.find((e) => e.key === plank.key)!.sets[0], plank.sets[0], path);
  }
  // Before the rest starts, the hold goes on.
  assert.equal(holdStillValid(waiting, act(draft, clear, check), false), true);
});

test("checking another exercise's last set starts no rest and leaves the hold alone", () => {
  const { draft, waiting, act } = waitingOnFirstOfTwo();
  const press = draft.exercises.find((e) => e.exercise_id === "incline_db_press")!;
  const last = { exercise: press.key, set: press.sets[0].key };
  const next = act(
    draft,
    ...press.sets.slice(1).map((s): DraftAction => ({ type: "remove_set", exercise: press.key, set: s.key })),
    { type: "set_value", ...last, field: "weight", text: "20" },
    { type: "set_value", ...last, field: "reps", text: "8" },
    { type: "toggle_done", ...last },
  );
  assert.equal(next.exercises.find((e) => e.key === press.key)!.sets[0].done, true);
  assert.equal(next.timer, null);
  assert.equal(holdStillValid(waiting, next, false), true);
});

test("hold_done writes the seconds over any number, checks the set and starts one rest", () => {
  const { draft, plank, act } = waitingOnFirstOfTwo();
  const [one, two] = plank.sets;
  const done = (set: string, seconds: number): DraftAction => ({ type: "hold_done", exercise: plank.key, set, seconds });
  const row = (d: LocalDraft, set: string) => d.exercises.find((e) => e.key === plank.key)!.sets.find((s) => s.key === set)!;

  for (const before of ["", "15", "junk"]) {
    const typed = act(draft, { type: "set_value", exercise: plank.key, set: one.key, field: "duration", text: before });
    const next = act(typed, done(one.key, 27));
    assert.deepEqual([row(next, one.key).duration, row(next, one.key).done], ["27", true], before);
    assert.equal(row(next, one.key).rest_pending, undefined);
    assert.deepEqual(next.timer, {
      ends_at: T0 + plank.rest_sec * 1000,
      duration_sec: plank.rest_sec,
      exercise_label: plank.label,
    });
    // A correction afterwards leaves the rest alone.
    const fixed = act(next, { type: "set_value", exercise: plank.key, set: one.key, field: "duration", text: "25" });
    assert.deepEqual(fixed.timer, next.timer);
  }

  // No rest after the exercise's last set.
  const both = act(draft, done(one.key, 27), { type: "timer_skip" }, done(two.key, 21));
  assert.deepEqual([row(both, two.key).done, both.timer], [true, null]);
  // A warm-up is checked and starts none.
  const warm = act(draft, { type: "toggle_warmup", exercise: plank.key, set: one.key }, done(one.key, 10));
  assert.deepEqual([row(warm, one.key).done, row(warm, one.key).duration, warm.timer], [true, "10", null]);
});

test("hold_done changes nothing on a checked, missing or untimed row, or with seconds a save would refuse", () => {
  const { draft, plank, act } = waitingOnFirstOfTwo();
  const set = plank.sets[0].key;
  const checked = act(draft, { type: "hold_done", exercise: plank.key, set, seconds: 20 });
  assert.equal(act(checked, { type: "hold_done", exercise: plank.key, set, seconds: 30 }), checked);
  const press = draft.exercises.find((e) => e.exercise_id === "incline_db_press")!;
  assert.equal(act(draft, { type: "hold_done", exercise: press.key, set: press.sets[0].key, seconds: 20 }), draft);
  assert.equal(act(draft, { type: "hold_done", exercise: plank.key, set: "gone", seconds: 20 }), draft);
  assert.equal(act(draft, { type: "hold_done", exercise: "gone", set, seconds: 20 }), draft);
  for (const seconds of [0, -1, 1.5, NaN, MAX_DURATION_SEC + 1]) {
    assert.equal(act(draft, { type: "hold_done", exercise: plank.key, set, seconds }), draft, String(seconds));
  }
});

test("hold_done takes the Undo of Replace along only for its own exercise", () => {
  const base = draftA("copenhagen_plank");
  const plank = base.exercises.find((e) => e.exercise_id === "copenhagen_plank")!;
  const press = base.exercises.find((e) => e.exercise_id === "incline_db_press")!;
  const replace = (key: string, id: string) =>
    applyDraftAction(base, { type: "replace_exercise", exercise: key, substitute: catalogueDefinition(id)!, previous: null }, ctx());
  const stop = (d: LocalDraft, key: string) => {
    const set = d.exercises.find((e) => e.key === key)!.sets[0].key;
    return applyDraftAction(d, { type: "hold_done", exercise: key, set, seconds: 20 }, ctx());
  };
  const own = replace(plank.key, "adductor_squeeze");
  assert.ok(own.replaced);
  assert.equal(stop(own, own.replaced.key).replaced, undefined);
  const other = replace(press.key, "treadmill");
  assert.ok(other.replaced);
  const next = stop(other, plank.key);
  assert.equal(next.exercises.find((e) => e.key === plank.key)!.sets[0].done, true);
  assert.deepEqual(next.replaced, other.replaced);
});

test("holdVibration marks a side's start and, longer, its zero", () => {
  assert.equal(holdVibration("prep"), null);
  assert.equal(holdVibration("waiting"), null);
  assert.equal(holdVibration("interrupted"), null);
  assert.equal(holdVibration("countdown"), 200);
  assert.deepEqual(holdVibration("overtime"), [200, 100, 200]);
});
