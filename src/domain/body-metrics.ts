// Weigh-ins: parsing the quick form and the graph's ranges (private plan §4
// "Weight", B7, D4, ADR-015).

import { addDays } from "./attendance.ts";
import { parseDecimal } from "./decimal.ts";
import type { BodyMetric } from "./types.ts";

export const MAX_WEIGHT_KG = 500;
export const MAX_WAIST_CM = 300;

/** The form as typed. A blank field isn't submitted and keeps the stored value. */
export interface WeighInInput {
  date: string;
  weight: string;
  waist: string;
}

/** Only the submitted fields: the upsert names these columns and no others (B7). */
export type WeighIn = { logged_date: string } & (
  | { weight_kg: number; waist_cm?: number }
  | { weight_kg?: number; waist_cm: number }
);

export type WeighInErrors = Partial<Record<"date" | "weight" | "waist" | "form", string>>;

export type WeighInParse = { ok: true; value: WeighIn } | { ok: false; errors: WeighInErrors };

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A real calendar date as YYYY-MM-DD. */
export function isCalendarDate(text: string): boolean {
  if (!DATE.test(text)) return false;
  const parsed = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === text;
}

function parseAmount(text: string, max: number, decimals: 1 | 2, unit: string): { value: number | null } | { error: string } {
  const parsed = parseDecimal(text);
  if (!parsed.ok) return { error: `Type a number in ${unit}, like ${decimals === 2 ? "80,25" : "85,5"}.` };
  const value = parsed.value;
  if (value === null) return { value: null };
  if (value <= 0 || value > max) return { error: `Type a number above 0 and up to ${max} ${unit}.` };
  if (decimals === 1 && !Number.isInteger(Math.round(value * 100) / 10)) {
    return { error: `Use at most one decimal for ${unit}.` };
  }
  return { value };
}

/**
 * Checks the quick form. The date is a real date no later than `today`
 * (Europe/Amsterdam); weight and waist take up to one decimal, comma
 * or point; at least one of them is filled in (D4).
 */
export function parseWeighIn(input: WeighInInput, today: string): WeighInParse {
  const errors: WeighInErrors = {};
  const date = input.date.trim();
  if (!isCalendarDate(date)) errors.date = "Pick a date.";
  else if (date > today) errors.date = "Pick today or an earlier date.";
  const weight = parseAmount(input.weight, MAX_WEIGHT_KG, 1, "kg");
  if ("error" in weight) errors.weight = weight.error;
  const waist = parseAmount(input.waist, MAX_WAIST_CM, 1, "cm");
  if ("error" in waist) errors.waist = waist.error;
  const weightKg = "value" in weight ? weight.value : null;
  const waistCm = "value" in waist ? waist.value : null;
  if (!errors.weight && !errors.waist && weightKg === null && waistCm === null) {
    errors.form = "Type a weight, a waist, or both.";
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  const value = { logged_date: date } as WeighIn;
  if (weightKg !== null) value.weight_kg = weightKg;
  if (waistCm !== null) value.waist_cm = waistCm;
  return { ok: true, value };
}

export type BodyMetricKind = "weight" | "waist";

export const BODY_METRIC_KINDS: readonly { id: BodyMetricKind; label: string }[] = [
  { id: "weight", label: "Weight" },
  { id: "waist", label: "Waist" },
];

export function isBodyMetricKind(value: unknown): value is BodyMetricKind {
  return value === "weight" || value === "waist";
}

export interface ClearMetricRequest {
  date: string;
  metric: BodyMetricKind;
  expectedValue: number;
}

/**
 * Validates the arguments for clearing one metric on a two-metric day (F6,
 * R1-4). `expectedValue` must match the raw stored numeric precision: up to 2
 * decimals for weight (legacy `numeric(5, 2)`) and up to 1 decimal for waist
 * (`numeric(5, 1)`).
 */
export function parseClearMetricRequest(
  date: unknown,
  metric: unknown,
  expectedValue: unknown,
): ClearMetricRequest | null {
  if (typeof date !== "string" || !isCalendarDate(date)) return null;
  if (!isBodyMetricKind(metric)) return null;
  if (typeof expectedValue !== "number" || !Number.isFinite(expectedValue)) return null;
  const max = metric === "weight" ? MAX_WEIGHT_KG : MAX_WAIST_CM;
  if (expectedValue <= 0 || expectedValue > max) return null;
  const decimals = metric === "weight" ? 2 : 1;
  if (Number(expectedValue.toFixed(decimals)) !== expectedValue) return null;
  return { date, metric, expectedValue };
}

export type WeightRange = "30d" | "90d" | "6m" | "all";

export const WEIGHT_RANGES: readonly { id: WeightRange; label: string }[] = [
  { id: "30d", label: "30D" },
  { id: "90d", label: "90D" },
  { id: "6m", label: "6M" },
  { id: "all", label: "All" },
];

/** The day before the same day `months` earlier, clamped to the month's end. */
function monthsBack(date: string, months: number): string {
  const [year, month, day] = date.split("-").map(Number);
  const target = new Date(Date.UTC(year, month - 1 - months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return addDays(target.toISOString().slice(0, 10), 1);
}

/**
 * The first inclusive calendar date (Europe/Amsterdam) a range shows, ending
 * today: 30D and 90D count today as one of their days, 6M starts the day after
 * the same date six months ago, and All starts at the first reading for the
 * selected metric (falling back to today when none exists).
 */
export function rangeStart(
  range: WeightRange,
  today: string,
  metrics: readonly BodyMetric[],
  metric: BodyMetricKind = "weight",
): string {
  switch (range) {
    case "30d":
      return addDays(today, -29);
    case "90d":
      return addDays(today, -89);
    case "6m":
      return monthsBack(today, 6);
    case "all": {
      const hasValue = (row: BodyMetric) =>
        metric === "waist" ? row.waist_cm !== null : row.weight_kg !== null;
      const first = metrics
        .filter(hasValue)
        .reduce<string | null>((min, row) => (min === null || row.logged_date < min ? row.logged_date : min), null);
      return first === null || first > today ? today : first;
    }
  }
}
