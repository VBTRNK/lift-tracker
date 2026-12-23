// Editing a finished workout (#34, ADR-008). Free of Next.js imports, so unit
// tests drive `editWith` with an in-memory store and the local-stack tests
// drive the real queries (ADR-011); src/app/actions/workouts.ts wires them.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { WorkoutEdit } from "../domain/draft.ts";
import { compareFinishPayloads } from "../domain/finish-equality.ts";
import type { Workout } from "../domain/types.ts";
import { validateWorkout } from "../domain/validate.ts";
import { insertOutcome, UUID } from "./finish.ts";
import { WORKOUT_COLUMNS } from "./history.ts";

export type EditableRead =
  | { status: "found"; workout: Workout; revision: number }
  | { status: "missing" }
  /** The database has no `revision` yet: the migration isn't applied (ADR-004). */
  | { status: "unsupported" }
  | { status: "error" };

/** One finished workout with the revision an edit of it starts from. */
export async function loadEditable(supabase: SupabaseClient, id: string): Promise<EditableRead> {
  if (!UUID.test(id)) return { status: "missing" };
  const { data, error } = await supabase
    .schema("lift_tracker")
    .from("workouts")
    .select(`${WORKOUT_COLUMNS}, revision`)
    .eq("id", id)
    .maybeSingle();
  // 42703: undefined column.
  if (error) return { status: error.code === "42703" ? "unsupported" : "error" };
  if (!data) return { status: "missing" };
  const { revision, ...workout } = data as unknown as Workout & { revision: number };
  return { status: "found", workout: workout as Workout, revision };
}

export interface EditStore {
  read(id: string): Promise<EditableRead>;
  /** Writes over `revision` and nothing else, raising it by one. */
  update(id: string, revision: number, edit: WorkoutEdit): Promise<"updated" | "none" | "refused" | "error">;
}

export function editStore(supabase: SupabaseClient): EditStore {
  return {
    read: (id) => loadEditable(supabase, id),
    async update(id, revision, edit) {
      const { data, error } = await supabase
        .schema("lift_tracker")
        .from("workouts")
        .update({ title: edit.title, note: edit.note, exercises: edit.exercises, revision: revision + 1 })
        .eq("id", id)
        .eq("revision", revision)
        .select("id");
      if (error) return insertOutcome(error) === "refused" ? "refused" : "error";
      return data.length > 0 ? "updated" : "none";
    },
  };
}

export type EditResult =
  /** Stored now, or by an earlier attempt with the same content. */
  | { status: "saved" }
  /** Another save came first. Nothing was overwritten. */
  | { status: "changed" }
  | { status: "deleted" }
  /** Refused before or by the database; nothing was written. */
  | { status: "invalid"; problems: string[] }
  /** Unknown outcome: sending the same edit again is safe. */
  | { status: "error" };

/**
 * Checks the edit as a whole workout, on the stored row's own id, times and
 * source, then writes it over the revision it started from. When that
 * revision is gone, the stored content tells a lost answer from another edit.
 */
export async function editWith(
  store: EditStore,
  id: unknown,
  revision: unknown,
  input: unknown,
): Promise<EditResult> {
  if (typeof id !== "string" || typeof revision !== "number" || !Number.isInteger(revision) || revision < 1) {
    return { status: "invalid", problems: ["the workout's id or revision"] };
  }
  const before = await store.read(id);
  if (before.status === "missing") return { status: "deleted" };
  if (before.status !== "found") return { status: "error" };
  if (before.workout.source === "strong_import") {
    return { status: "invalid", problems: ["source: imports can't be edited"] };
  }
  const { title, note, exercises } = (input ?? {}) as Partial<WorkoutEdit>;
  const edited = { ...before.workout, title, note, exercises } as Workout;
  const problems = validateWorkout(edited);
  if (problems.length > 0) return { status: "invalid", problems };

  const written = await store.update(id, revision, {
    title: edited.title,
    note: edited.note,
    exercises: edited.exercises,
  });
  if (written === "updated") return { status: "saved" };
  if (written === "refused") return { status: "invalid", problems: ["the database refused one of its values"] };
  if (written === "error") return { status: "error" };
  const after = await store.read(id);
  if (after.status === "missing") return { status: "deleted" };
  if (after.status !== "found") return { status: "error" };
  return compareFinishPayloads(edited, after.workout).equal ? { status: "saved" } : { status: "changed" };
}
