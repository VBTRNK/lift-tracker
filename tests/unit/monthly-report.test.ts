// Wave 4 Slice 6 (#50, W4-17, W4-18): on-demand monthly training report unit
// tests. Covers first month, empty month, partial in-progress month (including
// Mar 30–31 vs Feb 28/29 clamp and R2-N1 >= 3 threshold), year rollover,
// sparse measurements, transitive routine slot grouping (R1-6), variant
// switches, substitute_for swaps, routine edits, PR agreement with recaps(),
// attendance agreement with attendance(), strict temporal cutoff, bodyweight
// weighted vs BW separation (#20), missing comparison vs decline, and URL
// month parsing/helpers. Invented data only.

import assert from "node:assert/strict";
import { test } from "node:test";
import { attendance } from "../../src/domain/attendance.ts";
import {
  availableReportMonths,
  buildMonthlyReport,
  daysInMonth,
  liftRows,
  nextMonth,
  parseReportMonth,
  previousMonth,
} from "../../src/domain/monthly-report.ts";
import { recaps } from "../../src/domain/recap.ts";
import { DEFAULT_ROUTINES, DEFAULT_ROUTINE_LIST, type Routine } from "../../src/domain/routines.ts";
import type { BodyMetric, ExerciseEntry, Workout } from "../../src/domain/types.ts";
import { reportHref } from "../../src/lib/history-navigation.ts";
import { hold, lift, sets, warmup, workout } from "./helpers.ts";

function metric(logged_date: string, weight_kg: number | null, waist_cm: number | null = null): BodyMetric {
  return { logged_date, weight_kg, waist_cm };
}

function timedEntry(
  exercise_id: string,
  durations: readonly number[],
  timing: "per_side" | "single" = "per_side",
): ExerciseEntry {
  return {
    exercise_id,
    label: exercise_id,
    metric_type: "duration",
    timing,
    sets: durations.map((sec) => hold(sec)),
  };
}

function withSub(entry: ExerciseEntry, substitute_for: string): ExerciseEntry {
  return { ...entry, substitute_for };
}

test("month calendar utilities, URL parsing, and available months", () => {
  assert.equal(daysInMonth("2026-02"), 28);
  assert.equal(daysInMonth("2024-02"), 29);
  assert.equal(daysInMonth("2026-03"), 31);
  assert.equal(previousMonth("2026-01"), "2025-12");
  assert.equal(nextMonth("2025-12"), "2026-01");
  assert.equal(previousMonth("2026-03"), "2026-02");
  assert.equal(nextMonth("2026-02"), "2026-03");

  assert.equal(parseReportMonth(undefined, "2026-12-26"), "2026-12");
  assert.equal(parseReportMonth("", "2026-12-26"), "2026-12");
  assert.equal(parseReportMonth("2026-13", "2026-12-26"), "2026-12");
  assert.equal(parseReportMonth("2026-00", "2026-12-26"), "2026-12");
  assert.equal(parseReportMonth("not-a-month", "2026-12-26"), "2026-12");
  assert.equal(parseReportMonth("2027-01", "2026-12-26"), "2026-12"); // future falls back
  assert.equal(parseReportMonth("1969-12", "2026-12-26"), "2026-12"); // below MIN_REPORT_MONTH
  assert.equal(parseReportMonth("2026-11", "2026-12-26"), "2026-11");
  assert.equal(parseReportMonth("2026-12", "2026-12-26"), "2026-12");

  assert.equal(reportHref(), "/history/report");
  assert.equal(reportHref("2026-11"), "/history/report?month=2026-11");

  const workouts = [
    workout("2026-10-12T10:00:00Z", [lift("incline_db_press", sets(20, 10))], "A"),
    workout("2027-01-05T10:00:00Z", [lift("incline_db_press", sets(22, 10))], "A"), // future ignored
  ];
  const metrics = [metric("2026-09-20", 82.0)];
  assert.deepEqual(availableReportMonths(workouts, metrics, "2026-12-26"), [
    "2026-12",
    "2026-11",
    "2026-10",
    "2026-09",
  ]);
  // Selected month older than earliest data is appended once without filling the gap.
  assert.deepEqual(availableReportMonths(workouts, null, "2026-12-26", "2026-07"), [
    "2026-12",
    "2026-11",
    "2026-10",
    "2026-07",
  ]);
  // Empty history still offers current month.
  assert.deepEqual(availableReportMonths([], [], "2026-12-26"), ["2026-12"]);
});

