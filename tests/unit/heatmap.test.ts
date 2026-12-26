// Rolling 52-week daily training heatmap unit tests (#46, W4-11, W4-12).
// Invented data only.

import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays, attendance, localDate, periodStart } from "../../src/domain/attendance.ts";
import {
  buildHeatmap,
  buildHeatmapGrid,
  defaultHeatmapDate,
  HEATMAP_CELL,
  HEATMAP_DAYS,
  HEATMAP_GAP,
  HEATMAP_LEFT,
  HEATMAP_PITCH,
  HEATMAP_TOP,
  HEATMAP_WEEKS,
  heatmapCellAtSvgPoint,
  heatmapCellRect,
  heatmapSummaryLabel,
  heatmapWindowStart,
  stepTrainingDay,
  summarizeHeatmapDays,
} from "../../src/domain/heatmap.ts";
import { lift, sets, workout } from "./helpers.ts";

test("#46: exact 52-column grid (364 cells), Monday row 0 .. Sunday row 6, and future cells after today", () => {
  // Mid-week: Wed 2026-12-23 -> 4 future days (Thu 24, Fri 25, Sat 26, Sun 27).
  const wed = buildHeatmap([], new Date("2026-12-23T12:00:00Z"));
  assert.equal(wed.cells.length, HEATMAP_DAYS);
  assert.equal(HEATMAP_DAYS, 364);
  assert.equal(wed.startDate, "2025-12-29"); // Monday, 51 full weeks before Mon 2026-12-21
  assert.equal(wed.today, "2026-12-23");
  assert.equal(wed.endDate, "2026-12-27"); // Sunday of current week
  assert.equal(wed.cells[0].date, "2025-12-29");
  assert.equal(wed.cells[0].col, 0);
  assert.equal(wed.cells[0].row, 0);
  assert.equal(wed.cells[363].date, "2026-12-27");
  assert.equal(wed.cells[363].col, HEATMAP_WEEKS - 1);
  assert.equal(wed.cells[363].row, 6);

  const futureWed = wed.cells.filter((cell) => cell.future);
  assert.deepEqual(
    futureWed.map((cell) => cell.date),
    ["2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27"],
  );
  assert.ok(futureWed.every((cell) => cell.level === "future" && cell.count === 0));
  assert.equal(wed.byDate.get("2026-12-23")?.future, false);
  assert.equal(wed.byDate.get("2026-12-23")?.level, 0);

  // Monday: 6 future days (Tue..Sun).
  const mon = buildHeatmap([], new Date("2026-12-21T10:00:00Z"));
  assert.equal(mon.cells.length, 364);
  assert.equal(mon.cells.filter((cell) => cell.future).length, 6);
  assert.equal(mon.byDate.get("2026-12-21")?.row, 0);
  assert.equal(mon.byDate.get("2026-12-21")?.future, false);

  // Sunday: 0 future days.
  const sun = buildHeatmap([], new Date("2026-12-27T10:00:00Z"));
  assert.equal(sun.cells.length, 364);
  assert.equal(sun.cells.filter((cell) => cell.future).length, 0);
  assert.equal(sun.endDate, "2026-12-27");
  assert.equal(sun.byDate.get("2026-12-27")?.row, 6);
});

