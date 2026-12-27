// Wave 4 Slice 2b (#33 part 2, W4-9 & W4-10, Decision 8A as amended in Rev 4)
// unit tests: pure additive template diff, deterministic addition placement,
// no reorder prompts/changes, multi-variant & substitute_for rules, caps,
// resolveTemplatePrompt gating, and savedHref/parseSavedRev/stripSavedParam.
// Invented data only.

import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_REST_SEC, DEFAULT_ROUTINES, type Routine } from "../../src/domain/routines.ts";
import { diffWorkoutAgainstTemplate } from "../../src/domain/template-diff.ts";
import type { ExerciseEntry, HomeWorkoutSummary } from "../../src/domain/types.ts";
import {
  MAX_ROUTINE_SLOTS,
  MAX_SLOT_SETS,
  validateRoutine,
} from "../../src/domain/validate-routine.ts";
import { parseSavedRev, savedHref, stripSavedParam } from "../../src/lib/history-navigation.ts";
import { resolveTemplatePrompt, type RoutinesRead } from "../../src/lib/routines.ts";
import { hold, lift, sets, timed, warmup } from "./helpers.ts";

function presetSummary(
  exercises: ExerciseEntry[],
  routineKey = "A",
  id = "11111111-1111-4111-8111-000000000001",
): HomeWorkoutSummary {
  return {
    id,
    started_at: "2026-03-10T17:00:00.000Z",
    title: "Workout A",
    ended_at: "2026-03-10T17:45:00.000Z",
    source: "preset",
    routine_key: routineKey,
    exercises,
  };
}

function defaultAExercises(): ExerciseEntry[] {
  return [
    lift("incline_db_press", sets(20, 10, 9, 8)),
    lift("pull_up", sets(0, 10, 9, 8), "bw_plus"),
    lift("seated_leg_curl", sets(45, 12, 11)),
    lift("db_lateral_raise", sets(8, 14, 13)),
    lift("triceps_extension", sets(30, 12, 12)),
    lift("leg_press_calf_raise", sets(90, 14, 13)),
    timed("copenhagen_plank", [hold(20)]),
  ];
}

function defaultBExercises(): ExerciseEntry[] {
  return [
    lift("seated_machine_row", sets(55, 10, 9, 8)),
    lift("chest_dip_bw", sets(5, 12, 11, 10), "bw_plus"),
    lift("leg_press", sets(120, 12, 12)),
    lift("seated_db_overhead_press", sets(16, 10, 9)),
    lift("db_bicep_curl", sets(12, 12, 11)),
    lift("standing_calf_raise", sets(60, 14, 13)),
    lift("weighted_decline_crunch", sets(10, 14, 13)),
  ];
}

// ---------------------------------------------------------------------------
// Silent cases (must return null)

test("#33 2b: unchanged preset, load/rep changes, warm-ups, skipped slots, fewer sets, and variant switches stay silent", () => {
  // Exact match on A and B.
  assert.equal(diffWorkoutAgainstTemplate(presetSummary(defaultAExercises(), "A"), DEFAULT_ROUTINES.A), null);
  assert.equal(diffWorkoutAgainstTemplate(presetSummary(defaultBExercises(), "B"), DEFAULT_ROUTINES.B), null);

  // Heavy load & rep changes (ADR-007 D2).
  assert.equal(
    diffWorkoutAgainstTemplate(
      presetSummary([lift("incline_db_press", sets(32.5, 15, 14, 12))], "A"),
      DEFAULT_ROUTINES.A,
    ),
    null,
  );

  // Warm-ups added or warm-up-only exercise ignored (does not count as extra set or added exercise).
  assert.equal(
    diffWorkoutAgainstTemplate(
      presetSummary(
        [
          lift("incline_db_press", [warmup(10, 12), warmup(15, 6), ...sets(20, 10, 9, 8)]),
          lift("db_bicep_curl", [warmup(6, 10)]), // not in A, but 0 working sets -> ignored
        ],
        "A",
      ),
      DEFAULT_ROUTINES.A,
    ),
    null,
  );

  // Skipped non-optional slots & fewer working sets (Decision 8A: never prompts).
  assert.equal(
    diffWorkoutAgainstTemplate(
      presetSummary([lift("incline_db_press", sets(20, 10))], "A"),
      DEFAULT_ROUTINES.A,
    ),
    null,
  );

  // Optional slot skipped on B.
  assert.equal(
    diffWorkoutAgainstTemplate(
      presetSummary(defaultBExercises().slice(0, -1), "B"),
      DEFAULT_ROUTINES.B,
    ),
    null,
  );

  // Variant switched in multi-variant slot (B dip machine -> BW, A finisher Copenhagen -> Adductor squeeze).
  assert.equal(
    diffWorkoutAgainstTemplate(
      presetSummary(
        [
          ...defaultAExercises().slice(0, -1),
          {
            exercise_id: "adductor_squeeze",
            label: "Adductor squeeze",
            metric_type: "duration",
            timing: "single",
            sets: [hold(20)],
          },
        ],
        "A",
      ),
      DEFAULT_ROUTINES.A,
    ),
    null,
  );
  assert.equal(
    diffWorkoutAgainstTemplate(
      presetSummary([lift("chest_dip_machine", sets(45, 12, 11, 10))], "B"),
      DEFAULT_ROUTINES.B,
    ),
    null,
  );
});