test("first month: no prior baseline omits deltas and regular-exercise drops, distinguishing missing comparisons from declines", () => {
  const w1 = workout("2026-11-05T17:00:00Z", [lift("incline_db_press", sets(20, 8, 8))], "A");
  const w2 = workout("2026-11-12T17:00:00Z", [lift("incline_db_press", sets(20, 9, 8))], "A");
  const report = buildMonthlyReport(
    [w1, w2],
    [metric("2026-11-05", 82.4), metric("2026-11-12", 82.0)],
    DEFAULT_ROUTINE_LIST,
    "2026-11",
    new Date("2026-12-26T12:00:00Z"),
  );

  assert.equal(report.inProgress, false);
  assert.equal(report.hasPrevWorkouts, false);
  assert.deepEqual(report.overview.workouts, { value: 2, prev: null, delta: null });
  assert.deepEqual(report.overview.activeDays, { value: 2, prev: null, delta: null });
  assert.deepEqual(report.overview.workingSets, { value: 4, prev: null, delta: null });
  assert.deepEqual(report.overview.prs, { value: 1, prev: null, delta: null });
  assert.equal(report.comparedLiftCount, 0);
  assert.deepEqual(report.improvedLifts, []);
  assert.equal(report.regularGroupCount, 0);
  assert.deepEqual(report.regularDrops, []);
  assert.equal(report.prHighlights.length, 1);
  assert.equal(report.prHighlights[0].workoutId, w2.id);
  assert.equal(report.prHighlights[0].setText, "20 kg × 9");
  assert.deepEqual(report.bodyMetrics?.weight, {
    mean: 82.2,
    count: 2,
    prevMean: null,
    prevCount: 0,
    delta: null,
  });
  assert.equal(report.bodyMetrics?.waist, null);
});

test("empty month: zero workouts, weigh-ins still reported, absent regular exercises flagged only when prior baseline exists", () => {
  const prevWorkouts = [
    workout("2026-10-03T17:00:00Z", [lift("incline_db_press", sets(20, 8))], "A"),
    workout("2026-10-10T17:00:00Z", [lift("incline_db_press", sets(20, 9))], "A"),
    workout("2026-10-17T17:00:00Z", [lift("incline_db_press", sets(20, 10))], "A"),
  ];
  const report = buildMonthlyReport(
    prevWorkouts,
    [metric("2026-10-10", 83.0), metric("2026-11-15", 82.3)],
    DEFAULT_ROUTINE_LIST,
    "2026-11",
    new Date("2026-12-26T12:00:00Z"),
  );

  assert.equal(report.hasPrevWorkouts, true);
  assert.deepEqual(report.overview.workouts, { value: 0, prev: 3, delta: -3 });
  assert.deepEqual(report.overview.activeDays, { value: 0, prev: 3, delta: -3 });
  assert.equal(report.comparedLiftCount, 0);
  assert.deepEqual(report.improvedLifts, []);
  assert.equal(report.regularDrops.length, 1);
  assert.equal(report.regularDrops[0].label, "Incline DB press");
  assert.equal(report.regularDrops[0].absent, true);
  assert.equal(report.regularDrops[0].currentCount, 0);
  assert.equal(report.regularDrops[0].prevCount, 3);
  assert.deepEqual(report.bodyMetrics?.weight, {
    mean: 82.3,
    count: 1,
    prevMean: 83.0,
    prevCount: 1,
    delta: -0.7,
  });

  // Completely empty history: no fake declines.
  const blank = buildMonthlyReport([], [], DEFAULT_ROUTINE_LIST, "2026-12", new Date("2026-12-26T12:00:00Z"));
  assert.equal(blank.inProgress, true);
  assert.equal(blank.hasPrevWorkouts, false);
  assert.deepEqual(blank.overview.workouts, { value: 0, prev: null, delta: null });
  assert.equal(blank.bodyMetrics?.weight, null);
  assert.equal(blank.bodyMetrics?.waist, null);
});

