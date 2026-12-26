// Rolling 52-week daily training heatmap (#46, W4-11, ADR-015).
// Relative imports only so Node unit tests run directly (ADR-011).

import { addDays, localDate, periodStart } from "./attendance.ts";
import { formatDayYear, formatMonthShort } from "./format.ts";
import { compareByStart } from "./history.ts";
import type { Workout } from "./types.ts";

/** Exact 52 Monday–Sunday columns (Decision 4A, N6): 51 prior weeks + current week. */
export const HEATMAP_WEEKS = 52;
export const HEATMAP_DAYS = HEATMAP_WEEKS * 7;

// SVG geometry in viewBox units (`0 0 360 68`), shared by the renderer and
// pointer hit-testing so zero inline styles are needed (ADR-009, ADR-015).
export const HEATMAP_WIDTH = 360;
export const HEATMAP_HEIGHT = 68;
export const HEATMAP_LEFT = 15;
export const HEATMAP_TOP = 18;
export const HEATMAP_CELL = 5.2;
export const HEATMAP_GAP = 1.3;
export const HEATMAP_PITCH = HEATMAP_CELL + HEATMAP_GAP;

export interface HeatmapWorkout {
  id: string;
  title: string;
}

export interface HeatmapDaySummary {
  /** Local calendar date YYYY-MM-DD in Europe/Amsterdam. */
  date: string;
  /** Distinct workouts started on this date, oldest first. */
  workouts: HeatmapWorkout[];
}

export type HeatmapLevel = 0 | 1 | 2 | "future";

export interface HeatmapCell {
  date: string;
  /** Column index `0..51` (oldest week to current week). */
  col: number;
  /** Weekday row `0..6` (Monday = 0 .. Sunday = 6). */
  row: number;
  future: boolean;
  level: HeatmapLevel;
  count: number;
  workouts: readonly HeatmapWorkout[];
}

export interface HeatmapMonthLabel {
  col: number;
  text: string;
}

export interface HeatmapGrid {
  /** Monday of column 0 (earliest date in the 52-week grid). */
  startDate: string;
  /** Sunday of column 51 (latest cell in the 52-week grid). */
  endDate: string;
  /** Anchor date (`Europe/Amsterdam`) dividing past/today from future cells. */
  today: string;
  /** Exact 364 cells in column-major order (`index = col * 7 + row`). */
  cells: readonly HeatmapCell[];
  byDate: ReadonlyMap<string, HeatmapCell>;
  /** Sorted ascending YYYY-MM-DD dates with at least one workout in the window. */
  trainingDates: readonly string[];
  activeDays: number;
  totalSessions: number;
  monthLabels: readonly HeatmapMonthLabel[];
}

/** First Monday of the 52-week rolling window containing `today`. */
export function heatmapWindowStart(today: string): string {
  const currentWeekStart = periodStart(today, "week");
  return addDays(currentWeekStart, -(HEATMAP_WEEKS - 1) * 7);
}

/**
 * Compact server-side projection for the 52-week heatmap window (`startDate`
 * through `today` in Europe/Amsterdam). Deduplicates by workout ID (first
 * occurrence wins, matching `attendance()`), includes every source, and omits
 * exercises/sets so only `{ date, workouts: { id, title }[] }` crosses RSC.
 */
export function summarizeHeatmapDays(
  workouts: readonly Pick<Workout, "id" | "started_at" | "title">[],
  now: Date,
): HeatmapDaySummary[] {
  const today = localDate(now);
  const startDate = heatmapWindowStart(today);
  const seen = new Set<string>();
  const byDate = new Map<string, Pick<Workout, "id" | "started_at" | "title">[]>();

  for (const workout of workouts) {
    if (seen.has(workout.id)) continue;
    seen.add(workout.id);
    const date = localDate(workout.started_at);
    if (date < startDate || date > today) continue;
    const list = byDate.get(date);
    if (list) list.push(workout);
    else byDate.set(date, [workout]);
  }

  return [...byDate.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, entries]) => ({
      date,
      workouts: [...entries]
        .sort(compareByStart)
        .map((workout) => ({ id: workout.id, title: workout.title })),
    }));
}

/**
 * Builds the 52-column × 7-row heatmap grid from compact per-day summaries.
 * Cells strictly after `today` are always marked `future` with zero workouts.
 */