test("#33 2b R1-2: two variants of the same slot in one session neither add an exercise nor inflate slot sets", () => {
  const workoutA = presetSummary(
    [
      ...defaultAExercises(),
      {
        exercise_id: "adductor_squeeze",
        label: "Adductor squeeze",
        metric_type: "duration",
        timing: "single",
        sets: [hold(20), hold(20)],
      },
    ],
    "A",
  );
  assert.equal(diffWorkoutAgainstTemplate(workoutA, DEFAULT_ROUTINES.A), null);

  // Same for Workout B doing both dip variants (3 sets each = 6 total, slot is 3 sets).
  const workoutB = presetSummary(
    [
      lift("seated_machine_row", sets(55, 10, 9, 8)),
      lift("chest_dip_machine", sets(45, 12, 11, 10)),
      lift("chest_dip_bw", sets(0, 10, 9, 8), "bw_plus"),
    ],
    "B",
  );
  assert.equal(diffWorkoutAgainstTemplate(workoutB, DEFAULT_ROUTINES.B), null);
});

test("#33 2b: one-off substitute_for swap stays silent alone, updates sets only when sets grew, and ignores unknown slots", () => {
  // Alone with same set count -> silent.
  const swapOnly = presetSummary(
    [
      lift("incline_db_press", sets(20, 10, 9, 8)),
      { ...lift("seated_machine_row", sets(55, 10, 9, 8)), substitute_for: "pull_up" },
    ],
    "A",
  );
  assert.equal(diffWorkoutAgainstTemplate(swapOnly, DEFAULT_ROUTINES.A), null);

  // Combined with more sets -> updates pull_up slot sets only, never replaces pull_up or adds seated_machine_row.
  const swapMoreSets = presetSummary(
    [
      lift("incline_db_press", sets(20, 10, 9, 8)),
      { ...lift("seated_machine_row", sets(55, 10, 9, 8, 8)), substitute_for: "pull_up" },
    ],
    "A",
  );
  const diff = diffWorkoutAgainstTemplate(swapMoreSets, DEFAULT_ROUTINES.A);
  assert.ok(diff);
  assert.deepEqual(diff.summary, ["Pull-up 3 → 4 sets"]);
  assert.deepEqual(validateRoutine(diff.nextTemplate), []);
  assert.equal(diff.nextTemplate.slots.length, DEFAULT_ROUTINES.A.slots.length);
  assert.deepEqual(diff.nextTemplate.slots[1].exercise_ids, ["pull_up"]);
  assert.equal(diff.nextTemplate.slots[1].sets, 4);
  assert.deepEqual(diff.nextTemplate.slots[1].target, DEFAULT_ROUTINES.A.slots[1].target);
  assert.equal(diff.nextTemplate.slots[1].rest_sec, DEFAULT_ROUTINES.A.slots[1].rest_sec);

  // One-off swap referencing a slot no longer in the template (e.g. R2-N2 edge case) never adds the substitute.
  const orphanSwap = presetSummary(
    [{ ...lift("db_bicep_curl", sets(12, 10, 10)), substitute_for: "leg_press" }],
    "A",
  );
  assert.equal(diffWorkoutAgainstTemplate(orphanSwap, DEFAULT_ROUTINES.A), null);
});

