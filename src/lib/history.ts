// Reads the owner's whole finished history (N3, ADR-013). PostgREST caps the
// rows of one response (`max_rows`), so the read pages in (started_at, id)
// order until it has as many rows as the first response counted. Server-only;
// relative imports, so a local measurement script can call it too.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Workout } from "../domain/types.ts";

/** Rows asked for per request; never more than PostgREST's default `max_rows`. */
export const HISTORY_PAGE_SIZE = 1000;

export const WORKOUT_COLUMNS =
  "id, started_at, ended_at, title, note, routine_key, source, import_key, exercises";

export type HistoryRead =
  | { ok: true; workouts: Workout[]; requests: number }
  | { ok: false };

export async function loadHistory(
  supabase: SupabaseClient,
  pageSize = HISTORY_PAGE_SIZE,
): Promise<HistoryRead> {
  const workouts: Workout[] = [];
  let total: number | null = null;
  let requests = 0;
  while (total === null || workouts.length < total) {
    const from = workouts.length;
    const { data, error, count } = await supabase
      .schema("lift_tracker")
      .from("workouts")
      .select(WORKOUT_COLUMNS, { count: requests === 0 ? "exact" : undefined })
      .order("started_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    requests++;
    if (error || !data) return { ok: false };
    if (total === null) total = count ?? 0;
    // A smaller `max_rows` returns short pages; an empty one means the table
    // shrank meanwhile.
    if (data.length === 0) break;
    workouts.push(...(data as unknown as Workout[]));
  }
  return { ok: true, workouts, requests };
}
