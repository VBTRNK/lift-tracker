import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyDraftAction,
  createDraft,
  presetTemplate,
  type LocalExercise,
  type LocalSet,
} from "../../src/domain/draft.ts";
import { previousFor, type PreviousPerformance } from "../../src/domain/previous.ts";
import { progressionCue, progressionStep } from "../../src/domain/progression.ts";
import { ROUTINES } from "../../src/domain/routines.ts";
import type { HomeWorkoutSummary, LoggedSet, TimingConvention } from "../../src/domain/types.ts";
import { MAX_DURATION_SEC, MAX_LOAD_KG } from "../../src/domain/validate.ts";

function setRow(overrides: Partial<LocalSet> = {}): LocalSet {
  return {
    key: "s1",
    is_warmup: false,
    done: false,
    weight: "20",
    reps: "10",
    duration: "",
    ...overrides,
  };
}

function loadExercise(
  overrides: Partial<Extract<LocalExercise, { metric_type: "weight_reps" | "bw_plus" }>> = {},
): Extract<LocalExercise, { metric_type: "weight_reps" | "bw_plus" }> {
  return {
    key: "e0",
    exercise_id: "incline_db_press",
    label: "Incline DB press",
    unit_label: "kg per hand",
    metric_type: "weight_reps",
    target: { min: 8, max: 10, unit: "reps" },
    rest_sec: 150,
    sets: [
      setRow({ key: "s1" }),
      setRow({ key: "s2" }),
      setRow({ key: "s3" }),
    ],
    ...overrides,
  };
}

function holdExercise(
  overrides: Partial<Extract<LocalExercise, { metric_type: "duration" }>> = {},
): Extract<LocalExercise, { metric_type: "duration" }> {
  const timing: TimingConvention = overrides.timing ?? "per_side";
  return {
    key: "e6",
    exercise_id: "copenhagen_plank",
    label: "Copenhagen plank",
    unit_label: timing === "per_side" ? "s per side" : "s",
    metric_type: "duration",
    timing,
    target: { min: 20, max: 30, unit: "seconds" },
    rest_sec: 60,
    sets: [
      setRow({ key: "s1", weight: "", reps: "", duration: "30" }),
      setRow({ key: "s2", weight: "", reps: "", duration: "30" }),
    ],
    ...overrides,
  };
}

function prev(sets: LoggedSet[]): PreviousPerformance {
  return {
    workout_id: "w-prev",
    started_at: "2026-12-20T10:00:00.000Z",
    sets,
  };
}

function loadSet(weight_kg: number | null, reps: number | null): LoggedSet {
  return { weight_kg, reps, duration_sec: null, is_warmup: false };
}

function holdSet(duration_sec: number | null): LoggedSet {
  return { weight_kg: null, reps: null, duration_sec, is_warmup: false };
}

test("weight_reps cues apply equipment-specific increments and comma decimals", () => {
  const hit3 = prev([loadSet(20, 10), loadSet(20, 10), loadSet(20, 10)]);
  assert.equal(progressionCue(true, loadExercise(), hit3), "Try 22 kg");

  // 1 kg dumbbell lifts
  assert.equal(
    progressionCue(
      true,
      loadExercise({
        exercise_id: "db_lateral_raise",
        label: "DB lateral raise",
        target: { min: 12, max: 15, unit: "reps" },
        sets: [
          setRow({ key: "s1", weight: "8", reps: "15" }),
          setRow({ key: "s2", weight: "8", reps: "15" }),
        ],
      }),
      prev([loadSet(8, 15), loadSet(8, 16)]),
    ),
    "Try 9 kg",
  );
  assert.equal(
    progressionCue(
      true,
      loadExercise({
        exercise_id: "db_bicep_curl",
        label: "DB bicep curl",
        target: { min: 10, max: 12, unit: "reps" },
        sets: [setRow({ key: "s1", weight: "12", reps: "12" })],
      }),
      prev([loadSet(12, 12)]),
    ),
    "Try 13 kg",
  );

  // 2 kg dumbbell overhead presses
  for (const id of ["seated_db_overhead_press", "db_overhead_press"]) {
    assert.equal(
      progressionCue(
        true,
        loadExercise({
          exercise_id: id,
          sets: [setRow({ key: "s1", weight: "16", reps: "10" })],
        }),
        prev([loadSet(16, 10)]),
      ),
      "Try 18 kg",
    );
  }

  // 2,5 kg machines / cables
  assert.equal(
    progressionCue(
      true,
      loadExercise({
        exercise_id: "seated_machine_row",
        unit_label: "kg",
        sets: [
          setRow({ key: "s1", weight: "50", reps: "10" }),
          setRow({ key: "s2", weight: "50", reps: "10" }),
        ],
      }),
      prev([loadSet(50, 10), loadSet(50, 11)]),
    ),
    "Try 52,5 kg",
  );

  // 5 kg leg press
  assert.equal(
    progressionCue(
      true,
      loadExercise({
        exercise_id: "leg_press",
        unit_label: "kg",
        sets: [
          setRow({ key: "s1", weight: "120", reps: "10" }),
          setRow({ key: "s2", weight: "120", reps: "10" }),
          setRow({ key: "s3", weight: "120", reps: "10" }),
        ],
      }),
      prev([loadSet(120, 10), loadSet(120, 10), loadSet(120, 10)]),
    ),
    "Try 125 kg",
  );

  // 0 kg weight_reps steps cleanly
  assert.equal(
    progressionCue(
      true,
      loadExercise({
        exercise_id: "seated_leg_curl",
        sets: [setRow({ key: "s1", weight: "0", reps: "10" })],
      }),
      prev([loadSet(0, 10)]),
    ),
    "Try 2,5 kg",
  );
});

