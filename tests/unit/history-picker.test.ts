// Wave 2 Slice 3 (#21) unit tests: History's exercise picker groups. Invented
// data only.

import assert from "node:assert/strict";
import { test } from "node:test";
import { groupLoggedExercises, loggedExercises } from "../../src/domain/lift-graph.ts";
import { ROUTINES } from "../../src/domain/routines.ts";
import { historyHref } from "../../src/lib/history-navigation.ts";
import { hold, lift, sets, timed, workout } from "./helpers.ts";

const one = (...ids: string[]) =>
  workout("2026-03-02T17:00:00Z", ids.map((id) => lift(id, sets(20, 10))), "custom");

/** Groups as `[label, ids]`. */
function ids(groups: ReturnType<typeof groupLoggedExercises>): [string, string[]][] {
  return groups.map((group) => [group.label, group.options.map((option) => option.id)]);
}

const entry = (id: string, label: string, unit_label = "kg") => ({ id, label, unit_label });

test("#21: logged exercises group by routine in slot and variant order, whatever order they were logged in", () => {
  const history = [
    one("weighted_decline_crunch", "chest_dip_bw", "chest_dip_machine", "seated_machine_row", "standing_calf_raise"),
    one("leg_press_calf_raise", "pull_up", "incline_db_press"),
    workout("2026-03-04T17:00:00Z", [timed("adductor_squeeze", [hold(20)]), timed("copenhagen_plank", [hold(20)])], "A"),
    one("treadmill", "seated_calf_raise", "strong:Zercher Squat", "custom:reps:hipthrust"),
  ];
  assert.deepEqual(ids(groupLoggedExercises(loggedExercises(history))), [
    ["Workout A", ["incline_db_press", "pull_up", "copenhagen_plank", "adductor_squeeze"]],
    [
      "Workout B",
      ["seated_machine_row", "chest_dip_machine", "chest_dip_bw", "standing_calf_raise", "weighted_decline_crunch"],
    ],
    ["Workout A & B", ["leg_press_calf_raise"]],
    ["Other", ["custom:reps:hipthrust", "seated_calf_raise", "strong:Zercher Squat", "treadmill"]],
  ]);
});

test("#21: every exercise a preset can hold is current, and each logged exercise is listed exactly once", () => {
  const current = [...new Set([...ROUTINES.A.slots, ...ROUTINES.B.slots].flatMap((slot) => slot.exercise_ids))];
  const logged = loggedExercises([one(...current, "seated_calf_raise")]);
  const groups = groupLoggedExercises(logged);
  const listed = groups.flatMap((group) => group.options.map((option) => option.id));
  assert.deepEqual([...listed].sort(), logged.map((exercise) => exercise.id).sort());
  assert.deepEqual(ids(groups).at(-1), ["Other", ["seated_calf_raise"]]);
});

test("#21: groups without a logged exercise are left out, and unlogged routine exercises never show", () => {
  assert.deepEqual(groupLoggedExercises([]), []);
  assert.deepEqual(groupLoggedExercises([entry("leg_press_calf_raise", "Leg-press calf raise")]), [
    { label: "Workout A & B", options: [{ id: "leg_press_calf_raise", label: "Leg-press calf raise" }] },
  ]);
  assert.deepEqual(ids(groupLoggedExercises([entry("custom:reps:row", "Row")])), [["Other", ["custom:reps:row"]]]);
});

test("#21: a label shared across groups shows its unit in each; a unique one doesn't", () => {
  const groups = groupLoggedExercises([
    entry("pull_up", "Pull-up", "kg added"),
    entry("strong:Pull-up", "Pull-up", "kg"),
    entry("leg_press", "Leg press"),
  ]);
  assert.deepEqual(groups, [
    { label: "Workout A", options: [{ id: "pull_up", label: "Pull-up (kg added)" }] },
    { label: "Workout B", options: [{ id: "leg_press", label: "Leg press" }] },
    { label: "Other", options: [{ id: "strong:Pull-up", label: "Pull-up (kg)" }] },
  ]);
});

test("#21: Other sorts by name, then ID, without relying on the caller's order", () => {
  const groups = groupLoggedExercises([
    entry("custom:reps:zercher", "Zercher"),
    entry("strong:Curl", "Curl", "kg"),
    entry("custom:bw:curl", "Curl", "kg added"),
    entry("custom:reps:abwheel", "ab wheel"),
  ]);
  assert.deepEqual(
    groups[0].options.map((option) => option.label),
    ["ab wheel", "Curl (kg added)", "Curl (kg)", "Zercher"],
  );
});

test("#21, #33: minimal slot shapes work for 1, 2 (default & renamed), and 3+ routines", () => {
  const twoDefault = [
    { title: "Workout A", slots: [{ exercise_ids: ["y", "x"] }, { exercise_ids: ["both"] }, { exercise_ids: ["y"] }] },
    { title: "Workout B", slots: [{ exercise_ids: ["both", "z"] }] },
  ];
  const exercises = ["both", "pull_up", "x", "y", "z"].map((id) => entry(id, id.toUpperCase()));
  assert.deepEqual(ids(groupLoggedExercises(exercises, twoDefault)), [
    ["Workout A", ["y", "x"]],
    ["Workout B", ["z"]],
    ["Workout A & B", ["both"]],
    ["Other", ["pull_up"]],
  ]);

  const twoRenamed = [
    { title: "Upper", slots: [{ exercise_ids: ["x", "both"] }] },
    { title: "Lower", slots: [{ exercise_ids: ["both", "z"] }] },
  ];
  assert.deepEqual(ids(groupLoggedExercises(exercises, twoRenamed)), [
    ["Upper", ["x"]],
    ["Lower", ["z"]],
    ["Shared across routines", ["both"]],
    ["Other", ["pull_up", "y"]],
  ]);

  const three = [
    { title: "Workout A", slots: [{ exercise_ids: ["x", "both"] }] },
    { title: "Workout B", slots: [{ exercise_ids: ["y", "both"] }] },
    { title: "Workout C", slots: [{ exercise_ids: ["z", "y"] }] },
  ];
  assert.deepEqual(ids(groupLoggedExercises(exercises, three)), [
    ["Workout A", ["x"]],
    ["Workout C", ["z"]],
    ["Shared across routines", ["both", "y"]],
    ["Other", ["pull_up"]],
  ]);

  const oneRoutine = [{ title: "Full Body", slots: [{ exercise_ids: ["x", "z"] }] }];
  assert.deepEqual(ids(groupLoggedExercises(exercises, oneRoutine)), [
    ["Full Body", ["x", "z"]],
    ["Other", ["both", "pull_up", "y"]],
  ]);
});

test("#21: a choice's URL holds only that exercise; All workouts resets it", () => {
  assert.equal(historyHref({ exercise: "strong:Row & Hold #2" }), "/history?exercise=strong%3ARow+%26+Hold+%232#history");
  assert.equal(historyHref({ exercise: "" }), "/history#history");
});