test("#46: reconciles 100% with attendance() across all workout sources, duplicate IDs, and multi-session days", () => {
  const now = new Date("2026-12-26T12:00:00Z"); // Sat 2026-12-26
  const start = heatmapWindowStart(localDate(now)); // Mon 2025-12-29

  const wPreset = { ...workout("2026-12-14T08:00:00Z", [lift("leg_press", sets(100, 10))], "A"), title: "Workout A" };
  const wCustomSameDay = { ...workout("2026-12-14T17:30:00Z", [lift("copenhagen_plank", sets(null, 20))], "custom"), title: "Core" };
  const wThirdSameDay = { ...workout("2026-12-14T19:00:00Z", [lift("pull_up", sets(0, 8), "bw_plus")], "B"), title: "Workout B" };
  const wImport = { ...workout("2026-06-10T16:00:00Z", [lift("incline_db_press", sets(20, 10))], "import"), title: "Strong import" };
  const wFirstEdge = { ...workout(`${start}T12:00:00Z`, [lift("leg_press", sets(90, 10))], "A"), title: "Window start" };
  const wBeforeWindow = { ...workout(`${addDays(start, -1)}T12:00:00Z`, [lift("leg_press", sets(85, 10))], "A"), title: "Too old" };
  // Duplicate ID matching wImport (second occurrence on a different date must be ignored, matching attendance()).
  const wDuplicateId = { ...wImport, started_at: "2026-06-12T16:00:00Z", title: "Duplicate ignored" };

  // Pass unsorted with duplicate to verify both deduplication and intra-day chronological sorting.
  const list = [wCustomSameDay, wImport, wDuplicateId, wPreset, wThirdSameDay, wFirstEdge, wBeforeWindow];
  const grid = buildHeatmap(list, now);

  assert.equal(grid.activeDays, 3);
  assert.equal(grid.totalSessions, 5);
  assert.deepEqual(grid.trainingDates, [start, "2026-06-10", "2026-12-14"]);

  // Multi-session day: chronological order, count 3, intensity level 2.
  const busy = grid.byDate.get("2026-12-14");
  assert.ok(busy);
  assert.equal(busy.count, 3);
  assert.equal(busy.level, 2);
  assert.deepEqual(
    busy.workouts.map((entry) => entry.title),
    ["Workout A", "Core", "Workout B"],
  );

  // Single-session days have level 1; duplicate ID did not create a session on Jun 12.
  assert.equal(grid.byDate.get("2026-06-10")?.level, 1);
  assert.equal(grid.byDate.get("2026-06-12")?.count, 0);
  assert.equal(grid.byDate.get(start)?.level, 1);

  // Reconcile weekly totals for every week in the 52-week window against attendance().
  const weekly = new Map(attendance(list, "week", now).map((period) => [period.start, period.count]));
  for (let col = 0; col < HEATMAP_WEEKS; col++) {
    const weekStart = addDays(start, col * 7);
    let sum = 0;
    for (let row = 0; row < 7; row++) {
      sum += grid.cells[col * 7 + row].count;
    }
    assert.equal(sum, weekly.get(weekStart) ?? 0, `week ${weekStart} must match attendance()`);
  }

  // Reconcile full-month totals for every complete month inside [start, today].
  const monthly = new Map(attendance(list, "month", now).map((period) => [period.start, period.count]));
  for (let month = 1; month <= 12; month++) {
    const prefix = `2026-${String(month).padStart(2, "0")}`;
    const monthStart = `${prefix}-01`;
    const sum = grid.cells
      .filter((cell) => !cell.future && cell.date.startsWith(prefix))
      .reduce((acc, cell) => acc + cell.count, 0);
    assert.equal(sum, monthly.get(monthStart) ?? 0, `month ${prefix} must match attendance()`);
  }
});