test("bw_plus cues handle assisted, clamped-to-BW, BW, and weighted progressions", () => {
  const pullUp = (weight: string) =>
    loadExercise({
      exercise_id: "pull_up",
      label: "Pull-up",
      unit_label: "kg added",
      metric_type: "bw_plus",
      target: { min: 6, max: 10, unit: "reps" },
      sets: [
        setRow({ key: "s1", weight, reps: "10" }),
        setRow({ key: "s2", weight, reps: "10" }),
      ],
    });

  // Assisted -> less assistance (+5 kg toward 0)
  assert.equal(
    progressionCue(true, pullUp("-10"), prev([loadSet(-10, 10), loadSet(-10, 10)])),
    "Try BW −5 kg",
  );
  // Assisted exact -5 -> BW
  assert.equal(
    progressionCue(true, pullUp("-5"), prev([loadSet(-5, 10), loadSet(-5, 10)])),
    "Try BW",
  );
  // Assisted smaller than 5 -> clamped at BW (never jumps straight to weighted)
  assert.equal(
    progressionCue(true, pullUp("-2,5"), prev([loadSet(-2.5, 10), loadSet(-2.5, 12)])),
    "Try BW",
  );
  // BW (0 or -0) -> BW +2,5 kg
  assert.equal(
    progressionCue(true, pullUp("0"), prev([loadSet(0, 10), loadSet(-0, 10)])),
    "Try BW +2,5 kg",
  );
  // Weighted -> +2,5 kg
  assert.equal(
    progressionCue(true, pullUp("5"), prev([loadSet(5, 10), loadSet(5, 10)])),
    "Try BW +7,5 kg",
  );
  // Assisted bump already entered in set 1 hides cue; deeper assistance keeps it
  assert.equal(
    progressionCue(true, pullUp("-5"), prev([loadSet(-10, 10), loadSet(-10, 10)])),
    null,
  );
  assert.equal(
    progressionCue(true, pullUp("0"), prev([loadSet(-2.5, 10), loadSet(-2.5, 10)])),
    null,
  );
  assert.equal(
    progressionCue(true, pullUp("-12,5"), prev([loadSet(-10, 10), loadSet(-10, 10)])),
    "Try BW −5 kg",
  );
});

