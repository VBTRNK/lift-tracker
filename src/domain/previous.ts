// Previous (private plan §5 "Prefill and Previous").

import { compareByStart, instant, workingSets } from "./history.ts";
import type { LoggedSet, WorkoutSummary } from "./types.ts";

export interface PreviousPerformance {
  workout_id: string;
  started_at: string;
  /** Working sets in working order; index 0 is position 1. */
  sets: LoggedSet[];
}

/**
 * The latest finished workout, of any source, with working sets for exactly
 * this variant, and those sets as they were done, whatever their load.
 * Positions it lacks stay empty: they are never filled from older workouts.
 *
 * `before` (an ISO instant) limits the search to workouts that started
 * earlier, for a workout being viewed or logged at that time.
 */
export function previousFor(
  history: readonly WorkoutSummary[],
  exerciseId: string,
  before?: string,
): PreviousPerformance | null {
  const limit = before === undefined ? Infinity : instant(before);
  let latest: WorkoutSummary | null = null;
  let latestSets: LoggedSet[] = [];
  for (const workout of history) {
    if (instant(workout.started_at) >= limit) continue;
    const sets = workingSets(workout, exerciseId);
    if (sets.length === 0) continue;
    if (latest === null || compareByStart(workout, latest) > 0) {
      latest = workout;
      latestSets = sets;
    }
  }
  if (latest === null) return null;
  return {
    workout_id: latest.id,
    started_at: latest.started_at,
    sets: latestSets.map((set) => ({ ...set })),
  };
}