test("#46: leap day (2024-02-29), local midnight, and Europe/Amsterdam spring/autumn DST transitions", () => {
  // Leap year window containing 2024-02-29 (Thursday = row 3).
  const leapNow = new Date("2024-03-03T12:00:00Z"); // Sun 2024-03-03
  const wLeap = { ...workout("2024-02-29T18:00:00Z", [lift("leg_press", sets(100, 10))], "A"), title: "Leap day" };
  const leapGrid = buildHeatmap([wLeap], leapNow);
  assert.equal(leapGrid.cells.length, 364);
  const leapCell = leapGrid.byDate.get("2024-02-29");
  assert.ok(leapCell);
  assert.equal(leapCell.row, 3, "2024-02-29 is Thursday (row 3)");
  assert.equal(leapCell.count, 1);
  assert.equal(leapCell.level, 1);
  // Weekly reconciliation across leap day.
  const leapWeek = attendance([wLeap], "week", leapNow).find((p) => p.start === "2024-02-26");
  assert.equal(leapWeek?.count, 1);

  // Europe/Amsterdam DST transitions in 2026:
  //   Spring forward: Sun 2026-03-29 (CET UTC+1 -> CEST UTC+2 at 01:00Z)
  //   Fall back:      Sun 2026-10-25 (CEST UTC+2 -> CET UTC+1 at 01:00Z)
  const dstWorkouts = [
    // 2026-03-28 23:59:59 CET -> Sat 2026-03-28
    { ...workout("2026-03-28T22:59:59Z", [lift("leg_press", sets(100, 10))], "A"), title: "Before spring midnight" },
    // 2026-03-29 00:00:00 CET -> Sun 2026-03-29
    { ...workout("2026-03-28T23:00:00Z", [lift("leg_press", sets(100, 10))], "B"), title: "Spring midnight" },
    // 2026-03-29 23:59:59 CEST -> still Sun 2026-03-29 (23-hour day)
    { ...workout("2026-03-29T21:59:59Z", [lift("pull_up", sets(0, 8), "bw_plus")], "custom"), title: "Spring late night" },
    // 2026-03-30 00:00:00 CEST -> Mon 2026-03-30
    { ...workout("2026-03-29T22:00:00Z", [lift("incline_db_press", sets(20, 10))], "A"), title: "After spring DST" },
    // 2026-10-24 23:59:59 CEST -> Sat 2026-10-24
    { ...workout("2026-10-24T21:59:59Z", [lift("leg_press", sets(100, 10))], "A"), title: "Before autumn midnight" },
    // 2026-10-25 00:00:00 CEST -> Sun 2026-10-25
    { ...workout("2026-10-24T22:00:00Z", [lift("leg_press", sets(100, 10))], "B"), title: "Autumn midnight" },
    // 2026-10-25 23:59:59 CET -> still Sun 2026-10-25 (25-hour day)
    { ...workout("2026-10-25T22:59:59Z", [lift("pull_up", sets(0, 8), "bw_plus")], "custom"), title: "Autumn late night" },
    // 2026-10-26 00:00:00 CET -> Mon 2026-10-26
    { ...workout("2026-10-25T23:00:00Z", [lift("incline_db_press", sets(20, 10))], "A"), title: "After autumn DST" },
  ];

  const dstNow = new Date("2026-11-01T12:00:00Z");
  const dstGrid = buildHeatmap(dstWorkouts, dstNow);

  assert.equal(dstGrid.byDate.get("2026-03-28")?.count, 1);
  assert.equal(dstGrid.byDate.get("2026-03-28")?.row, 5);
  assert.equal(dstGrid.byDate.get("2026-03-29")?.count, 2);
  assert.equal(dstGrid.byDate.get("2026-03-29")?.level, 2);
  assert.equal(dstGrid.byDate.get("2026-03-29")?.row, 6);
  assert.equal(dstGrid.byDate.get("2026-03-30")?.count, 1);
  assert.equal(dstGrid.byDate.get("2026-03-30")?.row, 0);

  assert.equal(dstGrid.byDate.get("2026-10-24")?.count, 1);
  assert.equal(dstGrid.byDate.get("2026-10-24")?.row, 5);
  assert.equal(dstGrid.byDate.get("2026-10-25")?.count, 2);
  assert.equal(dstGrid.byDate.get("2026-10-25")?.level, 2);
  assert.equal(dstGrid.byDate.get("2026-10-25")?.row, 6);
  assert.equal(dstGrid.byDate.get("2026-10-26")?.count, 1);
  assert.equal(dstGrid.byDate.get("2026-10-26")?.row, 0);

  // Confirm exact weekly reconciliation with attendance() across both DST weeks.
  const dstWeekly = new Map(attendance(dstWorkouts, "week", dstNow).map((p) => [p.start, p.count]));
  for (const weekStart of ["2026-03-23", "2026-03-30", "2026-10-19", "2026-10-26"]) {
    const startCol = Math.round(
      (Date.parse(`${weekStart}T00:00:00Z`) - Date.parse(`${dstGrid.startDate}T00:00:00Z`)) / (7 * 86_400_000),
    );
    const sum = dstGrid.cells
      .slice(startCol * 7, startCol * 7 + 7)
      .reduce((acc, cell) => acc + cell.count, 0);
    assert.equal(sum, dstWeekly.get(weekStart), `DST week ${weekStart} must match attendance()`);
  }
});

