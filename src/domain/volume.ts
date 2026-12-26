// Weekly working-set volume by primary muscle group (#36, W4-13, ADR-007, ADR-015).
// Relative imports only so Node unit tests run directly (ADR-011).

import { addDays, localDate, periodStart } from "./attendance.ts";
import { CATALOGUE, countsTowardRecords, MUSCLE_GROUPS, type MuscleGroup } from "./catalogue.ts";
import { formatDay, formatDayYear, formatDecimal } from "./format.ts";
import type { Workout } from "./types.ts";

export type VolumeGroup = MuscleGroup | "Other";

export type VolumeWindow = "this_week" | "last_week" | "four_week_avg";

export const VOLUME_WINDOWS: readonly { id: VolumeWindow; label: string }[] = [
  { id: "this_week", label: "This week" },
  { id: "last_week", label: "Last week" },
  { id: "four_week_avg", label: "4w avg" },
];

export interface VolumeGroupRow {
  group: VolumeGroup;
  /**
   * Working sets in this group: exact integer for `this_week` and `last_week`,
   * or trailing 28-day total divided by 4 (rounded to 1 decimal) for `four_week_avg`.
   */
  sets: number;
}

export interface VolumeWindowSummary {
  window: VolumeWindow;
  /** Inclusive start date YYYY-MM-DD in Europe/Amsterdam. */
  startDate: string;
  /** Inclusive end date YYYY-MM-DD in Europe/Amsterdam. */
  endDate: string;
  /** Total working sets across all counted groups in the window (raw integer). */
  totalSets: number;
  /**
   * Fixed anatomical groups in order, plus `"Other"` appended only when its
   * count in this window is greater than zero.
   */
  rows: VolumeGroupRow[];
}

export type WeeklyVolume = Record<VolumeWindow, VolumeWindowSummary>;

/**
 * Primary volume group for an exercise ID (`1 working set = 1 set`, Decision 5A).
 * Returns `null` for non-record cardio exercises (such as `treadmill`). Custom
 * (`custom:`) and unmapped imported (`strong:`) exercises fall under `"Other"`
 * because unknown IDs count toward records by default (`countsTowardRecords`, N9).
 */
export function volumeGroupFor(exerciseId: string): VolumeGroup | null {
  if (!countsTowardRecords(exerciseId)) return null;
  return CATALOGUE.get(exerciseId)?.muscle_group ?? "Other";
}

function roundOneDecimalQuarter(rawSets: number): number {
  return Math.round((rawSets * 10) / 4) / 10;
}

function emptyCounts(): Record<VolumeGroup, number> {
  return {
    Chest: 0,
    Back: 0,
    Shoulders: 0,
    Arms: 0,
    Quads: 0,
    Hamstrings: 0,
    Calves: 0,
    Core: 0,
    Other: 0,
  };
}

function buildWindowSummary(
  window: VolumeWindow,
  startDate: string,
  endDate: string,
  rawCounts: Record<VolumeGroup, number>,
): VolumeWindowSummary {
  const average = window === "four_week_avg";
  let totalSets = 0;
  const rows: VolumeGroupRow[] = MUSCLE_GROUPS.map((group) => {
    const raw = rawCounts[group];
    totalSets += raw;
    return { group, sets: average ? roundOneDecimalQuarter(raw) : raw };
  });
  const otherRaw = rawCounts.Other;
  if (otherRaw > 0) {
    totalSets += otherRaw;
    rows.push({ group: "Other", sets: average ? roundOneDecimalQuarter(otherRaw) : otherRaw });
  }
  return { window, startDate, endDate, totalSets, rows };
}