test("partial in-progress month (Decision 7A): elapsed-day count comparison, full prevMonth peak lifts & body metrics, Mar 30–31 vs Feb 28/29 clamp, and R2-N1 >= 3 threshold", () => {
  // Non-leap year: March 31, 2026 vs February 2026 (28 days) -> clamp to Feb 28.
  const febWorkouts = [
    workout("2026-02-02T17:00:00Z", [lift("incline_db_press", sets(20, 8))], "A"),
    workout("2026-02-05T17:00:00Z", [lift("incline_db_press", sets(20, 9))], "A"),
    // Late Feb workout on Feb 28: inside clamped Mar 31 window (1..28 Feb) AND full Feb.
    workout("2026-02-28T17:00:00Z", [lift("incline_db_press", sets(20, 10))], "A"),
  ];
  const marWorkouts = [
    workout("2026-03-04T17:00:00Z", [lift("incline_db_press", sets(22, 10))], "A"),
  ];
  const mar31 = buildMonthlyReport(
    [...febWorkouts, ...marWorkouts],
    [metric("2026-02-28", 82.0), metric("2026-03-10", 81.5)],
    DEFAULT_ROUTINE_LIST,
    "2026-03",
    new Date("2026-03-31T12:00:00Z"),
  );
  assert.equal(mar31.inProgress, true);
  assert.equal(mar31.prevCountEnd, "2026-02-28");
  assert.deepEqual(mar31.overview.workouts, { value: 1, prev: 3, delta: -2 });
  assert.equal(mar31.regularDrops.length, 1); // 1 vs 3 (<= half) flagged

  // Leap year: March 30, 2024 vs February 2024 (29 days) -> clamp to Feb 29.
  const leap = buildMonthlyReport(
    [workout("2024-02-29T17:00:00Z", [lift("leg_press", sets(100, 10))], "B")],
    null,
    DEFAULT_ROUTINE_LIST,
    "2024-03",
    new Date("2024-03-30T12:00:00Z"),
  );
  assert.equal(leap.prevCountEnd, "2024-02-29");
  assert.equal(leap.overview.workouts.prev, 1);
  assert.equal(leap.bodyMetrics, null); // metrics unavailable preserved

  // Early in-progress month (March 10): Feb 28 excluded from count comparison,
  // INCLUDED in peak lift & body-metric baselines; 1 vs 2 early alternation NOT flagged (R2-N1).
  const mar10 = buildMonthlyReport(
    [...febWorkouts, ...marWorkouts],
    [metric("2026-02-28", 82.0), metric("2026-03-04", 81.2)],
    DEFAULT_ROUTINE_LIST,
    "2026-03",
    new Date("2026-03-10T12:00:00Z"),
  );
  assert.equal(mar10.prevCountEnd, "2026-02-10");
  assert.deepEqual(mar10.overview.workouts, { value: 1, prev: 2, delta: -1 });
  // Only 2 sessions in Feb 1..10 -> below R2-N1 >= 3 threshold -> not flagged!
  assert.equal(mar10.regularGroupCount, 0);
  assert.deepEqual(mar10.regularDrops, []);
  // Peak lift compares against FULL Feb (including Feb 28's 20 × 10 = 26,7 kg e1RM vs Mar's 22 × 10 = 29,3 kg e1RM).
  assert.equal(mar10.improvedLifts.length, 1);
  assert.equal(mar10.improvedLifts[0].detailText, "26,7 → 29,3 kg e1RM");
  assert.equal(mar10.improvedLifts[0].deltaText, "+2,6 kg e1RM");
  // Body metrics compares against FULL Feb (including Feb 28).
  assert.deepEqual(mar10.bodyMetrics?.weight, {
    mean: 81.2,
    count: 1,
    prevMean: 82.0,
    prevCount: 1,
    delta: -0.8,
  });
});

test("year rollover (Jan vs Dec) and Europe/Amsterdam local calendar boundary", () => {
  // 2025-12-31T23:30:00Z is 2026-01-01 00:30 in Europe/Amsterdam (CET, UTC+1)!
  const decWorkout = workout("2025-12-15T17:00:00Z", [lift("leg_press", sets(100, 10))], "B");
  const janMidnightWorkout = workout("2025-12-31T23:30:00Z", [lift("leg_press", sets(110, 10))], "B");

  const janReport = buildMonthlyReport(
    [decWorkout, janMidnightWorkout],
    [metric("2025-12-20", 83.0), metric("2026-01-01", 82.4)],
    DEFAULT_ROUTINE_LIST,
    "2026-01",
    new Date("2026-02-10T12:00:00Z"),
  );

  assert.equal(janReport.month, "2026-01");
  assert.equal(janReport.prevMonth, "2025-12");
  assert.equal(janReport.inProgress, false);
  assert.deepEqual(janReport.overview.workouts, { value: 1, prev: 1, delta: 0 });
  assert.equal(janReport.improvedLifts.length, 1);
  assert.equal(janReport.improvedLifts[0].exerciseId, "leg_press");
  assert.equal(janReport.bodyMetrics?.weight?.delta, -0.6);
});