test("#46: empty history, old-only history, future workouts ignored, and summary label", () => {
  const now = new Date("2026-12-23T12:00:00Z"); // Wed
  const empty = buildHeatmap([], now);
  assert.equal(empty.activeDays, 0);
  assert.equal(empty.totalSessions, 0);
  assert.deepEqual(empty.trainingDates, []);
  assert.equal(defaultHeatmapDate(empty), "2026-12-23");
  assert.equal(
    heatmapSummaryLabel(empty),
    "Daily workouts from 29 Dec 2025 to 23 Dec 2026: 0 workouts on 0 days.",
  );

  // Workout older than 52 weeks and workout strictly after today are both excluded.
  const oldAndFuture = [
    workout("2024-01-10T10:00:00Z", [lift("leg_press", sets(100, 10))], "A"),
    workout("2026-12-25T10:00:00Z", [lift("leg_press", sets(100, 10))], "B"),
  ];
  assert.deepEqual(summarizeHeatmapDays(oldAndFuture, now), []);
  const grid = buildHeatmap(oldAndFuture, now);
  assert.equal(grid.totalSessions, 0);
  assert.equal(grid.byDate.get("2026-12-25")?.level, "future");
  assert.equal(grid.byDate.get("2026-12-25")?.count, 0);

  // Direct buildHeatmapGrid also protects future cells and deduplicates IDs defensively.
  const direct = buildHeatmapGrid(
    [
      { date: "2026-12-22", workouts: [{ id: "dup", title: "A" }, { id: "dup", title: "A2" }] },
      { date: "2026-12-25", workouts: [{ id: "fut", title: "Future" }] },
    ],
    "2026-12-23",
  );
  assert.equal(direct.totalSessions, 1);
  assert.equal(direct.activeDays, 1);
  assert.equal(direct.byDate.get("2026-12-22")?.count, 1);
  assert.equal(direct.byDate.get("2026-12-25")?.level, "future");
  assert.equal(
    heatmapSummaryLabel(direct),
    "Daily workouts from 29 Dec 2025 to 23 Dec 2026: 1 workout on 1 day.",
  );
});

test("#46: previous/next training-day stepper boundaries and default selection", () => {
  const dates = ["2026-02-04", "2026-06-15", "2026-12-20"];
  const grid = buildHeatmapGrid(
    dates.map((date, i) => ({ date, workouts: [{ id: `w-${i}`, title: `Workout ${i + 1}` }] })),
    "2026-12-23",
  );
  assert.equal(defaultHeatmapDate(grid), "2026-12-20");

  // At latest logged day: prev jumps to middle, next is null.
  assert.equal(stepTrainingDay(dates, "2026-12-20", "prev"), "2026-06-15");
  assert.equal(stepTrainingDay(dates, "2026-12-20", "next"), null);

  // At earliest logged day: prev is null, next jumps to middle.
  assert.equal(stepTrainingDay(dates, "2026-02-04", "prev"), null);
  assert.equal(stepTrainingDay(dates, "2026-02-04", "next"), "2026-06-15");

  // On an empty day between sessions: steps cleanly to surrounding training days.
  assert.equal(stepTrainingDay(dates, "2026-09-01", "prev"), "2026-06-15");
  assert.equal(stepTrainingDay(dates, "2026-09-01", "next"), "2026-12-20");

  // On today or a future date after latest logged day: prev jumps back to latest, next is null.
  assert.equal(stepTrainingDay(dates, "2026-12-23", "prev"), "2026-12-20");
  assert.equal(stepTrainingDay(dates, "2026-12-27", "prev"), "2026-12-20");
  assert.equal(stepTrainingDay(dates, "2026-12-27", "next"), null);

  // On an empty day before earliest logged day: prev is null, next jumps to earliest.
  assert.equal(stepTrainingDay(dates, "2026-01-01", "prev"), null);
  assert.equal(stepTrainingDay(dates, "2026-01-01", "next"), "2026-02-04");

  // Empty trainingDates: both directions null.
  assert.equal(stepTrainingDay([], "2026-12-23", "prev"), null);
  assert.equal(stepTrainingDay([], "2026-12-23", "next"), null);
});

