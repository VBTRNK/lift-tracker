// Attendance by week, month and year (private plan §4 "Attendance", ADR-015).

import { deduplicateWorkouts } from "./history.ts";
import type { Workout } from "./types.ts";

export const TIME_ZONE = "Europe/Amsterdam";

/** How many recent periods Home's attendance chart displays. */
export const ATTENDANCE_CHART_PERIODS = 12;

export type AttendanceUnit = "week" | "month" | "year";

export interface AttendancePeriod {
  /** First local date of the period, YYYY-MM-DD (a Monday, the 1st, or 1 January). */
  start: string;
  /** Distinct finished workouts that started in the period. */
  count: number;
  /** The period that contains `now` and isn't over yet. */
  partial: boolean;
}

const localDateFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** The local calendar date of an instant in Europe/Amsterdam, YYYY-MM-DD. */
export function localDate(at: Date | string): string {
  const date = typeof at === "string" ? new Date(at) : at;
  if (Number.isNaN(date.getTime())) throw new Error(`Not a date: ${at}`);
  const parts = localDateFormat.formatToParts(date);
  const part = (type: string) => parts.find((p) => p.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/**
 * The workouts that count on `today` (YYYY-MM-DD): distinct ones that started
 * then or earlier, oldest first. One dated later, such as an import, waits.
 */
export function counted<T extends Pick<Workout, "id" | "started_at">>(workouts: readonly T[], today: string): T[] {
  return deduplicateWorkouts(workouts).filter((workout) => localDate(workout.started_at) <= today);
}

// Calendar arithmetic on YYYY-MM-DD strings, done in UTC so no clock or zone
// can shift a day.
function toUtc(date: string): Date {
  return new Date(`${date}T00:00:00Z`);
}

function fromUtc(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  const next = toUtc(date);
  next.setUTCDate(next.getUTCDate() + days);
  return fromUtc(next);
}

export function periodStart(date: string, unit: AttendanceUnit): string {
  if (unit === "year") return `${date.slice(0, 4)}-01-01`;
  if (unit === "month") return `${date.slice(0, 7)}-01`;
  const weekday = (toUtc(date).getUTCDay() + 6) % 7; // Monday is 0
  return addDays(date, -weekday);
}

export function nextPeriod(start: string, unit: AttendanceUnit): string {
  if (unit === "week") return addDays(start, 7);
  const next = toUtc(start);
  if (unit === "year") next.setUTCFullYear(next.getUTCFullYear() + 1);
  else next.setUTCMonth(next.getUTCMonth() + 1);
  return fromUtc(next);
}

/** Number of `unit` periods overlapping the inclusive local date range `[from, to]`. */
export function countPeriods(from: string, to: string, unit: AttendanceUnit): number {
  if (from > to) return 0;
  const first = periodStart(from, unit);
  const last = periodStart(to, unit);
  let count = 0;
  for (let start = first; start <= last; start = nextPeriod(start, unit)) {
    count++;
  }
  return count;
}

export interface AttendanceSummary {
  /** Periods from the first workout's to the current one, the current included. */
  periods: number;
  /** Complete periods with at least one workout. */
  active: number;
  /** Complete periods with none. */
  empty: number;
  /** The current, unfinished period, if `attendance` returned one. */
  current: AttendancePeriod | null;
}

/** Totals over `attendance`'s periods; the partial period counts as neither active nor empty. */
export function summarizeAttendance(periods: readonly AttendancePeriod[]): AttendanceSummary {
  const complete = periods.filter((period) => !period.partial);
  const active = complete.filter((period) => period.count > 0).length;
  return {
    periods: periods.length,
    active,
    empty: complete.length - active,
    current: periods.find((period) => period.partial) ?? null,
  };
}

/**
 * Counts distinct finished workouts by their local start date, from the
 * first workout's period to the period containing `now`, with zero for
 * periods without any. Two workouts on one day count twice. The current
 * period is marked partial. Every source counts. No workouts: no periods.
 */
export function attendance(
  workouts: readonly Pick<Workout, "id" | "started_at">[],
  unit: AttendanceUnit,
  now: Date,
): AttendancePeriod[] {
  const seen = new Set<string>();
  const counts = new Map<string, number>();
  for (const workout of workouts) {
    if (seen.has(workout.id)) continue;
    seen.add(workout.id);
    const start = periodStart(localDate(workout.started_at), unit);
    counts.set(start, (counts.get(start) ?? 0) + 1);
  }
  if (counts.size === 0) return [];
  const starts = [...counts.keys()].sort();
  const current = periodStart(localDate(now), unit);
  const last = starts[starts.length - 1] > current ? starts[starts.length - 1] : current;
  const periods: AttendancePeriod[] = [];
  for (let start = starts[0]; start <= last; start = nextPeriod(start, unit)) {
    periods.push({
      start,
      count: counts.get(start) ?? 0,
      partial: start === current,
    });
  }
  return periods;
}