test("sparse measurements: missing never zero, waist-only days, single reading, and future weigh-ins excluded", () => {
  const report = buildMonthlyReport(
    [],
    [
      metric("2026-10-15", null, 85.0),
      metric("2026-11-03", null, 84.5), // waist-only in Nov
      metric("2026-12-01", 80.0, 82.0), // later month: must not leak into Nov
    ],
    DEFAULT_ROUTINE_LIST,
    "2026-11",
    new Date("2026-12-26T12:00:00Z"),
  );

  assert.equal(report.bodyMetrics?.weight, null); // never 0
  assert.deepEqual(report.bodyMetrics?.waist, {
    mean: 84.5,
    count: 1,
    prevMean: 85.0,
    prevCount: 1,
    delta: -0.5,
  });

  // Weight present in Nov, absent in Oct -> prevMean and delta are null (not 0 or fake gain).
  const weightOnlyNow = buildMonthlyReport(
    [],
    [metric("2026-11-10", 81.35)],
    DEFAULT_ROUTINE_LIST,
    "2026-11",
    new Date("2026-12-26T12:00:00Z"),
  );
  assert.deepEqual(weightOnlyNow.bodyMetrics?.weight, {
    mean: 81.4,
    count: 1,
    prevMean: null,
    prevCount: 0,
    delta: null,
  });
  assert.equal(weightOnlyNow.bodyMetrics?.waist, null);
});

