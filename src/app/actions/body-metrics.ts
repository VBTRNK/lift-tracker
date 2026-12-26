"use server";

import { revalidatePath } from "next/cache";
import { localDate } from "@/domain/attendance";
import { getAccess } from "@/lib/access";
import {
  clearWeighInMetricWith,
  deleteWeighInWith,
  saveWeighInWith,
  type ClearWeighInMetricResult,
  type DeleteWeighInResult,
  type SaveWeighInResult,
} from "@/lib/body-metrics-actions";

export type { ClearWeighInMetricResult, DeleteWeighInResult, SaveWeighInResult };

/** Every route whose server render reads body metrics (#16, #50, F6). */
function revalidateBodyMetricRoutes() {
  revalidatePath("/weight");
  revalidatePath("/history");
  revalidatePath("/history/report");
}

/**
 * Saves a weigh-in for one date. The upsert names only the submitted
 * columns, so a waist-only entry keeps that day's weight and a weight-only
 * entry keeps its waist (B7); a date never gets a second row (ADR-012).
 */
export async function saveWeighIn(input: unknown, sessionId: unknown): Promise<SaveWeighInResult> {
  return saveWeighInWith(input, localDate(new Date()), () => getAccess(sessionId), revalidateBodyMetricRoutes);
}

/** Deletes the weigh-in of one date (D3). RLS limits it to the owner's rows. */
export async function deleteWeighIn(date: unknown, sessionId: unknown): Promise<DeleteWeighInResult> {
  return deleteWeighInWith(date, () => getAccess(sessionId), revalidateBodyMetricRoutes);
}

/**
 * Clears one measurement (`weight` or `waist`) on a two-metric day via an
 * atomic conditional `UPDATE` matching the raw stored value and requiring the
 * sibling metric to remain non-null (F6, R1-4).
 */
export async function clearWeighInMetric(
  date: unknown,
  metric: unknown,
  expectedValue: unknown,
  sessionId: unknown,
): Promise<ClearWeighInMetricResult> {
  return clearWeighInMetricWith(
    date,
    metric,
    expectedValue,
    () => getAccess(sessionId),
    revalidateBodyMetricRoutes,
  );
}