test("duration cues work for per_side and single holds and hide once set 1 exceeds min hold", () => {
  const perSide = holdExercise();
  assert.equal(progressionCue(true, perSide, prev([holdSet(30), holdSet(30)])), "Try +5 s");

  const single = holdExercise({
    exercise_id: "adductor_squeeze",
    label: "Adductor squeeze",
    timing: "single",
    target: { min: 15, max: 20, unit: "seconds" },
    sets: [
      setRow({ key: "s1", weight: "", reps: "", duration: "20" }),
      setRow({ key: "s2", weight: "", reps: "", duration: "20" }),
    ],
  });
  assert.equal(progressionCue(true, single, prev([holdSet(20), holdSet(25)])), "Try +5 s");

  // Unequal previous holds: set 1 = 30 matches minPrevDuration (30) -> shows; bumping to 31 hides
  assert.equal(progressionCue(true, perSide, prev([holdSet(30), holdSet(35)])), "Try +5 s");
  assert.equal(
    progressionCue(
      true,
      holdExercise({
        sets: [
          setRow({ key: "s1", weight: "", reps: "", duration: "31" }),
          setRow({ key: "s2", weight: "", reps: "", duration: "30" }),
        ],
      }),
      prev([holdSet(30), holdSet(35)]),
    ),
    null,
  );
  // Prefilled set 1 already above previous minimum hold (35 > 30) -> silent
  assert.equal(
    progressionCue(
      true,
      holdExercise({
        sets: [
          setRow({ key: "s1", weight: "", reps: "", duration: "35" }),
          setRow({ key: "s2", weight: "", reps: "", duration: "30" }),
        ],
      }),
      prev([holdSet(35), holdSet(30)]),
    ),
    null,
  );
  // Blank or invalid duration in set 1 keeps cue visible while typing
  assert.equal(
    progressionCue(
      true,
      holdExercise({
        sets: [
          setRow({ key: "s1", weight: "", reps: "", duration: "" }),
          setRow({ key: "s2", weight: "", reps: "", duration: "30" }),
        ],
      }),
      prev([holdSet(30), holdSet(30)]),
    ),
    "Try +5 s",
  );
  assert.equal(
    progressionCue(
      true,
      holdExercise({
        sets: [
          setRow({ key: "s1", weight: "", reps: "", duration: String(MAX_DURATION_SEC + 1) }),
          setRow({ key: "s2", weight: "", reps: "", duration: "30" }),
        ],
      }),
      prev([holdSet(30), holdSet(30)]),
    ),
    "Try +5 s",
  );
});

test("silent conditions: prefill false, missed target, mixed/missing loads, fewer sets, null target, cardio, bounds", () => {
  const entry = loadExercise();
  const hit3 = prev([loadSet(20, 10), loadSet(20, 10), loadSet(20, 10)]);

  // prefill === false (first prescribed session, N8)
  assert.equal(progressionCue(false, entry, hit3), null);
  // null previous / empty sets
  assert.equal(progressionCue(true, entry, null), null);
  assert.equal(progressionCue(true, entry, prev([])), null);
  // null target
  assert.equal(progressionCue(true, loadExercise({ target: null }), hit3), null);
  // mismatched target unit
  assert.equal(
    progressionCue(true, loadExercise({ target: { min: 20, max: 30, unit: "seconds" } }), hit3),
    null,
  );
  assert.equal(
    progressionCue(true, holdExercise({ target: { min: 8, max: 10, unit: "reps" } }), prev([holdSet(30), holdSet(30)])),
    null,
  );
  // below target.max
  assert.equal(
    progressionCue(true, entry, prev([loadSet(20, 9), loadSet(20, 9), loadSet(20, 9)])),
    null,
  );
  // some sets hit target.max, one misses
  assert.equal(
    progressionCue(true, entry, prev([loadSet(20, 10), loadSet(20, 10), loadSet(20, 9)])),
    null,
  );
  // extra 4th set in previous missed target.max -> silent
  assert.equal(
    progressionCue(true, entry, prev([loadSet(20, 10), loadSet(20, 10), loadSet(20, 10), loadSet(20, 8)])),
    null,
  );
  // extra 4th set in previous also hit target.max -> eligible
  assert.equal(
    progressionCue(true, entry, prev([loadSet(20, 10), loadSet(20, 10), loadSet(20, 10), loadSet(20, 10)])),
    "Try 22 kg",
  );
  // mixed loads in previous
  assert.equal(
    progressionCue(true, entry, prev([loadSet(20, 10), loadSet(20, 10), loadSet(18, 10)])),
    null,
  );
  // missing load in imported bw_plus
  assert.equal(
    progressionCue(
      true,
      loadExercise({
        exercise_id: "pull_up",
        metric_type: "bw_plus",
        sets: [setRow({ key: "s1", weight: "", reps: "10" }), setRow({ key: "s2", weight: "", reps: "10" })],
      }),
      prev([loadSet(null, 10), loadSet(null, 10)]),
    ),
    null,
  );
  // missing reps / duration in previous
  assert.equal(
    progressionCue(true, entry, prev([loadSet(20, 10), loadSet(20, null), loadSet(20, 10)])),
    null,
  );
  assert.equal(
    progressionCue(true, holdExercise(), prev([holdSet(30), holdSet(null)])),
    null,
  );
  // fewer previous sets than planned
  assert.equal(
    progressionCue(true, entry, prev([loadSet(20, 10), loadSet(20, 10)])),
    null,
  );
  // cardio (treadmill) excluded even if given a target
  assert.equal(
    progressionCue(
      true,
      holdExercise({
        exercise_id: "treadmill",
        label: "Treadmill",
        timing: "single",
        target: { min: 600, max: 900, unit: "seconds" },
        sets: [setRow({ key: "s1", weight: "", reps: "", duration: "900" })],
      }),
      prev([holdSet(900)]),
    ),
    null,
  );
  // upper schema bounds prevent suggesting an invalid load or duration
  assert.equal(
    progressionCue(
      true,
      loadExercise({ sets: [setRow({ key: "s1", weight: String(MAX_LOAD_KG), reps: "10" })] }),
      prev([loadSet(MAX_LOAD_KG, 10)]),
    ),
    null,
  );
  assert.equal(
    progressionCue(
      true,
      holdExercise({ sets: [setRow({ key: "s1", weight: "", reps: "", duration: String(MAX_DURATION_SEC) })] }),
      prev([holdSet(MAX_DURATION_SEC)]),
    ),
    null,
  );
});