export function buildHeatmapGrid(
  days: readonly HeatmapDaySummary[],
  today: string,
): HeatmapGrid {
  const currentWeekStart = periodStart(today, "week");
  const startDate = addDays(currentWeekStart, -(HEATMAP_WEEKS - 1) * 7);
  const endDate = addDays(currentWeekStart, 6);

  const byDay = new Map<string, HeatmapWorkout[]>();
  const seenIds = new Set<string>();
  for (const day of days) {
    if (day.date < startDate || day.date > today) continue;
    for (const entry of day.workouts) {
      if (seenIds.has(entry.id)) continue;
      seenIds.add(entry.id);
      const list = byDay.get(day.date);
      if (list) list.push(entry);
      else byDay.set(day.date, [entry]);
    }
  }

  const cells: HeatmapCell[] = [];
  const byDate = new Map<string, HeatmapCell>();
  const trainingDates: string[] = [];
  const monthLabels: HeatmapMonthLabel[] = [];
  let activeDays = 0;
  let totalSessions = 0;

  for (let col = 0; col < HEATMAP_WEEKS; col++) {
    let monthStartInCol: string | null = null;
    for (let row = 0; row < 7; row++) {
      const date = addDays(startDate, col * 7 + row);
      const future = date > today;
      const workouts = future ? [] : (byDay.get(date) ?? []);
      const count = workouts.length;
      const level: HeatmapLevel = future ? "future" : count === 0 ? 0 : count === 1 ? 1 : 2;
      const cell: HeatmapCell = { date, col, row, future, level, count, workouts };
      cells.push(cell);
      byDate.set(date, cell);
      if (count > 0) {
        activeDays++;
        totalSessions += count;
        trainingDates.push(date);
      }
      if (!future && date.endsWith("-01") && monthStartInCol === null) {
        monthStartInCol = date;
      }
    }
    if (monthStartInCol !== null) {
      monthLabels.push({ col, text: formatMonthShort(monthStartInCol) });
    }
  }

  // Only label the partial leading month at col 0 when there are at least 4
  // columns before the next month label so labels never collide.
  if (monthLabels.length === 0 || monthLabels[0].col >= 4) {
    monthLabels.unshift({ col: 0, text: formatMonthShort(startDate) });
  }

  return {
    startDate,
    endDate,
    today,
    cells,
    byDate,
    trainingDates,
    activeDays,
    totalSessions,
    monthLabels,
  };
}

/** Direct builder from full workouts and `now` (convenient for tests and reuse). */
export function buildHeatmap(
  workouts: readonly Pick<Workout, "id" | "started_at" | "title">[],
  now: Date,
): HeatmapGrid {
  return buildHeatmapGrid(summarizeHeatmapDays(workouts, now), localDate(now));
}

/** Latest logged training day in the 52-week window, or `today` when none exist. */
export function defaultHeatmapDate(grid: HeatmapGrid): string {
  return grid.trainingDates.length > 0
    ? grid.trainingDates[grid.trainingDates.length - 1]
    : grid.today;
}

/**
 * Jumps from `currentDate` to the nearest strictly earlier (`prev`) or strictly
 * later (`next`) logged training day, returning `null` at the boundary. Works
 * cleanly whether `currentDate` is a training day, an empty day, or a future day.
 */
export function stepTrainingDay(
  trainingDates: readonly string[],
  currentDate: string,
  direction: "prev" | "next",
): string | null {
  if (direction === "prev") {
    for (let i = trainingDates.length - 1; i >= 0; i--) {
      if (trainingDates[i] < currentDate) return trainingDates[i];
    }
    return null;
  }
  for (let i = 0; i < trainingDates.length; i++) {
    if (trainingDates[i] > currentDate) return trainingDates[i];
  }
  return null;
}

/** Top-left SVG coordinate of a cell inside `0 0 360 68`. */
export function heatmapCellRect(col: number, row: number): { x: number; y: number } {
  return {
    x: HEATMAP_LEFT + col * HEATMAP_PITCH,
    y: HEATMAP_TOP + row * HEATMAP_PITCH,
  };
}

/**
 * Maps SVG viewBox coordinates `(svgX, svgY)` to the nearest cell index
 * (`0..363`) within the 52 × 7 cell area (including cell gaps and one gap width
 * of outer padding), or `null` outside the grid.
 */
export function heatmapCellAtSvgPoint(svgX: number, svgY: number): number | null {
  if (!Number.isFinite(svgX) || !Number.isFinite(svgY)) return null;
  const gridRight = HEATMAP_LEFT + (HEATMAP_WEEKS - 1) * HEATMAP_PITCH + HEATMAP_CELL;
  const gridBottom = HEATMAP_TOP + 6 * HEATMAP_PITCH + HEATMAP_CELL;
  if (
    svgX < HEATMAP_LEFT - HEATMAP_GAP ||
    svgX > gridRight + HEATMAP_GAP ||
    svgY < HEATMAP_TOP - HEATMAP_GAP ||
    svgY > gridBottom + HEATMAP_GAP
  ) {
    return null;
  }
  const col = Math.min(
    HEATMAP_WEEKS - 1,
    Math.max(0, Math.floor((svgX - HEATMAP_LEFT + HEATMAP_GAP / 2) / HEATMAP_PITCH)),
  );
  const row = Math.min(
    6,
    Math.max(0, Math.floor((svgY - HEATMAP_TOP + HEATMAP_GAP / 2) / HEATMAP_PITCH)),
  );
  return col * 7 + row;
}

/** Descriptive text alternative for the heatmap SVG (`aria-label`). */
export function heatmapSummaryLabel(grid: HeatmapGrid): string {
  const workoutsWord = grid.totalSessions === 1 ? "workout" : "workouts";
  const daysWord = grid.activeDays === 1 ? "day" : "days";
  return `Daily workouts from ${formatDayYear(grid.startDate)} to ${formatDayYear(grid.today)}: ${grid.totalSessions} ${workoutsWord} on ${grid.activeDays} ${daysWord}.`;
}