test("transitive routine slot grouping (R1-6), variant switches, substitute_for swaps, thresholds, and routine edits", () => {
  // Default Workout A has leg_press_calf_raise; Workout B has [standing_calf_raise, leg_press_calf_raise] ("Calf raise").
  // Plus Workout B Dip: [chest_dip_machine, chest_dip_bw] ("Dip").
  const prev = [
    workout("2026-10-01T17:00:00Z", [
      lift("incline_db_press", sets(20, 10)),
      lift("leg_press_calf_raise", sets(80, 12)),
      lift("chest_dip_machine", sets(40, 12)),
      lift("pull_up", sets(0, 10), "bw_plus"),
      lift("seated_leg_curl", sets(40, 12)),
    ], "A"),
    workout("2026-10-04T17:00:00Z", [
      lift("incline_db_press", sets(20, 10)),
      lift("standing_calf_raise", sets(60, 12)),
      lift("chest_dip_bw", sets(0, 10), "bw_plus"),
      lift("pull_up", sets(0, 10), "bw_plus"),
      lift("seated_leg_curl", sets(40, 12)),
    ], "B"),
    workout("2026-10-08T17:00:00Z", [
      lift("incline_db_press", sets(20, 10)),
      lift("leg_press_calf_raise", sets(80, 12)),
      lift("chest_dip_machine", sets(40, 12)),
      lift("pull_up", sets(0, 10), "bw_plus"),
      lift("seated_leg_curl", sets(40, 12)),
    ], "A"),
    workout("2026-10-12T17:00:00Z", [
      lift("incline_db_press", sets(20, 10)),
      lift("standing_calf_raise", sets(60, 12)),
      lift("chest_dip_bw", sets(0, 10), "bw_plus"),
      lift("pull_up", sets(0, 10), "bw_plus"),
      lift("seated_leg_curl", sets(40, 12)),
    ], "B"),
    // Extra 3 sessions of pull_up (total 7) and 2 warm-up-only entries of triceps_extension (must not count).
    workout("2026-10-16T17:00:00Z", [
      lift("pull_up", sets(0, 10), "bw_plus"),
      lift("triceps_extension", [warmup(15, 10)]),
    ], "A"),
    workout("2026-10-20T17:00:00Z", [
      lift("pull_up", sets(0, 10), "bw_plus"),
      lift("triceps_extension", [warmup(15, 10)]),
    ], "A"),
    workout("2026-10-24T17:00:00Z", [
      lift("pull_up", sets(0, 10), "bw_plus"),
      lift("triceps_extension", [warmup(15, 10)]),
    ], "A"),
  ];

  // November:
  // - Calf raise: 4 sessions using ONLY standing_calf_raise (variant switch -> 4 vs 4, NOT flagged).
  // - Dip: 2 sessions (2 vs 4, <= half -> FLAGGED as "Dip").
  // - Incline DB press: 3 sessions via one-off substitute_for swap (3 vs 4 -> NOT flagged).
  // - Pull-up: 6 sessions (6 vs 7 A/B alternation -> NOT flagged).
  // - Seated leg curl: 0 sessions (0 vs 4 -> FLAGGED as Absent).
  const curr = [
    workout("2026-11-02T17:00:00Z", [
      withSub(lift("db_overhead_press", sets(16, 10)), "incline_db_press"),
      lift("standing_calf_raise", sets(60, 12)),
      lift("leg_press_calf_raise", sets(80, 12)), // same workout, same group -> counts ONCE, not twice
      lift("chest_dip_bw", sets(0, 10), "bw_plus"),
      lift("pull_up", sets(0, 10), "bw_plus"),
    ], "A"),
    workout("2026-11-06T17:00:00Z", [
      withSub(lift("db_overhead_press", sets(16, 10)), "incline_db_press"),
      lift("standing_calf_raise", sets(60, 12)),
      lift("chest_dip_bw", sets(0, 10), "bw_plus"),
      lift("pull_up", sets(0, 10), "bw_plus"),
    ], "B"),
    workout("2026-11-10T17:00:00Z", [
      withSub(lift("db_overhead_press", sets(16, 10)), "incline_db_press"),
      lift("standing_calf_raise", sets(60, 12)),
      lift("pull_up", sets(0, 10), "bw_plus"),
    ], "A"),
    workout("2026-11-14T17:00:00Z", [
      lift("standing_calf_raise", sets(60, 12)),
      lift("pull_up", sets(0, 10), "bw_plus"),
    ], "B"),
    workout("2026-11-18T17:00:00Z", [lift("pull_up", sets(0, 10), "bw_plus")], "A"),
    workout("2026-11-22T17:00:00Z", [lift("pull_up", sets(0, 10), "bw_plus")], "A"),
  ];

  const report = buildMonthlyReport(
    [...prev, ...curr],
    [],
    DEFAULT_ROUTINE_LIST,
    "2026-11",
    new Date("2026-12-26T12:00:00Z"),
  );

  // Regular groups: Calf raise (4), Dip (4), Incline DB press (4), Pull-up (7), Seated leg curl (4) = 5.
  assert.equal(report.regularGroupCount, 5);
  assert.deepEqual(
    report.regularDrops.map((d) => ({ label: d.label, current: d.currentCount, prev: d.prevCount, absent: d.absent })),
    [
      { label: "Seated leg curl", current: 0, prev: 4, absent: true },
      { label: "Dip", current: 2, prev: 4, absent: false },
    ],
  );
  assert.equal(report.regularDrops[0].linkExerciseId, "seated_leg_curl");
  // Dip links to a directly logged member of the Dip group.
  assert.ok(
    report.regularDrops[1].linkExerciseId === "chest_dip_bw" ||
      report.regularDrops[1].linkExerciseId === "chest_dip_machine",
  );

  // Routine edit adding a 3rd routine that bridges standing_calf_raise + seated_calf_raise
  // with a conflicting choice label falls back cleanly to the most-logged exercise's label without double-counting.
  const customC: Routine = {
    key: "r_calf0001",
    title: "Workout C",
    position: 2,
    in_rotation: false,
    slots: [
      {
        slot: "slot-1",
        kind: "main",
        exercise_ids: ["standing_calf_raise", "seated_calf_raise"],
        choice: { label: "Calves" },
        sets: 2,
        target: { min: 12, max: 15, unit: "reps" },
        rest_sec: 90,
      },
    ],
  };
  const calfDropPrev = [
    workout("2026-10-01T17:00:00Z", [lift("seated_calf_raise", sets(40, 12))], "A"),
    workout("2026-10-05T17:00:00Z", [lift("seated_calf_raise", sets(40, 12))], "A"),
    workout("2026-10-09T17:00:00Z", [lift("standing_calf_raise", sets(60, 12))], "B"),
    workout("2026-10-13T17:00:00Z", [lift("leg_press_calf_raise", sets(80, 12))], "A"),
  ];
  const editedReport = buildMonthlyReport(
    calfDropPrev,
    [],
    [DEFAULT_ROUTINES.A, DEFAULT_ROUTINES.B, customC],
    "2026-11",
    new Date("2026-12-26T12:00:00Z"),
  );
  // All three calf variants form ONE single transitive group (prevCount = 4, not split or double-counted).
  assert.equal(editedReport.regularGroupCount, 1);
  assert.equal(editedReport.regularDrops.length, 1);
  assert.equal(editedReport.regularDrops[0].prevCount, 4);
  assert.equal(editedReport.regularDrops[0].currentCount, 0);
  // Conflicting choice labels ("Calf raise" vs "Calves") -> most-logged exercise's label ("Seated calf raise").
  assert.equal(editedReport.regularDrops[0].label, "Seated calf raise");
  assert.equal(editedReport.regularDrops[0].linkExerciseId, "seated_calf_raise");

  // R1-N3: a deleted custom exercise only ever referenced via `substitute_for`
  // (never logged directly and no longer in any routine) falls back to its
  // most-logged substitute's label rather than showing its raw `custom:` ID.
  const orphanedPrev = [
    workout("2026-10-01T17:00:00Z", [withSub(lift("db_overhead_press", sets(16, 10)), "custom:reps:gone")], "A"),
    workout("2026-10-05T17:00:00Z", [withSub(lift("db_overhead_press", sets(16, 10)), "custom:reps:gone")], "A"),
    workout("2026-10-09T17:00:00Z", [withSub(lift("incline_db_press", sets(20, 10)), "custom:reps:gone")], "A"),
  ];
  const orphanedReport = buildMonthlyReport(
    orphanedPrev,
    [],
    DEFAULT_ROUTINE_LIST,
    "2026-11",
    new Date("2026-12-26T12:00:00Z"),
  );
  assert.equal(orphanedReport.regularDrops.length, 1);
  assert.equal(orphanedReport.regularDrops[0].label, "DB overhead press");
  assert.equal(orphanedReport.regularDrops[0].linkExerciseId, null);
});