// ---------------------------------------------------------------------------
// Amended Decision 8A (Rev 4): reordered slots never prompt and never alter template order

test("#33 2b Rev 4: reordered slots stay silent alone, and keep template order when combined with sets or additions", () => {
  // Reordered alone -> null.
  const reversedA = presetSummary([...defaultAExercises()].reverse(), "A");
  assert.equal(diffWorkoutAgainstTemplate(reversedA, DEFAULT_ROUTINES.A), null);

  const partialSwap = presetSummary(
    [
      lift("seated_leg_curl", sets(45, 12, 11)),
      lift("incline_db_press", sets(20, 10, 9, 8)),
    ],
    "A",
  );
  assert.equal(diffWorkoutAgainstTemplate(partialSwap, DEFAULT_ROUTINES.A), null);

  // Reordered + more working sets -> offers set increase ONLY, template order unchanged.
  const swapWithMoreSets = presetSummary(
    [
      lift("seated_leg_curl", sets(45, 12, 11, 10)),
      lift("incline_db_press", sets(20, 10, 9, 8)),
    ],
    "A",
  );
  const setsDiff = diffWorkoutAgainstTemplate(swapWithMoreSets, DEFAULT_ROUTINES.A);
  assert.ok(setsDiff);
  assert.deepEqual(setsDiff.summary, ["Seated leg curl 2 → 3 sets"]);
  assert.deepEqual(
    setsDiff.nextTemplate.slots.map((slot) => slot.slot),
    DEFAULT_ROUTINES.A.slots.map((slot) => slot.slot),
  );
  assert.equal(setsDiff.nextTemplate.slots[2].sets, 3);

  // Reordered + added exercise -> offers addition ONLY, existing slots keep template order,
  // addition placed directly after the matched slot logged immediately before it.
  const swapWithAddition = presetSummary(
    [
      lift("seated_leg_curl", sets(45, 12, 11)), // template index 2
      lift("db_bicep_curl", sets(12, 10, 10)), // logged right after seated_leg_curl
      lift("incline_db_press", sets(20, 10, 9, 8)), // template index 0
    ],
    "A",
  );
  const addDiff = diffWorkoutAgainstTemplate(swapWithAddition, DEFAULT_ROUTINES.A);
  assert.ok(addDiff);
  assert.deepEqual(addDiff.summary, ["+DB bicep curl (2 sets)"]);
  assert.deepEqual(validateRoutine(addDiff.nextTemplate), []);
  // Existing slots stay [1, 2, 3, 4, 5, 6, finisher]; addition sits directly after slot "3" (seated_leg_curl).
  assert.deepEqual(
    addDiff.nextTemplate.slots.map((slot) => slot.exercise_ids[0]),
    [
      "incline_db_press",
      "pull_up",
      "seated_leg_curl",
      "db_bicep_curl",
      "db_lateral_raise",
      "triceps_extension",
      "leg_press_calf_raise",
      "copenhagen_plank",
    ],
  );
});

// ---------------------------------------------------------------------------
// Additions, set increases, repeats, and caps