test("custom and unmapped strong exercises use fallback increments", () => {
  assert.equal(progressionStep("custom:reps:hipthrust", "weight_reps"), 2.5);
  assert.equal(progressionStep("custom:bw:ringdip", "bw_plus", -10), 5);
  assert.equal(progressionStep("custom:bw:ringdip", "bw_plus", 0), 2.5);
  assert.equal(progressionStep("custom:hold:deadhang", "duration"), 5);

  assert.equal(
    progressionCue(
      true,
      loadExercise({
        exercise_id: "custom:reps:hipthrust",
        label: "Hip thrust",
        unit_label: "kg",
        sets: [setRow({ key: "s1", weight: "60", reps: "10" })],
      }),
      prev([loadSet(60, 10)]),
    ),
    "Try 62,5 kg",
  );
  assert.equal(
    progressionCue(
      true,
      loadExercise({
        exercise_id: "custom:bw:ringdip",
        label: "Ring dip",
        unit_label: "kg added",
        metric_type: "bw_plus",
        sets: [setRow({ key: "s1", weight: "-10", reps: "10" })],
      }),
      prev([loadSet(-10, 10)]),
    ),
    "Try BW −5 kg",
  );
  assert.equal(
    progressionCue(
      true,
      holdExercise({
        exercise_id: "custom:hold:deadhang",
        label: "Dead hang",
        timing: "single",
        sets: [setRow({ key: "s1", weight: "", reps: "", duration: "40" })],
      }),
      prev([holdSet(40), holdSet(40)]),
    ),
    "Try +5 s",
  );
  assert.equal(
    progressionCue(
      true,
      loadExercise({
        exercise_id: "strong:cable_fly",
        label: "Cable fly",
        unit_label: "kg",
        sets: [setRow({ key: "s1", weight: "15", reps: "10" })],
      }),
      prev([loadSet(15, 10)]),
    ),
    "Try 17,5 kg",
  );
});

