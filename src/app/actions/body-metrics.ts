"use server";

import { revalidatePath } from "next/cache";
import { localDate } from "@/domain/attendance";
import { isCalendarDate, parseWeighIn, type WeighInErrors } from "@/domain/body-metrics";
import { getAccess } from "@/lib/access";

type Denied = { status: "denied"; signedOut: boolean };

/** Every route whose server render reads body metrics (#16). */
function revalidateBodyMetricRoutes() {
  revalidatePath("/weight");
  revalidatePath("/history");
}

export type SaveWeighInResult =
  | { status: "saved"; date: string }
  | { status: "invalid"; errors: WeighInErrors }
  | { status: "error" }
  | Denied;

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
export async function saveWeighIn(input: unknown): Promise<SaveWeighInResult> {
  const parsed = parseWeighIn(
    { date: field(input, "date"), weight: field(input, "weight"), waist: field(input, "waist") },
    localDate(new Date()),
  );
  if (!parsed.ok) return { status: "invalid", errors: parsed.errors };
  const access = await getAccess();
  if (access.state !== "owner") return { status: "denied", signedOut: access.state === "signed_out" };
  const { error } = await access.supabase
    .schema("lift_tracker")
    .from("body_metrics")
    .upsert({ ...parsed.value } as Record<string, unknown>, { onConflict: "owner_id,logged_date" });
  if (error) return { status: "error" };
  revalidateBodyMetricRoutes();
  return { status: "saved", date: parsed.value.logged_date };
}

export type DeleteWeighInResult = { status: "deleted" } | { status: "missing" } | { status: "error" } | Denied;

/** Deletes the weigh-in of one date (D3). RLS limits it to the owner's rows. */
export async function deleteWeighIn(date: unknown): Promise<DeleteWeighInResult> {
  if (typeof date !== "string" || !isCalendarDate(date)) return { status: "missing" };
  const access = await getAccess();
  if (access.state !== "owner") return { status: "denied", signedOut: access.state === "signed_out" };
  const { data, error } = await access.supabase
    .schema("lift_tracker")
    .from("body_metrics")
    .delete()
    .eq("logged_date", date)
    .select("logged_date");
  if (error) return { status: "error" };
  revalidateBodyMetricRoutes();
  return data.length > 0 ? { status: "deleted" } : { status: "missing" };
}