test("#33 2b: added catalogue & custom exercises use deterministic placement (start, middle, end) and unique slot keys", () => {
  const customHip: ExerciseEntry = {
    exercise_id: "custom:reps:hipthrust",
    label: "Hip thrust",
    metric_type: "weight_reps",
    sets: sets(80, 10, 10, 10),
  };
  const customHold: ExerciseEntry = {
    exercise_id: "custom:hold_side:sideplank",
    label: "Side plank",
    metric_type: "duration",
    timing: "per_side",
    sets: [hold(30)],
  };

  // Start (two consecutive before any matched slot), mid-workout (after slot 1), and end (after slot 6, before finisher).
  const workoutA = presetSummary(
    [
      lift("leg_press", sets(100, 12, 12)),
      customHold,
      lift("incline_db_press", sets(20, 10, 9, 8, 8)), // 3 -> 4 sets
      customHip,
      lift("leg_press_calf_raise", sets(90, 14, 13)),
      lift("db_bicep_curl", sets(12, 12)),
    ],
    "A",
  );
  const diff = diffWorkoutAgainstTemplate(workoutA, DEFAULT_ROUTINES.A);
  assert.ok(diff);
  assert.deepEqual(validateRoutine(diff.nextTemplate), []);
  assert.deepEqual(diff.summary, [
    "Incline DB press 3 → 4 sets",
    "+Leg press (2 sets)",
    "+Side plank (1 set)",
    "+Hip thrust (3 sets)",
    "+DB bicep curl (1 set)",
  ]);
  assert.deepEqual(
    diff.nextTemplate.slots.map((slot) => [slot.slot, slot.exercise_ids[0], slot.sets]),
    [
      ["slot-1", "leg_press", 2],
      ["slot-2", "custom:hold_side:sideplank", 1],
      ["1", "incline_db_press", 4],
      ["slot-3", "custom:reps:hipthrust", 3],
      ["2", "pull_up", 3],
      ["3", "seated_leg_curl", 2],
      ["4", "db_lateral_raise", 2],
      ["5", "triceps_extension", 2],
      ["6", "leg_press_calf_raise", 2],
      ["slot-4", "db_bicep_curl", 1],
      ["finisher", "copenhagen_plank", 1],
    ],
  );
  // Catalogue addition omits custom_exercises; custom additions embed definitions and use DEFAULT_REST_SEC + null target.
  const legPressSlot = diff.nextTemplate.slots[0];
  assert.equal(legPressSlot.custom_exercises, undefined);
  assert.equal(legPressSlot.kind, "main");
  assert.equal(legPressSlot.target, null);
  assert.equal(legPressSlot.rest_sec, DEFAULT_REST_SEC);

  const sidePlankSlot = diff.nextTemplate.slots[1];
  assert.deepEqual(sidePlankSlot.custom_exercises, {
    "custom:hold_side:sideplank": {
      id: "custom:hold_side:sideplank",
      label: "Side plank",
      unit_label: "s per side",
      metric_type: "duration",
      timing: "per_side",
    },
  });
  const hipSlot = diff.nextTemplate.slots[3];
  assert.deepEqual(hipSlot.custom_exercises, {
    "custom:reps:hipthrust": {
      id: "custom:reps:hipthrust",
      label: "Hip thrust",
      unit_label: "kg",
      metric_type: "weight_reps",
    },
  });
});

test("#33 2b: multi-variant slot set increase preserves all variants, choice, target, and rest_sec", () => {
  const workoutB = presetSummary(
    [lift("chest_dip_bw", sets(5, 10, 10, 9, 8), "bw_plus")],
    "B",
  );
  const diff = diffWorkoutAgainstTemplate(workoutB, DEFAULT_ROUTINES.B);
  assert.ok(diff);
  assert.deepEqual(diff.summary, ["Dip 3 → 4 sets"]);
  assert.deepEqual(validateRoutine(diff.nextTemplate), []);
  const dipSlot = diff.nextTemplate.slots[1];
  assert.deepEqual(dipSlot, { ...DEFAULT_ROUTINES.B.slots[1], sets: 4 });
});

