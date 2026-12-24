// Hold timer domain tests (#48, W3-15, W3-16). Invented data only.

import assert from "node:assert/strict";
import { test } from "node:test";
import { applyDraftAction, createDraft, presetTemplate, type ActionContext, type LocalDraft } from "../../src/domain/draft.ts";
import { catalogueDefinition } from "../../src/domain/exercises.ts";
import {
  createHoldTimer,
  HOLD_PREP_SEC,
  HOLD_SWITCH_SEC,
  holdDuration,
  holdPhase,
  holdStillValid,
  holdVibration,
  isActiveHoldStage,
  isHoldButtonDisabled,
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

test("single hold phases follow fixed end instants: 5 s prep then hold then done", () => {
  const timer = createHoldTimer(
    {
      exercise_key: "e6",
      set_key: "e6s0",
      exercise_label: "Adductor squeeze",
      timing: "single",
      duration_sec: 20,
    },
    T0,
  );
  assert.equal(timer.stages.length, 2);
  assert.deepEqual(
    timer.stages.map((s) => [s.kind, s.duration_sec, s.ends_at - T0]),
    [
      ["prep", HOLD_PREP_SEC, 5_000],
      ["hold", 20, 25_000],
    ],
  );

  // Clock skew before start clamps remaining to stage duration.
  const before = holdPhase(timer, T0 - 2_000);
  assert.equal(before.status, "running");
  assert.equal(before.stage.kind, "prep");
  assert.equal(before.remaining_sec, 5);

  const atStart = holdPhase(timer, T0);
  assert.equal(atStart.status, "running");
  assert.equal(atStart.stage.kind, "prep");
  assert.equal(atStart.remaining_sec, 5);

  const prepLastMs = holdPhase(timer, T0 + 4_999);
  assert.equal(prepLastMs.status, "running");
  assert.equal(prepLastMs.stage.kind, "prep");
  assert.equal(prepLastMs.remaining_sec, 0.001);

  const holdStart = holdPhase(timer, T0 + 5_000);
  assert.equal(holdStart.status, "running");
  assert.equal(holdStart.stage.kind, "hold");
  assert.equal(holdStart.remaining_sec, 20);

  const holdLastMs = holdPhase(timer, T0 + 24_999);
  assert.equal(holdLastMs.status, "running");
  assert.equal(holdLastMs.stage.kind, "hold");
  assert.equal(holdLastMs.remaining_sec, 0.001);

  assert.deepEqual(holdPhase(timer, T0 + 25_000), { status: "done" });
  assert.deepEqual(holdPhase(timer, T0 + 60_000), { status: "done" });

  // Interrupted stays interrupted even past the original end instant.
  assert.deepEqual(holdPhase({ ...timer, interrupted: true }, T0 + 10_000), { status: "interrupted" });
  assert.deepEqual(holdPhase({ ...timer, interrupted: true }, T0 + 60_000), { status: "interrupted" });
});

test("per_side hold phases follow fixed end instants: 5 s prep, side 1, 10 s switch, side 2, done", () => {
  const timer = createHoldTimer(
    {
      exercise_key: "e6",
      set_key: "e6s0",
      exercise_label: "Copenhagen plank",
      timing: "per_side",
      duration_sec: 20,
    },
    T0,
  );
  assert.deepEqual(
    timer.stages.map((s) => [s.kind, s.duration_sec, s.ends_at - T0]),
    [
      ["prep", HOLD_PREP_SEC, 5_000],
      ["side_1", 20, 25_000],
      ["switch", HOLD_SWITCH_SEC, 35_000],
      ["side_2", 20, 55_000],
    ],
  );

  const checkpoints: Array<[number, string, number | null]> = [
    [0, "prep", 5],
    [4_999, "prep", 0.001],
    [5_000, "side_1", 20],
    [24_999, "side_1", 0.001],
    [25_000, "switch", 10],
    [34_999, "switch", 0.001],
    [35_000, "side_2", 20],
    [54_999, "side_2", 0.001],
    [55_000, "done", null],
  ];
  for (const [offset, expected, remaining] of checkpoints) {
    const phase = holdPhase(timer, T0 + offset);
    if (expected === "done") {
      assert.deepEqual(phase, { status: "done" }, `offset ${offset}`);
    } else {
      assert.equal(phase.status, "running", `offset ${offset}`);
      assert.equal(phase.stage.kind, expected, `offset ${offset}`);
      assert.equal(phase.remaining_sec, remaining, `offset ${offset}`);
    }
  }
});

test("holdStillValid ends the hold on lock, rest start, row removal, replace, or checking the row", () => {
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

test("holdVibration marks every change and completion, and active-stage helper distinguishes holds from pauses", () => {
  assert.equal(holdVibration("prep"), null);
  assert.ok(holdVibration("hold") !== null);
  assert.ok(holdVibration("side_1") !== null);
  assert.ok(holdVibration("switch") !== null);
  assert.ok(holdVibration("side_2") !== null);
  assert.ok(holdVibration("done") !== null);

  assert.equal(isActiveHoldStage("prep"), false);
  assert.equal(isActiveHoldStage("switch"), false);
  assert.equal(isActiveHoldStage("hold"), true);
  assert.equal(isActiveHoldStage("side_1"), true);
  assert.equal(isActiveHoldStage("side_2"), true);
});
