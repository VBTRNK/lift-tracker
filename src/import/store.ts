// Where imported workouts go, and the pre-flight that decides what to write
// (ADR-010). The in-memory store backs the dry run; supabase-store.ts is the
// same interface against the database, as the signed-in owner.

import { catalogueExercise } from "../domain/catalogue.ts";
import { loadKey } from "../domain/decimal.ts";
import { compareFinishPayloads } from "../domain/finish-equality.ts";
import type { Workout, WorkoutSource } from "../domain/types.ts";
import { ImportInputError } from "./csv.ts";

export type InsertResult =
  | "inserted"
  /** A stored row has one of these IDs or import keys; nothing was inserted. */
  | "duplicate"
  /** The account may not write (RLS); nothing was inserted. */
  | "denied"
  | "error";

export interface WorkoutStore {
  /** Every stored workout the account can read. */
  readAll(): Promise<Workout[] | "denied" | "error">;
  /** Inserts every workout or none. */
  insert(workouts: readonly Workout[]): Promise<InsertResult>;
}

export class MemoryWorkoutStore implements WorkoutStore {
  readonly rows: Workout[] = [];

  async readAll(): Promise<Workout[]> {
    return structuredClone(this.rows);
  }

  async insert(workouts: readonly Workout[]): Promise<InsertResult> {
    const clash = workouts.some((workout) =>
      this.rows.some(
        (row) => row.id === workout.id || (workout.import_key !== null && row.import_key === workout.import_key),
      ),
    );
    // The database's primary key and unique index would refuse it too.
    if (clash) return "duplicate";
    for (const workout of workouts) this.rows.push(structuredClone(workout));
    return "inserted";
  }
}

/** What the pre-flight or the write found, by position in the incoming list. */
export type Finding =
  /** Stored under this import key with different content: skipped, never replaced. */
  | { index: number; kind: "mismatch"; path: string }
  /** New, but its time overlaps a stored workout: a possible double log. */
  | { index: number; kind: "overlap"; with: WorkoutSource }
  /** Stored by something else after the pre-flight read: skipped. */
  | { index: number; kind: "conflict" };

export type Stop =
  /** Asked for a pre-flight only. */
  | "preflight_only"
  /** A new workout overlaps a stored one: nothing written. */
  | "overlap"
  | "denied"
  | "error";

export interface ImportOutcome {
  /** Not stored when the pre-flight read. */
  fresh: number;
  inserted: number;
  /** Already stored with the same content: skipped. */
  unchanged: number;
  mismatched: number;
  overlapping: number;
  conflicts: number;
  findings: Finding[];
  /** Why nothing more was written; null when every new workout was tried. */
  stopped: Stop | null;
}

export interface Preflight {
  fresh: number[];
  unchanged: number;
  findings: Finding[];
}

function span(workout: Workout): [number, number] {
  return [Date.parse(workout.started_at), Date.parse(workout.ended_at)];
}

/**
 * Former catalogue labels that stored `strong_import` rows may still carry
 * after a display-label rename without a hosted backfill (ADR-007, #39).
 * Normalized only on the stored side during import pre-flight so full-export
 * replays stay clean while genuine edits and finish recovery stay strict.
 */
const LEGACY_IMPORT_LABELS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ["chest_dip_unconfirmed", new Set(["Chest dip (unconfirmed)"])],
]);

function normalizeLegacyLabels(stored: Workout): Workout {
  if (
    stored.source !== "strong_import" ||
    !stored.exercises.some((entry) => LEGACY_IMPORT_LABELS.get(entry.exercise_id)?.has(entry.label) === true)
  ) {
    return stored;
  }
  return {
    ...stored,
    exercises: stored.exercises.map((entry) => {
      if (!LEGACY_IMPORT_LABELS.get(entry.exercise_id)?.has(entry.label)) return entry;
      const current = catalogueExercise(entry.exercise_id);
      return current ? { ...entry, label: current.label } : entry;
    }),
  };
}

/**
 * Sorts incoming workouts against the stored ones: new, unchanged, or stored
 * with other content. A new workout whose time overlaps a stored workout
 * (touching counts) is flagged, so a session logged live and in Strong isn't
 * stored twice. A stored import whose interval this file repeats exactly
 * doesn't count: any overlap with it is one the export itself has, and an
 * interrupted write must be able to finish. A stored import whose interval
 * the file changed still counts, because the stored row stays as it is.
 * Pure; indexes refer to `incoming`.
 */