test("PRs agree 100% with recaps() across month boundaries, attendance agrees with attendance(), and past report ignores later training", () => {
  const sep = workout("2026-09-20T17:00:00Z", [lift("incline_db_press", sets(20, 10))], "A");
  const oct1 = workout("2026-10-05T17:00:00Z", [lift("incline_db_press", sets(20, 9))], "A"); // below Sep's 10 -> NOT a PR
  const oct2 = workout("2026-10-12T17:00:00Z", [lift("incline_db_press", sets(20, 11))], "A"); // beats Sep's 10 -> PR!
  const oct2SameDay = workout("2026-10-12T19:00:00Z", [timedEntry("copenhagen_plank", [20])], "custom");
  const nov = workout("2026-11-02T17:00:00Z", [lift("incline_db_press", sets(20, 12))], "A"); // later month
  // Duplicate ID should be deduplicated identically to attendance().
  const allWorkouts: Workout[] = [sep, oct1, oct2, oct2, oct2SameDay, nov];

  const reportWithoutNov = buildMonthlyReport(
    [sep, oct1, oct2, oct2SameDay],
    [metric("2026-10-10", 81.5)],
    DEFAULT_ROUTINE_LIST,
    "2026-10",
    new Date("2026-12-26T12:00:00Z"),
  );
  const reportWithNov = buildMonthlyReport(
    allWorkouts,
    [metric("2026-10-10", 81.5), metric("2026-11-05", 79.0)],
    DEFAULT_ROUTINE_LIST,
    "2026-10",
    new Date("2026-12-26T12:00:00Z"),
  );

  // Strict temporal boundary: later month's workout and weigh-in change nothing.
  assert.deepEqual(reportWithNov, reportWithoutNov);

  // Attendance agreement.
  const monthPeriods = attendance(allWorkouts, "month", new Date("2026-12-26T12:00:00Z"));
  const octPeriod = monthPeriods.find((p) => p.start === "2026-10-01")!;
  assert.equal(reportWithNov.overview.workouts.value, octPeriod.count);
  assert.equal(reportWithNov.overview.workouts.value, 3);
  assert.equal(reportWithNov.overview.activeDays.value, 2); // oct2 and oct2SameDay share 2026-10-12

  // PR agreement with recaps() over full history up to Oct end.
  const expectedRecaps = recaps([sep, oct1, oct2, oct2SameDay]);
  const expectedOctPrs = [oct1, oct2, oct2SameDay].reduce(
    (sum, w) => sum + (expectedRecaps.get(w.id)?.prs.size ?? 0),
    0,
  );
  assert.equal(reportWithNov.overview.prs.value, expectedOctPrs);
  assert.equal(reportWithNov.overview.prs.value, 1);
  assert.equal(reportWithNov.prHighlights.length, 1);
  assert.equal(reportWithNov.prHighlights[0].workoutId, oct2.id);
});