test("cue hides when set 1 load bumped or card complete, ignores warm-ups and partial/invalid loads", () => {
  const hit3 = prev([loadSet(20, 10), loadSet(20, 10), loadSet(20, 10)]);

  // Set 1 bumped above previous -> hidden
  assert.equal(
    progressionCue(
      true,
      loadExercise({
        sets: [
          setRow({ key: "s1", weight: "22", reps: "10" }),
          setRow({ key: "s2", weight: "22", reps: "10" }),
          setRow({ key: "s3", weight: "22", reps: "10" }),
        ],
      }),
      hit3,
    ),
    null,
  );
  // Partial / blank / out-of-range load in set 1 keeps cue visible while typing
  for (const text of ["", "22,", "1001", "-5"]) {
    assert.equal(
      progressionCue(
        true,
        loadExercise({
          sets: [
            setRow({ key: "s1", weight: text, reps: "10" }),
            setRow({ key: "s2", weight: "20", reps: "10" }),
            setRow({ key: "s3", weight: "20", reps: "10" }),
          ],
        }),
        hit3,
      ),
      "Try 22 kg",
      `set 1 weight ${JSON.stringify(text)} should keep cue visible`,
    );
  }
  // Warm-up row before set 1: does not inflate planned count and warm-up load does not hide cue
  assert.equal(
    progressionCue(
      true,
      loadExercise({
        sets: [
          setRow({ key: "w1", is_warmup: true, weight: "30", reps: "5" }),
          setRow({ key: "s1", weight: "20", reps: "10" }),
          setRow({ key: "s2", weight: "20", reps: "10" }),
          setRow({ key: "s3", weight: "20", reps: "10" }),
        ],
      }),
      hit3,
    ),
    "Try 22 kg",
  );
  // Card complete (every set done and valid) -> hidden even at previous load
  assert.equal(
    progressionCue(
      true,
      loadExercise({
        sets: [
          setRow({ key: "s1", done: true, weight: "20", reps: "10" }),
          setRow({ key: "s2", done: true, weight: "20", reps: "10" }),
          setRow({ key: "s3", done: true, weight: "20", reps: "10" }),
        ],
      }),
      hit3,
    ),
    null,
  );
});

test("integration with presetTemplate and #29 cascade: advisory only, never alters prefill, silent on first session", () => {
  const importedOnly: HomeWorkoutSummary[] = [
    {
      id: "imp-1",
      started_at: "2026-12-10T10:00:00.000Z",
      ended_at: "2026-12-10T10:45:00.000Z",
      title: "Imported",
      source: "strong_import",
      routine_key: null,
      exercises: [
        {
          exercise_id: "incline_db_press",
          label: "Incline DB press",
          metric_type: "weight_reps",
          sets: [loadSet(20, 10), loadSet(20, 10), loadSet(20, 10)],
        },
      ],
    },
  ];
  // First prescribed session of Workout A has prefill === false -> silent (N8)
  const firstDraft = createDraft(
    presetTemplate(ROUTINES.A, importedOnly),
    "draft-1",
    "2026-12-26T10:00:00.000Z",
  );
  assert.equal(firstDraft.prefill, false);
  const firstIncline = firstDraft.exercises[0];
  assert.equal(firstIncline.sets[0].weight, "");
  assert.equal(
    progressionCue(firstDraft.prefill, firstIncline, previousFor(importedOnly, "incline_db_press")),
    null,
  );

  // Second prescribed session has prefill === true -> prefill unchanged at 20, cue says Try 22 kg
  const priorA: HomeWorkoutSummary[] = [
    {
      id: "w-a-1",
      started_at: "2026-12-20T10:00:00.000Z",
      ended_at: "2026-12-20T10:50:00.000Z",
      title: "Workout A",
      source: "preset",
      routine_key: "A",
      exercises: [
        {
          exercise_id: "incline_db_press",
          label: "Incline DB press",
          metric_type: "weight_reps",
          sets: [loadSet(20, 10), loadSet(20, 10), loadSet(20, 10)],
        },
      ],
    },
  ];
  const prevIncline = previousFor(priorA, "incline_db_press");
  let draft = createDraft(
    presetTemplate(ROUTINES.A, priorA),
    "draft-2",
    "2026-12-26T10:00:00.000Z",
  );
  assert.equal(draft.prefill, true);
  assert.deepEqual(
    draft.exercises[0].sets.map((s) => s.weight),
    ["20", "20", "20"],
  );
  assert.equal(progressionCue(draft.prefill, draft.exercises[0], prevIncline), "Try 22 kg");

  // Typing 22 into set 1 triggers #29 cascade across all 3 rows and hides the cue
  const ctx = { now: Date.parse("2026-12-26T10:05:00.000Z"), newKey: () => "k" };
  draft = applyDraftAction(
    draft,
    {
      type: "set_value",
      exercise: draft.exercises[0].key,
      set: draft.exercises[0].sets[0].key,
      field: "weight",
      text: "22",
    },
    ctx,
  );
  assert.deepEqual(
    draft.exercises[0].sets.map((s) => s.weight),
    ["22", "22", "22"],
  );
  assert.equal(progressionCue(draft.prefill, draft.exercises[0], prevIncline), null);
});