test("#33 2b S2b-R1-1: repeated variant sums working sets across Replace + direct entry in both orders while distinct variants stay silent", () => {
  const replacedBw3: ExerciseEntry = {
    ...lift("chest_dip_bw", sets(0, 10, 9, 8), "bw_plus"),
    substitute_for: "chest_dip_machine",
  };
  const directBw1: ExerciseEntry = lift("chest_dip_bw", sets(0, 8), "bw_plus");
  const directMachine1: ExerciseEntry = lift("chest_dip_machine", sets(45, 10));

  // Both entry orders: Replace first then direct add, and direct add first then Replace.
  for (const [label, dipEntries] of [
    ["replace-then-direct", [replacedBw3, directBw1]],
    ["direct-then-replace", [directBw1, replacedBw3]],
  ] as const) {
    const workoutB = presetSummary(
      [lift("seated_machine_row", sets(55, 10, 9, 8)), ...dipEntries],
      "B",
    );
    const diff = diffWorkoutAgainstTemplate(workoutB, DEFAULT_ROUTINES.B);
    assert.ok(diff, `${label}: expected Dip set increase prompt`);
    assert.deepEqual(diff.summary, ["Dip 3 → 4 sets"], label);
    assert.deepEqual(validateRoutine(diff.nextTemplate), [], label);
    // Existing slot order and all Dip slot metadata stay intact.
    assert.deepEqual(
      diff.nextTemplate.slots.map((slot) => slot.slot),
      DEFAULT_ROUTINES.B.slots.map((slot) => slot.slot),
      label,
    );
    assert.deepEqual(
      diff.nextTemplate.slots[1],
      { ...DEFAULT_ROUTINES.B.slots[1], sets: 4 },
      label,
    );
  }

  // Distinct second variant stays silent in both orders (whether replaced or direct).
  for (const [label, dipEntries] of [
    ["replace-bw-then-direct-machine", [replacedBw3, directMachine1]],
    ["direct-machine-then-replace-bw", [directMachine1, replacedBw3]],
  ] as const) {
    const workoutB = presetSummary(
      [lift("seated_machine_row", sets(55, 10, 9, 8)), ...dipEntries],
      "B",
    );
    assert.equal(diffWorkoutAgainstTemplate(workoutB, DEFAULT_ROUTINES.B), null, label);
  }
});

test("#33 2b: repeated matched and added exercises sum working sets and respect 20-set & 30-slot caps", () => {
  // Repeated matched exercise sums across entries (2 + 2 = 4 > 3); repeated added sums into 1 slot (1 + 2 = 3).
  const repeated = presetSummary(
    [
      lift("incline_db_press", sets(20, 10, 9)),
      lift("db_bicep_curl", sets(12, 12)),
      lift("pull_up", sets(0, 8, 8, 8), "bw_plus"),
      lift("incline_db_press", sets(20, 8, 8)),
      lift("db_bicep_curl", sets(12, 10, 10)),
    ],
    "A",
  );
  const diff = diffWorkoutAgainstTemplate(repeated, DEFAULT_ROUTINES.A);
  assert.ok(diff);
  assert.deepEqual(validateRoutine(diff.nextTemplate), []);
  assert.deepEqual(diff.summary, ["Incline DB press 3 → 4 sets", "+DB bicep curl (3 sets)"]);
  assert.equal(diff.nextTemplate.slots.filter((s) => s.exercise_ids.includes("db_bicep_curl")).length, 1);
  assert.equal(diff.nextTemplate.slots.find((s) => s.exercise_ids.includes("db_bicep_curl"))?.sets, 3);

  // Set count caps at MAX_SLOT_SETS (20) and stays silent when already at 20.
  const cappedTemplate: Routine = {
    key: "r_cap",
    title: "Cap Test",
    position: 2,
    in_rotation: false,
    slots: [
      {
        slot: "slot-1",
        kind: "main",
        exercise_ids: ["leg_press"],
        sets: MAX_SLOT_SETS,
        target: null,
        rest_sec: 90,
      },
      {
        slot: "slot-2",
        kind: "main",
        exercise_ids: ["pull_up"],
        sets: 18,
        target: null,
        rest_sec: 90,
      },
    ],
  };
  assert.equal(
    diffWorkoutAgainstTemplate(
      presetSummary([lift("leg_press", Array.from({ length: 25 }, () => sets(100, 5)[0]))], "r_cap"),
      cappedTemplate,
    ),
    null,
  );
  const cappedBump = diffWorkoutAgainstTemplate(
    presetSummary([lift("pull_up", Array.from({ length: 24 }, () => sets(0, 5)[0]), "bw_plus")], "r_cap"),
    cappedTemplate,
  );
  assert.ok(cappedBump);
  assert.deepEqual(cappedBump.summary, ["Pull-up 18 → 20 sets"]);
  assert.equal(cappedBump.nextTemplate.slots[1].sets, MAX_SLOT_SETS);

  // Historical catalogue exercise cannot be added.
  assert.equal(
    diffWorkoutAgainstTemplate(
      presetSummary([lift("chest_dip_unconfirmed", sets(40, 10, 10))], "A"),
      DEFAULT_ROUTINES.A,
    ),
    null,
  );

  // 30-slot routine stays valid and drops additions beyond MAX_ROUTINE_SLOTS.
  const fullTemplate: Routine = {
    key: "r_full",
    title: "Full 30",
    position: 3,
    in_rotation: false,
    slots: Array.from({ length: MAX_ROUTINE_SLOTS }, (_, i) => ({
      slot: `slot-${i + 1}`,
      kind: "main" as const,
      exercise_ids: [`custom:reps:ex${i}`] as [string],
      custom_exercises: {
        [`custom:reps:ex${i}`]: {
          id: `custom:reps:ex${i}`,
          label: `Exercise ${i}`,
          unit_label: "kg",
          metric_type: "weight_reps" as const,
        },
      },
      sets: 2,
      target: null,
      rest_sec: 90,
    })),
  };
  assert.deepEqual(validateRoutine(fullTemplate), []);
  assert.equal(
    diffWorkoutAgainstTemplate(presetSummary([lift("leg_press", sets(100, 10))], "r_full"), fullTemplate),
    null,
  );
});

