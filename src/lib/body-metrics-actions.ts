// Core body-metrics Server Action logic and UI state helpers (F6, R1-4,
// ADR-015). Free of Next.js imports so unit and local Supabase tests exercise
// the exact production queries and result mapping (ADR-011).

import {
  isCalendarDate,
  parseClearMetricRequest,
  parseWeighIn,
  type BodyMetricKind,
  type WeighInErrors,
} from "../domain/body-metrics.ts";
import { formatCalendarDate } from "../domain/format.ts";
import type { BodyMetric } from "../domain/types.ts";

export type BodyMetricDenied = { status: "denied"; signedOut: boolean };

export type SaveWeighInResult =
  | { status: "saved"; date: string }
  | { status: "invalid"; errors: WeighInErrors }
  | { status: "error" }
  | BodyMetricDenied;

export type DeleteWeighInResult =
  | { status: "deleted" }
  | { status: "missing" }
  | { status: "error" }
  | BodyMetricDenied;

export type ClearWeighInMetricResult =
  | { status: "cleared"; date: string; metric: BodyMetricKind }
  | { status: "stale" }
  | { status: "invalid" }
  | { status: "error" }
  | BodyMetricDenied;

export interface BodyMetricsDbClient {
  schema(name: "lift_tracker"): {
    from(table: "body_metrics"): {
      upsert(
        values: Record<string, unknown>,
        options: { onConflict: string },
      ): PromiseLike<{ error: unknown }>;
      update(values: Record<string, unknown>): {
        eq(column: string, value: unknown): {
          eq(column: string, value: unknown): {
            not(column: string, operator: string, value: unknown): {
              select(columns: string): PromiseLike<{ data: unknown[] | null; error: unknown }>;
            };
          };
        };
      };
      delete(): {
        eq(column: string, value: unknown): {
          select(columns: string): PromiseLike<{ data: unknown[] | null; error: unknown }>;
        };
      };
    };
  };
}

export type BodyMetricAccess<C extends BodyMetricsDbClient = BodyMetricsDbClient> =
  | { state: "owner"; supabase: C }
  | { state: "signed_out" }
  | { state: "no_access" }
  | { state: "unavailable" }
  | { state: "unconfigured" };

/**
 * Maps non-owner access states fail-closed (R1-1): signed-out and off-list
 * sessions return `denied`, while unavailable or unconfigured backend
 * dependencies return `error` without issuing any DB write or revalidation.
 */
function nonOwnerAccessResult(
  access: Exclude<BodyMetricAccess, { state: "owner" }>,
): { status: "error" } | BodyMetricDenied {
  if (access.state === "unavailable" || access.state === "unconfigured") {
    return { status: "error" };
  }
  return { status: "denied", signedOut: access.state === "signed_out" };
}

function field(input: unknown, name: string): string {
  if (typeof input !== "object" || input === null) return "";
  const value = (input as Record<string, unknown>)[name];
  return typeof value === "string" ? value : "";
}

/**
 * Saves a weigh-in for one date. The upsert names only the submitted
 * columns, so a waist-only entry keeps that day's weight and a weight-only
 * entry keeps its waist (B7); a date never gets a second row (ADR-012).
 */
export async function saveWeighInWith<C extends BodyMetricsDbClient>(
  input: unknown,
  today: string,
  getAccess: () => Promise<BodyMetricAccess<C>>,
  revalidate: () => void,
): Promise<SaveWeighInResult> {
  const parsed = parseWeighIn(
    { date: field(input, "date"), weight: field(input, "weight"), waist: field(input, "waist") },
    today,
  );
  if (!parsed.ok) return { status: "invalid", errors: parsed.errors };
  const access = await getAccess();
  if (access.state !== "owner") return nonOwnerAccessResult(access);
  const { error } = await access.supabase
    .schema("lift_tracker")
    .from("body_metrics")
    .upsert({ ...parsed.value } as Record<string, unknown>, { onConflict: "owner_id,logged_date" });
  if (error) return { status: "error" };
  revalidate();
  return { status: "saved", date: parsed.value.logged_date };
}