/**
 * Aggregates working sets by primary muscle group across the three volume
 * windows anchored on `now` in `Europe/Amsterdam` (Monday-start weeks,
 * matching `attendance.ts`):
 * - `this_week`: current Monday through `today` (exact sets so far)
 * - `last_week`: previous complete Monday–Sunday week (exact sets)
 * - `four_week_avg`: trailing 28 calendar days ending `today`, divided by 4
 *   (rounded to 1 decimal when fractional)
 *
 * Excludes warm-ups, non-record exercises (`!countsTowardRecords`), and
 * workouts strictly after `today`. Deduplicates by workout ID (first
 * occurrence wins) and counts every workout source using `entry.exercise_id`.
 */
export function summarizeWeeklyVolume(
  workouts: readonly Pick<Workout, "id" | "started_at" | "exercises">[],
  now: Date,
): WeeklyVolume {
  const today = localDate(now);
  const currentWeekStart = periodStart(today, "week");
  const lastWeekStart = addDays(currentWeekStart, -7);
  const lastWeekEnd = addDays(currentWeekStart, -1);
  const fourWeekStart = addDays(today, -27);

  const thisWeekCounts = emptyCounts();
  const lastWeekCounts = emptyCounts();
  const fourWeekCounts = emptyCounts();

  const seen = new Set<string>();
  for (const workout of workouts) {
    if (seen.has(workout.id)) continue;
    seen.add(workout.id);
    const date = localDate(workout.started_at);
    const inThisWeek = date >= currentWeekStart && date <= today;
    const inLastWeek = date >= lastWeekStart && date <= lastWeekEnd;
    const inFourWeek = date >= fourWeekStart && date <= today;
    if (!inThisWeek && !inLastWeek && !inFourWeek) continue;

    for (const entry of workout.exercises) {
      const group = volumeGroupFor(entry.exercise_id);
      if (group === null) continue;
      let working = 0;
      for (const set of entry.sets) {
        if (!set.is_warmup) working++;
      }
      if (working === 0) continue;
      if (inThisWeek) thisWeekCounts[group] += working;
      if (inLastWeek) lastWeekCounts[group] += working;
      if (inFourWeek) fourWeekCounts[group] += working;
    }
  }

  return {
    this_week: buildWindowSummary("this_week", currentWeekStart, today, thisWeekCounts),
    last_week: buildWindowSummary("last_week", lastWeekStart, lastWeekEnd, lastWeekCounts),
    four_week_avg: buildWindowSummary("four_week_avg", fourWeekStart, today, fourWeekCounts),
  };
}

function formatDateSpan(
  startDate: string,
  endDate: string,
  withEndYear: boolean,
  separator: string,
): string {
  if (startDate === endDate) return withEndYear ? formatDayYear(startDate) : formatDay(startDate);
  const sameYear = startDate.slice(0, 4) === endDate.slice(0, 4);
  if (sameYear) {
    return `${formatDay(startDate)}${separator}${withEndYear ? formatDayYear(endDate) : formatDay(endDate)}`;
  }
  return `${formatDayYear(startDate)}${separator}${formatDayYear(endDate)}`;
}

/** Terse unit and date-range subtitle shown above the volume chart. */
export function volumeWindowCaption(summary: VolumeWindowSummary): string {
  const unit = summary.window === "four_week_avg" ? "Sets / week" : "Working sets";
  return `${unit} · ${formatDateSpan(summary.startDate, summary.endDate, false, " – ")}`;
}

/** Descriptive text alternative for the horizontal bar chart SVG (`aria-label`). */
export function volumeSummaryLabel(summary: VolumeWindowSummary): string {
  const windowLabel =
    summary.window === "this_week"
      ? "This week"
      : summary.window === "last_week"
        ? "Last week"
        : "4w avg";
  const prefix =
    summary.window === "four_week_avg"
      ? "Average weekly working sets by muscle group"
      : "Working sets by muscle group";
  const span = formatDateSpan(summary.startDate, summary.endDate, true, " to ");
  const list = summary.rows.map((row) => `${row.group} ${formatDecimal(row.sets)}`).join(", ");
  return `${prefix}, ${windowLabel} (${span}): ${list}.`;
}