test("#46: month labels never collide and never label future-only trailing months across full calendar years", () => {
  // Check every day of 2024 (leap) and 2026 (non-leap).
  for (const [start, count] of [
    ["2024-01-01", 366],
    ["2026-01-01", 365],
  ] as const) {
    for (let d = 0; d < count; d++) {
      const today = addDays(start, d);
      const grid = buildHeatmapGrid([], today);
      assert.equal(grid.cells.length, 364, `364 cells for ${today}`);
      assert.equal(grid.startDate, addDays(periodStart(today, "week"), -51 * 7));
      assert.ok(grid.monthLabels.length >= 11 && grid.monthLabels.length <= 13, `month labels for ${today}`);
      for (let i = 1; i < grid.monthLabels.length; i++) {
        const gap = grid.monthLabels[i].col - grid.monthLabels[i - 1].col;
        assert.ok(gap >= 4, `labels ${grid.monthLabels[i - 1].text} and ${grid.monthLabels[i].text} too close (${gap} cols) on ${today}`);
      }
      // Every column label must contain at least one non-future cell of that month.
      const last = grid.monthLabels[grid.monthLabels.length - 1];
      const colCells = grid.cells.slice(last.col * 7, last.col * 7 + 7);
      assert.ok(colCells.some((cell) => !cell.future), `last month label must not be future-only on ${today}`);
    }
  }

  // Specific check: Monday 2026-11-30 has 2026-12-01 in col 51 as future -> no "Dec" label at col 51.
  const nov30 = buildHeatmapGrid([], "2026-11-30");
  assert.notEqual(nov30.monthLabels[nov30.monthLabels.length - 1].col, 51);
  // Tuesday 2026-12-01 makes 2026-12-01 non-future -> "Dec" appears at col 51.
  const dec01 = buildHeatmapGrid([], "2026-12-01");
  assert.deepEqual(dec01.monthLabels[dec01.monthLabels.length - 1], { col: 51, text: "Dec" });
});

test("#46: heatmapCellAtSvgPoint maps cell centers, gaps, edges, and out-of-bounds cleanly", () => {
  // Exact centers of corners and interior cells.
  for (const [col, row] of [
    [0, 0],
    [0, 6],
    [25, 3],
    [51, 0],
    [51, 6],
  ]) {
    const { x, y } = heatmapCellRect(col, row);
    assert.equal(
      heatmapCellAtSvgPoint(x + HEATMAP_CELL / 2, y + HEATMAP_CELL / 2),
      col * 7 + row,
      `center of (${col}, ${row})`,
    );
  }

  // Mid-gap between col 10 and col 11 snaps cleanly without dead pixels.
  const col10 = heatmapCellRect(10, 2);
  assert.equal(heatmapCellAtSvgPoint(col10.x + HEATMAP_CELL + HEATMAP_GAP * 0.25, col10.y + 2), 10 * 7 + 2);
  assert.equal(heatmapCellAtSvgPoint(col10.x + HEATMAP_CELL + HEATMAP_GAP * 0.75, col10.y + 2), 11 * 7 + 2);

  // Just inside the 1-gap outer padding clamps to outer edge cells.
  assert.equal(heatmapCellAtSvgPoint(HEATMAP_LEFT - HEATMAP_GAP * 0.5, HEATMAP_TOP - HEATMAP_GAP * 0.5), 0);
  const last = heatmapCellRect(51, 6);
  assert.equal(
    heatmapCellAtSvgPoint(last.x + HEATMAP_CELL + HEATMAP_GAP * 0.5, last.y + HEATMAP_CELL + HEATMAP_GAP * 0.5),
    363,
  );

  // Out of bounds: month header, weekday labels, beyond right/bottom edges, non-finite.
  assert.equal(heatmapCellAtSvgPoint(HEATMAP_LEFT + 20, 8), null, "month label row");
  assert.equal(heatmapCellAtSvgPoint(4, HEATMAP_TOP + 10), null, "weekday label column");
  assert.equal(heatmapCellAtSvgPoint(HEATMAP_LEFT + 52 * HEATMAP_PITCH + 2, HEATMAP_TOP + 10), null, "past right edge");
  assert.equal(heatmapCellAtSvgPoint(HEATMAP_LEFT + 20, HEATMAP_TOP + 7 * HEATMAP_PITCH + 2), null, "past bottom edge");
  assert.equal(heatmapCellAtSvgPoint(Number.NaN, 20), null);
});