/** Deletes the weigh-in of one date (D3). RLS limits it to the owner's rows. */
export async function deleteWeighInWith<C extends BodyMetricsDbClient>(
  date: unknown,
  getAccess: () => Promise<BodyMetricAccess<C>>,
  revalidate: () => void,
): Promise<DeleteWeighInResult> {
  if (typeof date !== "string" || !isCalendarDate(date)) return { status: "missing" };
  const access = await getAccess();
  if (access.state !== "owner") return nonOwnerAccessResult(access);
  const { data, error } = await access.supabase
    .schema("lift_tracker")
    .from("body_metrics")
    .delete()
    .eq("logged_date", date)
    .select("logged_date");
  if (error) return { status: "error" };
  revalidate();
  return Array.isArray(data) && data.length > 0 ? { status: "deleted" } : { status: "missing" };
}

/**
 * Atomically clears one metric (`weight_kg` or `waist_cm`) on a two-metric day
 * (F6, R1-4). Matches the raw stored value and requires the sibling column to
 * stay non-null so concurrent clears or replacement saves never breach
 * `body_metrics_one_value` or erase a newer reading. Revalidates on both
 * `cleared` and `stale` so the client receives the refreshed day.
 */
export async function clearWeighInMetricWith<C extends BodyMetricsDbClient>(
  date: unknown,
  metric: unknown,
  expectedValue: unknown,
  getAccess: () => Promise<BodyMetricAccess<C>>,
  revalidate: () => void,
): Promise<ClearWeighInMetricResult> {
  const parsed = parseClearMetricRequest(date, metric, expectedValue);
  if (!parsed) return { status: "invalid" };

  const access = await getAccess();
  if (access.state !== "owner") {
    return nonOwnerAccessResult(access);
  }

  const targetColumn = parsed.metric === "weight" ? "weight_kg" : "waist_cm";
  const siblingColumn = parsed.metric === "weight" ? "waist_cm" : "weight_kg";

  const { data, error } = await access.supabase
    .schema("lift_tracker")
    .from("body_metrics")
    .update({ [targetColumn]: null })
    .eq("logged_date", parsed.date)
    .eq(targetColumn, parsed.expectedValue)
    .not(siblingColumn, "is", null)
    .select("logged_date");

  if (error) return { status: "error" };
  revalidate();
  return Array.isArray(data) && data.length > 0
    ? { status: "cleared", date: parsed.date, metric: parsed.metric }
    : { status: "stale" };
}

export type PendingWeighInAction = "save" | "clear-weight" | "clear-waist" | null;

/** Clear controls show only when both weight and waist are stored for the selected date (F6). */
export function canClearStoredMetric(stored: BodyMetric | undefined): boolean {
  return stored !== undefined && stored.weight_kg !== null && stored.waist_cm !== null;
}

/** Locks date, value inputs, Save, and Clear controls together while any save or clear is in flight (R1-4). */
export function isWeighInFormLocked(pendingAction: PendingWeighInAction, transitionPending: boolean): boolean {
  return transitionPending || pendingAction !== null;
}

export interface ClearMetricFeedback {
  message: string | null;
  formError: string | null;
  clearErrors: boolean;
}

/** Maps a `clearWeighInMetric` outcome to concise status or alert copy. */
export function clearMetricFeedback(result: ClearWeighInMetricResult): ClearMetricFeedback {
  if (result.status === "cleared") {
    const label = result.metric === "weight" ? "weight" : "waist";
    return {
      message: `Cleared ${label} for ${formatCalendarDate(result.date)}.`,
      formError: null,
      clearErrors: true,
    };
  }
  if (result.status === "stale") {
    return {
      message: null,
      formError: "This day changed or can't be cleared. Showing the latest saved values.",
      clearErrors: false,
    };
  }
  if (result.status === "denied") {
    return {
      message: null,
      formError: "Sign in again to clear this measurement.",
      clearErrors: false,
    };
  }
  return {
    message: null,
    formError: "Couldn't clear it. Check the connection and try again.",
    clearErrors: false,
  };
}
