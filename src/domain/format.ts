// Display formatting for loads, sets and dates. Decimals show a comma, as the
// owner's keyboard types them (ADR-013); input accepts both.

import { toHundredths } from "./decimal.ts";
import type { Target } from "./routines.ts";
import type { LoggedSet, MetricType, WorkoutSource } from "./types.ts";

/** Dates and attendance follow the owner's local calendar (§4). */
export const TIME_ZONE = "Europe/Amsterdam";

/** 7.75 → "7,75", 20 → "20", -12.5 → "-12,5". */
export function formatDecimal(value: number): string {
  return String(toHundredths(value)).replace(".", ",");
}

/** Signed delta with comma decimals and true minus sign: "+2,5 kg", "−0,6 kg", "0 kg". */
export function formatSignedDelta(delta: number, unit: string): string {
  const value = toHundredths(delta);
  if (value === 0) return `0 ${unit}`;
  const sign = value > 0 ? "+" : "−";
  return `${sign}${formatDecimal(Math.abs(value))} ${unit}`;
}

/** A load as a short label: "26", "BW", "BW +2,5", "BW −10", "–" when missing. */
export function formatLoad(metric: MetricType, weightKg: number | null): string {
  if (weightKg === null) return metric === "bw_plus" ? "BW ?" : "–";
  if (metric !== "bw_plus") return formatDecimal(weightKg);
  const kg = toHundredths(weightKg);
  if (kg === 0) return "BW";
  return kg > 0 ? `BW +${formatDecimal(kg)}` : `BW −${formatDecimal(-kg)}`;
}

/** One set as "26 × 10", "BW × 8" or "20 s". */
export function formatSet(metric: MetricType, set: LoggedSet): string {
  if (metric === "duration") return `${set.duration_sec ?? "–"} s`;
  return `${formatLoad(metric, set.weight_kg)} × ${set.reps ?? "–"}`;
}

/** A preset exercise's rep or hold range for the expanded title line: "8–10" or "15–20s" (#57). */
export function formatTarget(target: Target | null): string | null {
  if (!target) return null;
  const range = target.min === target.max ? String(target.min) : `${target.min}–${target.max}`;
  return target.unit === "seconds" ? `${range}s` : range;
}

const DATE = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
});

const SHORT_DATE = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  day: "numeric",
  month: "short",
  year: "numeric",
});

const TIME = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
});

/** "Thu 17 Dec 2026". */
export function formatDate(iso: string): string {
  return DATE.format(new Date(iso));
}

/** "17 Dec 2026". */
export function formatShortDate(iso: string): string {
  return SHORT_DATE.format(new Date(iso));
}

/** "18:05". */
export function formatTime(iso: string): string {
  return TIME.format(new Date(iso));
}

/** Seconds as "2:30" (rounded up, for rest countdowns and rest labels). */
export function formatClock(totalSeconds: number): string {
  const seconds = Math.max(0, Math.ceil(totalSeconds));
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
}

/**
 * Elapsed workout seconds as total minutes and seconds, floored and clamped
 * to "0:00" (e.g. "0:00", "24:18", "60:00", "75:12") (#25).
 */
export function formatElapsed(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds)) return "0:00";
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
}

/**
 * Compact duration for collapsed History rows (F14): floored elapsed time
 * ("0m", "<1m", "42m", "1h", "1h 15m"). Returns null for zero-length Strong
 * imports (`ended_at === started_at`), where `src/import/strong.ts` encodes
 * missing export duration as zero.
 */
export function formatDuration(
  startedAt: string,
  endedAt: string,
  source: WorkoutSource,
): string | null {
  const start = Date.parse(startedAt);
  const end = Date.parse(endedAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  const elapsedMs = end - start;
  if (source === "strong_import" && elapsedMs === 0) return null;
  const totalSeconds = Math.floor(elapsedMs / 1000);
  if (totalSeconds === 0) return "0m";
  if (totalSeconds < 60) return "<1m";
  const totalMinutes = Math.floor(totalSeconds / 60);
  if (totalMinutes < 60) return `${totalMinutes}m`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`;
}

/** A load with its unit, for labels: "20,25 kg", "BW", "BW +2,5 kg", "BW −10 kg". */
export function formatLoadWithUnit(metric: MetricType, weightKg: number): string {
  const kg = toHundredths(weightKg);
  if (metric !== "bw_plus") return `${formatDecimal(kg)} kg`;
  if (kg === 0) return "BW";
  return kg > 0 ? `BW +${formatDecimal(kg)} kg` : `BW −${formatDecimal(-kg)} kg`;
}

// Calendar dates (YYYY-MM-DD) are already local: format them in UTC so no
// zone shifts the day.
const CALENDAR = {
  day: new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" }),
  long: new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", year: "numeric" }),
  dayYear: new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }),
  weekday: new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "long" }),
  weekdayShort: new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short" }),
  dayMonth: new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "long" }),
  month: new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", month: "short" }),
  monthLong: new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", month: "long" }),
  monthYear: new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", month: "long", year: "numeric" }),
};

function calendar(date: string): Date {
  return new Date(`${date}T00:00:00Z`);
}

/** "2026-11-23" → "23 Nov". */
export function formatDay(date: string): string {
  return CALENDAR.day.format(calendar(date));
}

/** "2026-11-23" → "23 Nov 2026". */
export function formatDayYear(date: string): string {
  return CALENDAR.dayYear.format(calendar(date));
}

/** "23 Nov", with its year only when that isn't the year of `today` (YYYY-MM-DD). */
export function formatDayIn(date: string, today: string): string {
  return date.slice(0, 4) === today.slice(0, 4) ? formatDay(date) : formatDayYear(date);
}

/** "2026-12-27" → "Sunday 27 December". Joined here, because the comma differs between ICU versions. */
export function formatToday(date: string): string {
  return `${CALENDAR.weekday.format(calendar(date))} ${CALENDAR.dayMonth.format(calendar(date))}`;
}

/** "2026-11-23" → "Mon 23", for a row whose month stands beside it. */
export function formatWeekday(date: string): string {
  return `${CALENDAR.weekdayShort.format(calendar(date))} ${Number(date.slice(8))}`;
}

/** "Nov", with its year only when that isn't the year of `today` (YYYY-MM-DD). */
export function formatMonthIn(date: string, today: string): string {
  const month = formatMonthShort(date);
  return date.slice(0, 4) === today.slice(0, 4) ? month : `${month} ${date.slice(0, 4)}`;
}

/** "2026-11-23" → "Mon 23 Nov 2026". */
export function formatCalendarDate(date: string): string {
  return CALENDAR.long.format(calendar(date));
}

/** "2026-11-01" → "Nov". */
export function formatMonthShort(date: string): string {
  return CALENDAR.month.format(calendar(date));
}

/** "2026-11-01" → "November 2026". */
export function formatMonth(date: string): string {
  return CALENDAR.monthYear.format(calendar(date));
}

/** "2026-11-01" → "November". */
export function formatMonthName(date: string): string {
  return CALENDAR.monthLong.format(calendar(date));
}

/** "2026-12" → "December" in the year of `today`, else "December 2025" (M4). */
export function formatMonthHeading(month: string, today: string): string {
  return month.slice(0, 4) === today.slice(0, 4)
    ? formatMonthName(`${month}-01`)
    : formatMonth(`${month}-01`);
}

/** "2026-03-15" → "Mar 2026". */
export function formatMonthYearShort(date: string): string {
  return `${formatMonthShort(date)} ${date.slice(0, 4)}`;
}
