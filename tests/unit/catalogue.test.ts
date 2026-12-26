import assert from "node:assert/strict";
import { test } from "node:test";
import { CATALOGUE, countsTowardRecords, exerciseLabel, MUSCLE_GROUPS } from "../../src/domain/catalogue.ts";
import { exerciseIcon, ICONS } from "../../src/domain/exercise-icons.ts";
import { ROUTINES } from "../../src/domain/routines.ts";
import { STRONG_LABELS } from "../../src/import/strong.ts";

test("every routine and import mapping names a catalogue exercise", () => {
  for (const routine of Object.values(ROUTINES)) {
    for (const slot of routine.slots) {
      for (const id of slot.exercise_ids) {
        const entry = CATALOGUE.get(id);
        assert.ok(entry, `${routine.key} ${slot.slot}: ${id}`);
        assert.ok(!entry.historical, `${id} is historical`);
      }
    }
  }
  for (const [label, mapping] of Object.entries(STRONG_LABELS)) {
    assert.ok(CATALOGUE.get(mapping.exercise_id), label);
  }
});

test("each preset has 14 main working sets and the §5 rest times", () => {
  for (const routine of Object.values(ROUTINES)) {
    const main = routine.slots.filter((slot) => slot.kind === "main");
    assert.equal(main.length, 6);
    assert.equal(main.reduce((sum, slot) => sum + slot.sets, 0), 14);
    for (const slot of main) {
      assert.equal(slot.rest_sec, Number(slot.slot) <= 2 ? 150 : 90, `${routine.key} ${slot.slot}`);
    }
    assert.equal(routine.slots.length, 7, "one supplemental movement");
  }
});

test("routines hold no loads", () => {
  for (const routine of Object.values(ROUTINES)) {
    for (const slot of routine.slots) {
      const keys = ["exercise_ids", "kind", "rest_sec", "sets", "slot", "target"];
      // A slot with variants names its choice, and only that.
      if (slot.exercise_ids.length > 1) keys.unshift("choice");
      assert.deepEqual(Object.keys(slot).sort(), keys);
      if (slot.choice) assert.deepEqual(Object.keys(slot.choice).filter((key) => key !== "ask_first"), ["label"]);
      assert.ok(slot.target);
      assert.deepEqual(Object.keys(slot.target).sort(), ["max", "min", "unit"]);
    }
  }
});

test("variants that might differ have their own IDs", () => {
  const pairs = [
    ["chest_dip_machine", "chest_dip_bw"],
    ["chest_dip_bw", "chest_dip_unconfirmed"],
    ["standing_calf_raise", "leg_press_calf_raise"],
    ["seated_db_overhead_press", "db_overhead_press"],
  ];
  for (const [a, b] of pairs) {
    assert.ok(CATALOGUE.get(a) && CATALOGUE.get(b) && a !== b);
  }
  assert.equal(CATALOGUE.get("chest_dip_machine")?.metric_type, "weight_reps");
  assert.equal(CATALOGUE.get("chest_dip_bw")?.metric_type, "bw_plus");
  assert.equal(CATALOGUE.get("chest_dip_unconfirmed")?.historical, true);
  assert.equal(CATALOGUE.get("chest_dip_unconfirmed")?.label, "Chest dip (historical)");
  for (const entry of CATALOGUE.values()) {
    assert.doesNotMatch(entry.label, /unconfirmed/i, entry.id);
  }
  assert.equal(exerciseLabel("chest_dip_unconfirmed", "Chest dip (unconfirmed)"), "Chest dip (historical)");
  assert.equal(exerciseLabel("custom:reps:hipthrust", "Hip thrust"), "Hip thrust");
  assert.equal(STRONG_LABELS["Triceps Extension"]?.exercise_id, "triceps_extension");
  assert.equal(STRONG_LABELS["Triceps Extension (Machine)"]?.exercise_id, "triceps_extension");
  assert.equal(STRONG_LABELS["Chest Dip"]?.exercise_id, "chest_dip_unconfirmed");
});

test("timed variants carry a timing convention and their own unit label", () => {
  const timed = [...CATALOGUE.values()].filter((entry) => entry.metric_type === "duration");
  assert.ok(timed.length >= 3);
  for (const entry of timed) {
    assert.ok(entry.metric_type === "duration" && (entry.timing === "per_side" || entry.timing === "single"));
    assert.equal(entry.unit_label, entry.timing === "per_side" ? "s per side" : "s");
  }
});

