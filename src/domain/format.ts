// Display formatting for loads, sets and dates. Decimals show a comma, as the
// owner's keyboard types them (ADR-013); input accepts both.

import { toHundredths } from "./decimal.ts";
import type { LoggedSet, MetricType } from "./types.ts";

/** Dates and attendance follow the owner's local calendar (§4). */
export const TIME_ZONE = "Europe/Amsterdam";

/** 7.75 → "7,75", 20 → "20", -12.5 → "-12,5". */
export function formatDecimal(value: number): string {
  return String(toHundredths(value)).replace(".", ",");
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

/** Seconds as "2:30". */
export function formatClock(totalSeconds: number): string {
  const seconds = Math.max(0, Math.ceil(totalSeconds));
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
}

/** A load with its unit, for labels: "20,25 kg", "BW", "BW +2,5 kg", "BW −10 kg". */
export function formatLoadWithUnit(metric: MetricType, weightKg: number): string {
  const kg = toHundredths(weightKg);
  if (metric !== "bw_plus") return `${formatDecimal(kg)} kg`;
  if (kg === 0) return "BW";
  return kg > 0 ? `BW +${formatDecimal(kg)} kg` : `BW −${formatDecimal(-kg)} kg`;
}