// ---------------------------------------------------------------------------
// resolveTemplatePrompt gating (W4-9, R1-1, R1-3)

test("#33 2b: resolveTemplatePrompt gates strictly on ok routine, matching rev, preset source, and additive diff", () => {
  const modifiedA = presetSummary(
    [...defaultAExercises(), lift("db_bicep_curl", sets(12, 10, 10))],
    "A",
    "w-a",
  );
  const customC: Routine = {
    key: "r_c0ffee01",
    title: "Workout C",
    position: 2,
    in_rotation: false,
    slots: [
      {
        slot: "slot-1",
        kind: "main",
        exercise_ids: ["leg_press"],
        sets: 3,
        target: { min: 10, max: 15, unit: "reps" },
        rest_sec: 120,
      },
    ],
  };
  const modifiedC = presetSummary(
    [lift("leg_press", sets(110, 12, 12, 12, 12))],
    customC.key,
    "w-c",
  );
  const customWorkout: HomeWorkoutSummary = {
    id: "w-custom",
    started_at: "2026-03-11T17:00:00.000Z",
    title: "Made up",
    ended_at: "2026-03-11T17:30:00.000Z",
    source: "custom",
    routine_key: null,
    exercises: [lift("leg_press", sets(110, 12, 12))],
  };
  const history = [modifiedA, modifiedC, customWorkout];

  const unseededOk: RoutinesRead = {
    status: "ok",
    seeded: false,
    items: [
      { status: "ok", routine: DEFAULT_ROUTINES.A, revision: 0 },
      { status: "ok", routine: DEFAULT_ROUTINES.B, revision: 0 },
    ],
  };
  const seededOk: RoutinesRead = {
    status: "ok",
    seeded: true,
    items: [
      { status: "ok", routine: DEFAULT_ROUTINES.A, revision: 2 },
      { status: "invalid", key: "B", title: "Broken B", position: 1, inRotation: true, revision: 1 },
      { status: "ok", routine: customC, revision: 1 },
    ],
  };
  const unsupported: RoutinesRead = {
    status: "unsupported",
    routines: [DEFAULT_ROUTINES.A, DEFAULT_ROUTINES.B],
    revisions: { A: 0, B: 0 },
  };
  const errored: RoutinesRead = { status: "error" };

  // Matches unseeded default at rev 0.
  const promptA0 = resolveTemplatePrompt(history, "w-a", 0, unseededOk);
  assert.ok(promptA0);
  assert.equal(promptA0.routineKey, "A");
  assert.equal(promptA0.title, "Workout A");
  assert.equal(promptA0.revision, 0);
  assert.deepEqual(promptA0.summary, ["+DB bicep curl (2 sets)"]);
  assert.deepEqual(promptA0.previousTemplate, DEFAULT_ROUTINES.A);

  // Matches custom non-rotating routine C at rev 1, preserving in_rotation: false.
  const promptC = resolveTemplatePrompt(history, "w-c", 1, seededOk);
  assert.ok(promptC);
  assert.equal(promptC.routineKey, customC.key);
  assert.equal(promptC.nextTemplate.in_rotation, false);
  assert.deepEqual(promptC.summary, ["Leg press 3 → 4 sets"]);

  // Revision mismatch -> null.
  assert.equal(resolveTemplatePrompt(history, "w-a", 1, seededOk), null);
  assert.equal(resolveTemplatePrompt(history, "w-a", 3, seededOk), null);
  // Missing rev -> null.
  assert.equal(resolveTemplatePrompt(history, "w-a", null, unseededOk), null);
  // Missing workout ID -> null.
  assert.equal(resolveTemplatePrompt(history, "missing", 0, unseededOk), null);
  // Custom workout -> null.
  assert.equal(resolveTemplatePrompt(history, "w-custom", 0, unseededOk), null);
  // Deleted routine -> null.
  assert.equal(resolveTemplatePrompt(history, "w-c", 1, unseededOk), null);
  // Invalid routine row -> null.
  const modifiedB = presetSummary([lift("leg_press", sets(120, 12, 12, 12))], "B", "w-b");
  assert.equal(resolveTemplatePrompt([modifiedB], "w-b", 1, seededOk), null);
  // Unsupported (pre-migration) and error -> null (R1-1).
  assert.equal(resolveTemplatePrompt(history, "w-a", 0, unsupported), null);
  assert.equal(resolveTemplatePrompt(history, "w-a", 0, errored), null);
});

