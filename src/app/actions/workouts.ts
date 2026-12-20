"use server";

import { revalidatePath } from "next/cache";
import type { Workout } from "@/domain/types";
import { getAccess } from "@/lib/access";
import {
  checkWith,
  finishWith,
  parseSubmission,
  type CheckResult,
  type FinishResult,
  type WorkoutStore,
} from "@/lib/finish";
import { WORKOUT_COLUMNS } from "@/lib/history";
import type { ServerSupabaseClient } from "@/lib/supabase/server";

/** The account can't write: signed out, or not the owner. The draft stays on the device. */
type Denied = { status: "denied"; signedOut: boolean };

const UNIQUE_VIOLATION = "23505";

/** Every route whose server render reads finished workouts (#16, R1-2). */
function revalidateWorkoutRoutes() {
  revalidatePath("/");
  revalidatePath("/history");
  revalidatePath("/workout");
}

function storeFor(supabase: ServerSupabaseClient): WorkoutStore {
  const table = () => supabase.schema("lift_tracker").from("workouts");
  return {
    async insert(row) {
      const { error } = await table().insert(row as unknown as Record<string, unknown>);
      if (!error) return "inserted";
      return error.code === UNIQUE_VIOLATION ? "duplicate" : "error";
    },
    async read(id) {
      const { data, error } = await table().select(WORKOUT_COLUMNS).eq("id", id).maybeSingle();
      if (error) return "error";
      return data ? { found: true, row: data as unknown as Workout } : { found: false };
    },
  };
}

async function ownerStore(): Promise<WorkoutStore | Denied> {
  const access = await getAccess();
  if (access.state === "owner") return storeFor(access.supabase);
  return { status: "denied", signedOut: access.state === "signed_out" };
}

/** Saves a frozen finish. Safe to retry with the same submission (B9). */
export async function finishWorkout(submission: unknown): Promise<FinishResult | Denied> {
  const store = await ownerStore();
  if ("status" in store) return store;
  const result = await finishWith(store, submission);
  if (result.status === "saved") revalidateWorkoutRoutes();
  return result;
}

/** Asks whether a frozen finish was stored; writes nothing. */
export async function checkFinish(submission: unknown): Promise<CheckResult | Denied | { status: "invalid" }> {
  const parsed = parseSubmission(submission);
  if (!parsed.ok) return { status: "invalid" };
  const store = await ownerStore();
  if ("status" in store) return store;
  const result = await checkWith(store, parsed.row);
  if (result.status === "saved") revalidateWorkoutRoutes();
  return result;
}

export type DeleteResult = { status: "deleted" } | { status: "missing" } | { status: "error" } | Denied;

/** Deletes one finished workout (D3). RLS limits it to the owner's rows. */
export async function deleteWorkout(id: unknown): Promise<DeleteResult> {
  if (typeof id !== "string" || id === "") return { status: "missing" };
  const access = await getAccess();
  if (access.state !== "owner") return { status: "denied", signedOut: access.state === "signed_out" };
  const { data, error } = await access.supabase
    .schema("lift_tracker")
    .from("workouts")
    .delete()
    .eq("id", id)
    .select("id");
  if (error) return { status: "error" };
  revalidateWorkoutRoutes();
  return data.length > 0 ? { status: "deleted" } : { status: "missing" };
}
