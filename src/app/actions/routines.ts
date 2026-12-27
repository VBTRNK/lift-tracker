"use server";

import { revalidatePath } from "next/cache";
import { getAccess } from "@/lib/access";
import {
  deleteRoutineWith,
  reorderRoutinesWith,
  restoreDefaultRoutineWith,
  restoreDefaultRoutinesWith,
  routineStore,
  saveRoutineWith,
  type DeleteRoutineResult,
  type ReorderRoutinesResult,
  type RestoreDefaultRoutinesResult,
  type SaveRoutineResult,
} from "@/lib/routines";
import { writeRefusal, type Denied } from "@/lib/write-refusal";

/** Every route whose server render reads routine templates (#33, #50, #85, W4-6, N5). */
function revalidateRoutineRoutes() {
  revalidatePath("/");
  revalidatePath("/routines");
  revalidatePath("/settings");
  revalidatePath("/history/edit");
  revalidatePath("/history/report");
  revalidatePath("/progress");
  revalidatePath("/progress/lift");
  revalidatePath("/workout");
}

/** Saves (creates, updates, or resets) one routine template (W4-6). */
export async function saveRoutineTemplate(
  routineKey: unknown,
  expectedRevision: unknown,
  template: unknown,
  sessionId: unknown,
): Promise<SaveRoutineResult | Denied> {
  const access = await getAccess(sessionId);
  if (access.state !== "owner") return writeRefusal(access.state);
  const result = await saveRoutineWith(routineStore(access.supabase), routineKey, expectedRevision, template);
  if (result.status === "saved") revalidateRoutineRoutes();
  return result;
}

/** Deletes one routine template without touching past finished workouts (W4-6). */
export async function deleteRoutineTemplate(
  routineKey: unknown,
  expectedRevision: unknown,
  sessionId: unknown,
): Promise<DeleteRoutineResult | Denied> {
  const access = await getAccess(sessionId);
  if (access.state !== "owner") return writeRefusal(access.state);
  const result = await deleteRoutineWith(routineStore(access.supabase), routineKey, expectedRevision);
  if (result.status === "deleted") revalidateRoutineRoutes();
  return result;
}

/** Reorders routine templates conditionally over each routine's revision (W4-6). */
export async function reorderRoutines(
  order: unknown,
  sessionId: unknown,
): Promise<ReorderRoutinesResult | Denied> {
  const access = await getAccess(sessionId);
  if (access.state !== "owner") return writeRefusal(access.state);
  const result = await reorderRoutinesWith(routineStore(access.supabase), order);
  if (result.status === "saved" || ("partial" in result && result.partial)) {
    revalidateRoutineRoutes();
  }
  return result;
}

/** Explicitly restores a deleted built-in default (A or B) under its original key (W4-5, S2a-R1-3). */
export async function restoreDefaultRoutine(
  routineKey: unknown,
  sessionId: unknown,
): Promise<SaveRoutineResult | Denied> {
  const access = await getAccess(sessionId);
  if (access.state !== "owner") return writeRefusal(access.state);
  const result = await restoreDefaultRoutineWith(routineStore(access.supabase), routineKey);
  if (result.status === "saved") revalidateRoutineRoutes();
  return result;
}

/** Recovers a sole remaining unreadable custom routine back to Workout A & B defaults (R2-N3). */
export async function restoreDefaultRoutines(
  expectedKey: unknown,
  expectedRevision: unknown,
  sessionId: unknown,
): Promise<RestoreDefaultRoutinesResult | Denied> {
  const access = await getAccess(sessionId);
  if (access.state !== "owner") return writeRefusal(access.state);
  const result = await restoreDefaultRoutinesWith(
    routineStore(access.supabase),
    expectedKey,
    expectedRevision,
  );
  if (result.status === "restored") revalidateRoutineRoutes();
  return result;
}