test("the timed treadmill entry stays out of records; unknown IDs count", () => {
  assert.equal(countsTowardRecords("treadmill"), false);
  assert.equal(countsTowardRecords("pull_up"), true);
  assert.equal(countsTowardRecords("strong:mystery_move"), true);
});

test("every catalogue exercise has its own icon; others fall back by metric", () => {
  for (const entry of CATALOGUE.values()) {
    const icon = exerciseIcon(entry.id, entry.metric_type);
    assert.ok(icon !== "dumbbell" && icon !== "stopwatch", `${entry.id} has no icon of its own`);
    assert.ok(ICONS[icon], entry.id);
  }
  assert.equal(exerciseIcon("custom:reps:hipthrust", "weight_reps"), "dumbbell");
  assert.equal(exerciseIcon("custom:bw:muscleup", "bw_plus"), "dumbbell");
  assert.equal(exerciseIcon("custom:hold:deadhang", "duration"), "stopwatch");
  assert.equal(exerciseIcon("constructor", "weight_reps"), "dumbbell");
});

test("#32: Workout A slot 6 uses leg_press_calf_raise while seated_calf_raise stays loggable", () => {
  const slot6 = ROUTINES.A.slots.find((slot) => slot.slot === "6");
  assert.ok(slot6);
  assert.deepEqual(slot6.exercise_ids, ["leg_press_calf_raise"]);
  assert.equal(slot6.sets, 2);
  assert.deepEqual(slot6.target, { min: 12, max: 15, unit: "reps" });
  assert.equal(slot6.rest_sec, 90);
  assert.equal(exerciseIcon("leg_press_calf_raise", "weight_reps"), "leg_press_calf");

  const seated = CATALOGUE.get("seated_calf_raise");
  assert.ok(seated && !seated.historical);
  assert.equal(exerciseIcon("seated_calf_raise", "weight_reps"), "seated_calf");
});

test("#36: every catalogue strength entry carries a valid muscle_group; only treadmill is excluded", () => {
  const validGroups = new Set<string>(MUSCLE_GROUPS);
  const nonRecordIds: string[] = [];
  for (const entry of CATALOGUE.values()) {
    if (entry.in_records) {
      assert.ok(
        entry.muscle_group && validGroups.has(entry.muscle_group),
        `${entry.id} must have a valid muscle_group`,
      );
    } else {
      nonRecordIds.push(entry.id);
      assert.equal(entry.muscle_group, undefined, `${entry.id} must not have a strength muscle_group`);
    }
  }
  assert.deepEqual(nonRecordIds, ["treadmill"]);
  assert.equal(CATALOGUE.get("treadmill")?.muscle_group, undefined);
  assert.equal(CATALOGUE.get("chest_dip_unconfirmed")?.muscle_group, "Chest");
  assert.equal(CATALOGUE.get("copenhagen_plank")?.muscle_group, "Core");
  assert.equal(CATALOGUE.get("adductor_squeeze")?.muscle_group, "Core");
});

test("#41: every catalogue strength entry carries its Decision 6b-A progression_step; treadmill has none", () => {
  const expected: Record<string, number> = {
    incline_db_press: 2,
    seated_db_overhead_press: 2,
    db_overhead_press: 2,
    db_lateral_raise: 1,
    db_bicep_curl: 1,
    leg_press: 5,
    pull_up: 2.5,
    seated_leg_curl: 2.5,
    triceps_extension: 2.5,
    seated_calf_raise: 2.5,
    seated_machine_row: 2.5,
    chest_dip_machine: 2.5,
    chest_dip_bw: 2.5,
    standing_calf_raise: 2.5,
    leg_press_calf_raise: 2.5,
    weighted_decline_crunch: 2.5,
    chest_dip_unconfirmed: 2.5,
    copenhagen_plank: 5,
    adductor_squeeze: 5,
  };
  for (const entry of CATALOGUE.values()) {
    if (entry.in_records) {
      assert.equal(entry.progression_step, expected[entry.id], `${entry.id} progression_step`);
    } else {
      assert.equal(entry.progression_step, undefined, `${entry.id} must not have progression_step`);
    }
  }
  assert.equal(Object.keys(expected).length, [...CATALOGUE.values()].filter((e) => e.in_records).length);
});
