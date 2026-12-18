// The server half of an idempotent finish (B9, ADR-008). Free of Next.js and
// Supabase imports, so unit tests drive it with an in-memory store
// (ADR-011); src/app/actions/workouts.ts wires it to the database.

import { compareFinishPayloads } from "../domain/finish-equality.ts";
import type { Workout } from "../domain/types.ts";
import { validateWorkout } from "../domain/validate.ts";

export interface WorkoutStore {
  /** "duplicate" when a row with this ID exists already. */
  insert(row: Workout): Promise<"inserted" | "duplicate" | "error">;
  /** The caller's row with this ID, if any. */
  read(id: string): Promise<{ found: true; row: Workout } | { found: false } | "error">;
}

export type FinishResult =
  /** Stored now, or by an earlier attempt with the same content. */
  | { status: "saved" }
  /** A different workout has this ID. Nothing was overwritten. */
  | { status: "conflict"; path: string }
  /** Rejected before anything was written. */
  | { status: "invalid"; problems: string[] }
  /** Unknown outcome: the submission stays frozen for a retry. */
  | { status: "error" };

export type CheckResult =
  | { status: "saved" }
  | { status: "conflict"; path: string }
  /** No row has this ID: the draft can go back to editing. */
  | { status: "absent" }
  | { status: "error" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The logger's submission as a row, with nothing the client added on top. */
export function parseSubmission(input: unknown): { ok: true; row: Workout } | { ok: false; problems: string[] } {
  const problems = validateWorkout(input);
  if (problems.length > 0) return { ok: false, problems };
  const workout = input as Workout;
  if (!UUID.test(workout.id)) return { ok: false, problems: ["id: a UUID"] };
  if (workout.source === "strong_import") {
    return { ok: false, problems: ["source: imports don't come from the logger"] };
  }
  const row = {
    id: workout.id.toLowerCase(),
    started_at: workout.started_at,
    ended_at: workout.ended_at,
    title: workout.title,
    note: workout.note,
    source: workout.source,
    routine_key: workout.routine_key,
    import_key: workout.import_key,
    exercises: workout.exercises,
  } as Workout;
  return { ok: true, row };
}

/** Inserts; on an existing ID, equal content is success and different content a conflict. */
export async function finishWith(store: WorkoutStore, input: unknown): Promise<FinishResult> {
  const parsed = parseSubmission(input);
  if (!parsed.ok) return { status: "invalid", problems: parsed.problems };
  const inserted = await store.insert(parsed.row);
  if (inserted === "inserted") return { status: "saved" };
  if (inserted === "error") return { status: "error" };
  const check = await checkWith(store, parsed.row);
  // A duplicate the caller can't read isn't theirs: never success.
  if (check.status === "absent") return { status: "conflict", path: "id" };
  return check;
}

/** Whether a frozen submission was stored, without writing anything. */
export async function checkWith(store: WorkoutStore, submitted: Workout): Promise<CheckResult> {
  const stored = await store.read(submitted.id.toLowerCase());
  if (stored === "error") return { status: "error" };
  if (!stored.found) return { status: "absent" };
  const equality = compareFinishPayloads({ ...submitted, id: submitted.id.toLowerCase() }, stored.row);
  return equality.equal ? { status: "saved" } : { status: "conflict", path: equality.path };
}
