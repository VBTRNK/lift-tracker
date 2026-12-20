// Per-exercise Previous and records, computed on the server from the full
// history (ADR-007) and sent to the logger, which never sees the history.

import { CATALOGUE } from "./catalogue.ts";
import { previousFor, type PreviousPerformance } from "./previous.ts";
import { recordsFor, type ExerciseRecords } from "./records.ts";
import type { WorkoutSummary } from "./types.ts";

export interface ExerciseSummary {
  previous: PreviousPerformance | null;
  records: ExerciseRecords;
}

/** Keyed by exercise ID; a plain object, so it serializes to the client. */
export type ExerciseSummaries = Record<string, ExerciseSummary>;

/** The exercises the logger offers: every catalogue entry that isn't historical-only. */
export function loggableExerciseIds(): string[] {
  return [...CATALOGUE.values()].filter((entry) => !entry.historical).map((entry) => entry.id);
}

export function summarize(
  history: readonly WorkoutSummary[],
  exerciseIds: readonly string[],
): ExerciseSummaries {
  const summaries: ExerciseSummaries = {};
  for (const id of exerciseIds) {
    summaries[id] = { previous: previousFor(history, id), records: recordsFor(history, id) };
  }
  return summaries;
}