test("improved lifts: bodyweight weighted vs BW separation (#20), duration timing match, cardio excluded, and missing comparison vs no improvement", () => {
  const prev = [
    workout("2026-10-10T17:00:00Z", [
      // Pull-up: weighted in both months -> load improvement wins
      lift("pull_up", sets(5, 8), "bw_plus"),
      // Chest dip BW: BW only in both months -> rep improvement
      lift("chest_dip_bw", sets(0, 10), "bw_plus"),
      // Assisted custom BW lift -> neither weighted nor BW -> excluded from comparison
      { exercise_id: "custom:bw:ringrow", label: "Ring row", metric_type: "bw_plus", sets: sets(-10, 10) },
      // Timed hold per_side -> improved
      timedEntry("copenhagen_plank", [15], "per_side"),
      // Timed hold single -> tied (not improved)
      timedEntry("adductor_squeeze", [20], "single"),
      // Cardio -> excluded from improved lifts
      timedEntry("treadmill", [600], "single"),
      // Weight_reps -> regressed (counted in comparedLiftCount, NOT in improvedLifts)
      lift("leg_press", sets(120, 10)),
    ], "A"),
  ];
  const curr = [
    workout("2026-11-10T17:00:00Z", [
      lift("pull_up", sets(7.5, 6), "bw_plus"), // weighted load +2,5 kg beats 5 × 8
      lift("chest_dip_bw", sets(0, 12), "bw_plus"), // BW +2 reps
      { exercise_id: "custom:bw:ringrow", label: "Ring row", metric_type: "bw_plus", sets: sets(-5, 12) },
      timedEntry("copenhagen_plank", [20], "per_side"), // +5 s/side
      timedEntry("adductor_squeeze", [20], "single"), // tie -> not improved
      timedEntry("treadmill", [900], "single"), // cardio -> excluded
      lift("leg_press", sets(110, 10)), // decline -> not improved
    ], "A"),
  ];

  const report = buildMonthlyReport(
    [...prev, ...curr],
    [],
    DEFAULT_ROUTINE_LIST,
    "2026-11",
    new Date("2026-12-26T12:00:00Z"),
  );

  // Comparable lifts: pull_up, chest_dip_bw, copenhagen_plank, adductor_squeeze, leg_press = 5.
  // (ringrow assisted-only & treadmill cardio are not comparable.)
  assert.equal(report.comparedLiftCount, 5);
  assert.deepEqual(
    report.improvedLifts.map((l) => ({ id: l.exerciseId, kind: l.kind, delta: l.deltaText, detail: l.detailText })),
    [
      { id: "chest_dip_bw", kind: "bw_reps", delta: "+2 reps", detail: "BW × 10 → BW × 12" },
      { id: "copenhagen_plank", kind: "duration", delta: "+5 s/side", detail: "15 → 20 s/side" },
      { id: "pull_up", kind: "bw_weighted_load", delta: "+2,5 kg", detail: "BW +5 kg × 8 → BW +7,5 kg × 6" },
    ],
  );

  // Weighted same load with more reps reports +N reps, and BW-only vs weighted-only does not cross-compare.
  const crossPrev = [
    workout("2026-10-10T17:00:00Z", [
      lift("pull_up", sets(5, 8), "bw_plus"),
      lift("chest_dip_bw", sets(0, 10), "bw_plus"),
    ], "A"),
  ];
  const crossCurr = [
    workout("2026-11-10T17:00:00Z", [
      lift("pull_up", sets(5, 10), "bw_plus"), // same weighted load, +2 reps
      lift("chest_dip_bw", sets(2.5, 8), "bw_plus"), // graduated from BW to weighted -> no shared series
    ], "A"),
  ];
  const crossReport = buildMonthlyReport(
    [...crossPrev, ...crossCurr],
    [],
    DEFAULT_ROUTINE_LIST,
    "2026-11",
    new Date("2026-12-26T12:00:00Z"),
  );
  assert.equal(crossReport.comparedLiftCount, 1);
  assert.deepEqual(
    crossReport.improvedLifts.map((l) => ({ id: l.exerciseId, kind: l.kind, delta: l.deltaText })),
    [{ id: "pull_up", kind: "bw_weighted_reps", delta: "+2 reps" }],
  );

  // Mismatched duration timing (single vs per_side on a custom/imported ID) is skipped rather than compared.
  const mismatchPrev = [
    workout("2026-10-10T17:00:00Z", [
      { exercise_id: "strong:plank", label: "Plank", metric_type: "duration", timing: "single", sets: [{ weight_kg: null, reps: null, duration_sec: 30, is_warmup: false }] },
    ], "custom"),
  ];
  const mismatchCurr = [
    workout("2026-11-10T17:00:00Z", [
      { exercise_id: "strong:plank", label: "Plank", metric_type: "duration", timing: "per_side", sets: [{ weight_kg: null, reps: null, duration_sec: 45, is_warmup: false }] },
    ], "custom"),
  ];
  const mismatchReport = buildMonthlyReport(
    [...mismatchPrev, ...mismatchCurr],
    [],
    DEFAULT_ROUTINE_LIST,
    "2026-11",
    new Date("2026-12-26T12:00:00Z"),
  );
  assert.equal(mismatchReport.comparedLiftCount, 0);
  assert.deepEqual(mismatchReport.improvedLifts, []);
});

