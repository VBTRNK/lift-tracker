"use server";

import { revalidatePath } from "next/cache";
import type { Workout } from "@/domain/types";
import { getAccess } from "@/lib/access";
import { editStore, editWith, type EditResult } from "@/lib/edit";
import { finishWith, insertOutcome, type FinishResult, type WorkoutStore } from "@/lib/finish";
import { WORKOUT_COLUMNS } from "@/lib/history";
import type { ServerSupabaseClient } from "@/lib/supabase/server";
import { writeRefusal, type Denied } from "@/lib/write-refusal";

/** Every route whose server render reads finished workouts (#16, #33, #50, #85, R1-2). */
function revalidateWorkoutRoutes() {
  revalidatePath("/");
  revalidatePath("/history");
  revalidatePath("/history/report");
  revalidatePath("/progress");
  revalidatePath("/progress/lift");
  revalidatePath("/routines");
  revalidatePath("/workout");
}

function storeFor(supabase: ServerSupabaseClient): WorkoutStore {
  const table = () => supabase.schema("lift_tracker").from("workouts");
  return {
    async insert(row) {
      const { error } = await table().insert(row as unknown as Record<string, unknown>);
      return insertOutcome(error);
    },
    async read(id) {
      const { data, error } = await table().select(WORKOUT_COLUMNS).eq("id", id).maybeSingle();
      if (error) return "error";
      return data ? { found: true, row: data as unknown as Workout } : { found: false };
    },
  };
}

/** Saves a frozen finish. Safe to retry with the same submission (B9). */
export async function finishWorkout(submission: unknown, sessionId: unknown): Promise<FinishResult | Denied> {
  const access = await getAccess(sessionId);
  if (access.state !== "owner") return writeRefusal(access.state);
  const result = await finishWith(storeFor(access.supabase), submission);
  if (result.status === "saved") revalidateWorkoutRoutes();
  return result;
}

/**
 * Saves an edit of a finished workout (#34): its title, note and exercises,
 * over the revision the edit started from. Safe to send again (ADR-008).
 */
export async function editWorkout(
  id: unknown,
  revision: unknown,
  edit: unknown,
  sessionId: unknown,
): Promise<EditResult | Denied> {
  const access = await getAccess(sessionId);
  if (access.state !== "owner") return writeRefusal(access.state);
  const result = await editWith(editStore(access.supabase), id, revision, edit);
  if (result.status === "saved") revalidateWorkoutRoutes();
  return result;
}

export type DeleteResult = { status: "deleted" } | { status: "missing" } | { status: "error" } | Denied;

/** Deletes one finished workout (D3). RLS limits it to the owner's rows. */
export async function deleteWorkout(id: unknown, sessionId: unknown): Promise<DeleteResult> {
  if (typeof id !== "string" || id === "") return { status: "missing" };
  const access = await getAccess(sessionId);
  if (access.state !== "owner") return writeRefusal(access.state);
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