// ---------------------------------------------------------------------------
// savedHref, parseSavedRev, stripSavedParam (W4-10)

test("#33 2b W4-10: savedHref carries rev for presets, parseSavedRev validates strictly, and stripSavedParam removes both", () => {
  assert.equal(savedHref("w-1"), "/?saved=w-1");
  assert.equal(savedHref("w-1", undefined), "/?saved=w-1");
  assert.equal(savedHref("w-1", 0), "/?saved=w-1&rev=0");
  assert.equal(savedHref("w-1", 4), "/?saved=w-1&rev=4");
  assert.equal(savedHref("w-1", Number.MAX_SAFE_INTEGER), `/?saved=w-1&rev=${Number.MAX_SAFE_INTEGER}`);
  assert.equal(savedHref("w-1", Number.MAX_SAFE_INTEGER + 1), "/?saved=w-1");
  assert.equal(savedHref("w-1", -1), "/?saved=w-1");
  assert.equal(savedHref("w-1", 1.5), "/?saved=w-1");
  assert.equal(savedHref("w-1", Number.NaN), "/?saved=w-1");

  assert.equal(parseSavedRev("0"), 0);
  assert.equal(parseSavedRev("7"), 7);
  assert.equal(parseSavedRev("123"), 123);
  assert.equal(parseSavedRev(String(Number.MAX_SAFE_INTEGER)), Number.MAX_SAFE_INTEGER);
  for (const bad of [undefined, "", "-1", "01", "1.5", "1a", " 1 ", String(Number.MAX_SAFE_INTEGER + 1), ["1", "2"]]) {
    assert.equal(parseSavedRev(bad), null, JSON.stringify(bad));
  }

  assert.equal(stripSavedParam("/", "?saved=w-1&rev=0", ""), "/");
  assert.equal(stripSavedParam("/", "?saved=w-1&rev=2", "#top"), "/#top");
  assert.equal(
    stripSavedParam("/", "?foo=a+b&saved=w-1&rev=3&bar=2", "#section"),
    "/?foo=a+b&bar=2#section",
  );
  assert.equal(stripSavedParam("/", "?rev=2", ""), "/");
  assert.equal(stripSavedParam("/", "?foo=1", "#top"), null);
  assert.equal(stripSavedParam("/", "", ""), null);
});