test("liftRows merges improved lifts and PR-only lifts into one row per lift (4a, block 7)", () => {
  // Block 7: Nov 20 x 18 (e1RM 32) and 25 x 6 (e1RM 30); Dec 25 x 7 (e1RM 30.83)
  // -> PR at 25 kg without beating Nov's best e1RM: 0 improved, 1 PR-only row.
  const novHigh = workout("2026-11-09T17:00:00Z", [lift("seated_machine_row", sets(20, 18))], "A");
  const novHeavy = workout("2026-11-23T17:00:00Z", [lift("seated_machine_row", sets(25, 6))], "A");
  const decPr = workout("2026-12-09T17:00:00Z", [lift("seated_machine_row", sets(25, 7))], "A");
  const prOnlyReport = buildMonthlyReport(
    [novHigh, novHeavy, decPr],
    [],
    DEFAULT_ROUTINE_LIST,
    "2026-12",
    new Date("2026-12-27T10:00:00Z"),
  );
  const prOnlyRows = liftRows(prOnlyReport);
  assert.equal(prOnlyReport.prHighlights.length, 1);
  assert.equal(prOnlyReport.improvedLifts.length, 0);
  assert.equal(prOnlyRows.length, 1);
  assert.equal(prOnlyRows[0].id, "seated_machine_row");
  assert.equal(prOnlyRows[0].change, null);
  assert.equal(prOnlyRows[0].below, "25 kg × 7");
  assert.equal(prOnlyRows[0].prs.length, 1);
  assert.equal(prOnlyRows[0].prs[0].workoutId, decPr.id);

  // Mixed month: improved lifts (with PRs and without PRs), hold keeping its unit,
  // and multiple PR-only lifts sorted alphabetically after improved lifts.
  const w1 = workout(
    "2026-11-10T17:00:00Z",
    [
      lift("triceps_extension", sets(20, 10)), // e1RM 26.7
      lift("incline_db_press", sets(20, 10)), // e1RM 26.7
      timedEntry("copenhagen_plank", [27], "per_side"),
      lift("goblet_squat", sets(20, 15)), // e1RM 30
      lift("goblet_squat", sets(24, 5)), // e1RM 28
      lift("db_bicep_curl", sets(10, 15)), // e1RM 15
      lift("db_bicep_curl", sets(12, 6)), // e1RM 14.4
    ],
    "A",
  );
  const w2 = workout(
    "2026-12-05T17:00:00Z",
    [
      lift("incline_db_press", sets(22, 10)), // improved (29.3), first time at 22 kg -> no PR
      timedEntry("copenhagen_plank", [29], "per_side"), // improved + PR
      lift("goblet_squat", sets(24, 6)), // PR only (e1RM 28.8 < 30)
      lift("db_bicep_curl", sets(12, 7)), // PR only (e1RM 14.8 < 15)
    ],
    "A",
  );
  const w3 = workout(
    "2026-12-12T17:00:00Z",
    [
      lift("triceps_extension", sets(20, 11)), // improved + PR
      timedEntry("copenhagen_plank", [30], "per_side"), // second PR, newest
      lift("goblet_squat", sets(24, 7)), // second PR, newest (e1RM 29.6 < 30)
    ],
    "A",
  );

  const mixed = buildMonthlyReport(
    [w1, w2, w3],
    [],
    DEFAULT_ROUTINE_LIST,
    "2026-12",
    new Date("2026-12-27T10:00:00Z"),
  );
  const rows = liftRows(mixed);

  // Improved lifts come first in improvedLifts order, followed by PR-only lifts alphabetically.
  assert.deepEqual(
    rows.map((r) => [r.id, r.change !== null, r.prs.length]),
    [
      ["copenhagen_plank", true, 2],
      ["incline_db_press", true, 0],
      ["triceps_extension", true, 1],
      ["db_bicep_curl", false, 1],
      ["goblet_squat", false, 2],
    ],
  );
  // Hold keeps its s/side unit.
  assert.equal(rows[0].change, "+3 s/side");
  assert.equal(rows[0].below, "27 → 30 s/side");
  // PRs keep newest-first order, and PR-only `below` is the newest PR's setText.
  assert.deepEqual(rows[0].prs.map((p) => p.date), ["2026-12-12", "2026-12-05"]);
  assert.equal(rows[4].below, "24 kg × 7");
  assert.deepEqual(rows[4].prs.map((p) => p.setText), ["24 kg × 7", "24 kg × 6"]);
  // Row PR counts always sum to overview.prs.value.
  const totalPrs = rows.reduce((sum, row) => sum + row.prs.length, 0);
  assert.equal(totalPrs, mixed.overview.prs.value);
  assert.equal(totalPrs, 6);

  // First month with no prior baseline still emits PR-only rows when a later workout beats an earlier one.
  const firstMonth = buildMonthlyReport(
    [
      workout("2026-11-05T17:00:00Z", [lift("incline_db_press", sets(20, 8))], "A"),
      workout("2026-11-12T17:00:00Z", [lift("incline_db_press", sets(20, 9))], "A"),
    ],
    [],
    DEFAULT_ROUTINE_LIST,
    "2026-11",
    new Date("2026-12-27T10:00:00Z"),
  );
  const firstRows = liftRows(firstMonth);
  assert.equal(firstRows.length, 1);
  assert.equal(firstRows[0].change, null);
  assert.equal(firstRows[0].below, "20 kg × 9");
  assert.equal(firstRows[0].prs.length, 1);

  // Empty month returns no rows.
  const empty = buildMonthlyReport([], [], DEFAULT_ROUTINE_LIST, "2026-12", new Date("2026-12-27T10:00:00Z"));
  assert.deepEqual(liftRows(empty), []);
});
