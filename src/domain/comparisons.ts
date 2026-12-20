// What each logger row is compared with (private plan §5 "Live feedback",
// ADR-013). A row keeps one stable number: its place among this exercise's
// working rows. The comparison follows the working order: a checked row
// takes its place in the final checked order (S1's `liveFeedback`), and an
// unchecked row the place it takes if the unchecked rows above it are done
// too. The two numbers differ only when a row above was skipped, and the
// screen then says which earlier set the row is compared with.

import { countsTowardRecords } from "./catalogue.ts";
import { doneRowProblem, fieldProblem, toDraftExercises, type LocalDraft } from "./draft.ts";
import { positionBest, exerciseBest, liveFeedback, type RecordStatus } from "./records.ts";
import type { ExerciseSummaries } from "./summaries.ts";
import type { PreviousPerformance } from "./previous.ts";
import type { LoggedSet } from "./types.ts";

export interface RowComparison {
  /** 1-based among this exercise entry's working rows; what the row shows. */
  row_number: number;
  /** 1-based working position it is compared at. */
  position: number;
  /** Last time's set at that position, if there was one. */
  previous: LoggedSet | null;
  /** The row's load when it is a comparable number; null when blank or timed. */
  load_kg: number | null;
  /** Best at this position and load in earlier workouts. */
  position_best: number | null;
  /** Best at this load across positions in earlier workouts. */
  exercise_best: number | null;
  /** Set once the row is checked and complete. */
  status: RecordStatus | null;
}

/** One entry per set: null for warm-ups. */
export function rowComparisons(
  draft: LocalDraft,
  summaries: ExerciseSummaries,
): (RowComparison | null)[][] {
  const exercises = toDraftExercises(draft);
  const records = new Map(Object.entries(summaries).map(([id, summary]) => [id, summary.records]));
  const feedback = liveFeedback(exercises, records);
  const workingAbove = new Map<string, number>();
  return exercises.map((entry, i) => {
    const localEntry = draft.exercises[i];
    const id = entry.exercise_id;
    const summary = summaries[id];
    const book = summary?.records ?? { exercise_id: id, loads: [] };
    const timed = entry.metric_type === "duration";
    let rowNumber = 0;
    return entry.sets.map((set, j) => {
      if (set.is_warmup) return null;
      const localSet = localEntry.sets[j];
      rowNumber++;
      const above = workingAbove.get(id) ?? 0;
      workingAbove.set(id, above + 1);
      const fb = feedback[i]?.[j] ?? null;
      const validDone = set.done && doneRowProblem(localEntry, localSet) === null;
      const complete = validDone && fb !== null && !fb.prospective;
      const position = complete ? fb.position : above + 1;
      const comparable =
        timed || (set.weight_kg !== null && fieldProblem(localEntry.metric_type, "weight", localSet.weight) === null);
      const load = comparable && !timed ? set.weight_kg : null;
      const counted = countsTowardRecords(id);
      return {
        row_number: rowNumber,
        position,
        previous: summary?.previous?.sets[position - 1] ?? null,
        load_kg: load,
        position_best: counted && comparable ? positionBest(book, position, load) : null,
        exercise_best: counted && comparable ? exerciseBest(book, load) : null,
        status: complete ? fb.status : null,
      };
    });
  });
}

/**
 * Last time's sets that no row shows in its Previous column (skipped rows
 * move the comparisons, and last time may have had more sets), with their
 * 1-based place, so the card still shows every set of that workout.
 */
export function unshownPrevious(
  rows: readonly (RowComparison | null)[],
  previous: PreviousPerformance | null,
): { position: number; set: LoggedSet }[] {
  if (!previous) return [];
  const shown = new Set(rows.flatMap((row) => (row?.previous ? [row.position] : [])));
  return previous.sets.flatMap((set, i) => (shown.has(i + 1) ? [] : [{ position: i + 1, set }]));
}