export function preflight(incoming: readonly Workout[], stored: readonly Workout[]): Preflight {
  const keys = incoming.map((workout) => workout.import_key);
  if (keys.some((key) => key === null)) throw new ImportInputError("An import without an import key");
  if (new Set(keys).size !== keys.length) throw new ImportInputError("Duplicate import keys in one batch");
  const byKey = new Map(
    stored.filter((row) => row.import_key !== null).map((row) => [row.import_key as string, row]),
  );
  const incomingByKey = new Map(incoming.map((workout) => [workout.import_key as string, workout]));
  const repeatedByFile = (row: Workout) => {
    const same = row.import_key === null ? undefined : incomingByKey.get(row.import_key);
    if (!same) return false;
    const [from, to] = span(row);
    const [start, end] = span(same);
    return from === start && to === end;
  };
  const spans = stored
    .filter((row) => !repeatedByFile(row))
    .map((row) => ({ source: row.source, span: span(row) }));
  const result: Preflight = { fresh: [], unchanged: 0, findings: [] };
  incoming.forEach((workout, index) => {
    const match = byKey.get(workout.import_key as string);
    if (match) {
      const equality = compareFinishPayloads(workout, normalizeLegacyLabels(match), { ignoreId: true });
      if (equality.equal) result.unchanged++;
      else result.findings.push({ index, kind: "mismatch", path: equality.path });
      return;
    }
    const [start, end] = span(workout);
    const overlap = spans.find(({ span: [from, to] }) => start <= to && from <= end);
    if (overlap) result.findings.push({ index, kind: "overlap", with: overlap.source });
    result.fresh.push(index);
  });
  return result;
}

export const DEFAULT_CHUNK_SIZE = 50;

/**
 * Reads what is stored, runs the pre-flight and, when asked and nothing
 * overlaps, inserts the new workouts in chunks. Each chunk is one statement:
 * a chunk that hits a stored key is retried row by row, and those rows are
 * reported as conflicts. Never replaces a row; a rerun skips what is stored.
 */
export async function importWorkouts(
  store: WorkoutStore,
  incoming: readonly Workout[],
  options: { write?: boolean; chunkSize?: number } = {},
): Promise<ImportOutcome> {
  const { write = true, chunkSize = DEFAULT_CHUNK_SIZE } = options;
  const outcome: ImportOutcome = {
    fresh: 0,
    inserted: 0,
    unchanged: 0,
    mismatched: 0,
    overlapping: 0,
    conflicts: 0,
    findings: [],
    stopped: null,
  };
  const stored = await store.readAll();
  if (stored === "denied" || stored === "error") {
    outcome.stopped = stored;
    return outcome;
  }
  const plan = preflight(incoming, stored);
  outcome.fresh = plan.fresh.length;
  outcome.unchanged = plan.unchanged;
  outcome.findings = plan.findings;
  outcome.mismatched = plan.findings.filter((finding) => finding.kind === "mismatch").length;
  outcome.overlapping = plan.findings.filter((finding) => finding.kind === "overlap").length;
  if (!write) {
    outcome.stopped = "preflight_only";
    return outcome;
  }
  if (outcome.overlapping > 0) {
    outcome.stopped = "overlap";
    return outcome;
  }
  const size = Math.max(1, Math.floor(chunkSize));
  for (let from = 0; from < plan.fresh.length; from += size) {
    const chunk = plan.fresh.slice(from, from + size);
    const result = await store.insert(chunk.map((index) => incoming[index]));
    if (result === "inserted") {
      outcome.inserted += chunk.length;
      continue;
    }
    if (result !== "duplicate") {
      outcome.stopped = result;
      return outcome;
    }
    for (const index of chunk) {
      const single = await store.insert([incoming[index]]);
      if (single === "inserted") outcome.inserted++;
      else if (single === "duplicate") {
        outcome.conflicts++;
        outcome.findings.push({ index, kind: "conflict" });
      } else {
        outcome.stopped = single;
        return outcome;
      }
    }
  }
  return outcome;
}

export interface StoreTotals {
  workouts: number;
  /** Every stored set. */
  setRows: number;
  /** Sets with reps. */
  repRows: number;
  /** Sets with seconds. */
  timedRows: number;
  warmupRows: number;
  /** Exercises in a workout whose working sets use more than one load. */
  mixedLoadSessions: number;
}

export function totals(workouts: readonly Workout[]): StoreTotals {
  const result: StoreTotals = {
    workouts: workouts.length,
    setRows: 0,
    repRows: 0,
    timedRows: 0,
    warmupRows: 0,
    mixedLoadSessions: 0,
  };
  for (const workout of workouts) {
    const loads = new Map<string, Set<string>>();
    for (const entry of workout.exercises) {
      for (const set of entry.sets) {
        result.setRows++;
        if (set.reps !== null) result.repRows++;
        if (set.duration_sec !== null) result.timedRows++;
        if (set.is_warmup) result.warmupRows++;
        if (entry.metric_type === "duration" || set.is_warmup) continue;
        const seen = loads.get(entry.exercise_id) ?? new Set<string>();
        seen.add(loadKey(set.weight_kg));
        loads.set(entry.exercise_id, seen);
      }
    }
    for (const seen of loads.values()) if (seen.size > 1) result.mixedLoadSessions++;
  }
  return result;
}
