// Reads the owner's whole finished history and weigh-ins (N3, ADR-013,
// ADR-015). PostgREST caps the rows of one response (`max_rows`), so every
// read pages in a stable order until it has as many rows as the first
// response counted. Server-only; relative imports, so a local measurement
// script can call it too.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { BodyMetric, HomeWorkoutSummary, Workout, WorkoutSummary } from "../domain/types.ts";

/** Rows asked for per request; never more than PostgREST's default `max_rows`. */
export const HISTORY_PAGE_SIZE = 1000;

export const WORKOUT_COLUMNS =
  "id, started_at, ended_at, title, note, routine_key, source, import_key, exercises";

/** Slimmer projection for `/`, which needs next-preset rotation, variant memory, prefill across all sources (#16) and the recap (#44). */
export const HOME_WORKOUT_COLUMNS = "id, started_at, ended_at, routine_key, source, exercises";

/** Slimmer projection for `/workout`, which needs only Previous, records and custom exercises. */
export const WORKOUT_SUMMARY_COLUMNS = "id, started_at, exercises";

export const BODY_METRIC_COLUMNS = "logged_date, weight_kg, waist_cm";

export type PagedRead<T> = { ok: true; rows: T[]; requests: number } | { ok: false };

type Page = PromiseLike<{ data: unknown[] | null; error: unknown; count: number | null }>;

/**
 * Calls `page(from, to, countRows)` until it has every row. `page` must order
 * by a unique key, so pages neither overlap nor skip.
 */
export async function readAllPages<T>(
  page: (from: number, to: number, countRows: boolean) => Page,
  pageSize = HISTORY_PAGE_SIZE,
): Promise<PagedRead<T>> {
  const rows: T[] = [];
  let total: number | null = null;
  let requests = 0;
  while (total === null || rows.length < total) {
    const from = rows.length;
    const { data, error, count } = await page(from, from + pageSize - 1, requests === 0);
    requests++;
    if (error || !data) return { ok: false };
    if (total === null) total = count ?? 0;
    // A smaller `max_rows` returns short pages; an empty one means the table
    // shrank meanwhile.
    if (data.length === 0) break;
    rows.push(...(data as T[]));
  }
  return { ok: true, rows, requests };
}

export type HistoryRead =
  | { ok: true; workouts: Workout[]; requests: number }
  | { ok: false };

export async function loadHistory(
  supabase: SupabaseClient,
  pageSize = HISTORY_PAGE_SIZE,
): Promise<HistoryRead> {
  const read = await readAllPages<Workout>(
    (from, to, countRows) =>
      supabase
        .schema("lift_tracker")
        .from("workouts")
        .select(WORKOUT_COLUMNS, { count: countRows ? "exact" : undefined })
        .order("started_at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    pageSize,
  );
  return read.ok ? { ok: true, workouts: read.rows, requests: read.requests } : read;
}

export async function loadHomeWorkouts(
  supabase: SupabaseClient,
  pageSize = HISTORY_PAGE_SIZE,
): Promise<PagedRead<HomeWorkoutSummary>> {
  return readAllPages<HomeWorkoutSummary>(
    (from, to, countRows) =>
      supabase
        .schema("lift_tracker")
        .from("workouts")
        .select(HOME_WORKOUT_COLUMNS, { count: countRows ? "exact" : undefined })
        .order("started_at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    pageSize,
  );
}

export async function loadWorkoutSummaries(
  supabase: SupabaseClient,
  pageSize = HISTORY_PAGE_SIZE,
): Promise<PagedRead<WorkoutSummary>> {
  return readAllPages<WorkoutSummary>(
    (from, to, countRows) =>
      supabase
        .schema("lift_tracker")
        .from("workouts")
        .select(WORKOUT_SUMMARY_COLUMNS, { count: countRows ? "exact" : undefined })
        .order("started_at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    pageSize,
  );
}

/** Numeric columns may arrive as strings; null stays null. */
function toNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/** Every weigh-in, oldest first (one per date, ADR-012). */
export async function loadBodyMetrics(
  supabase: SupabaseClient,
  pageSize = HISTORY_PAGE_SIZE,
): Promise<PagedRead<BodyMetric>> {
  const read = await readAllPages<{ logged_date: string; weight_kg: unknown; waist_cm: unknown }>(
    (from, to, countRows) =>
      supabase
        .schema("lift_tracker")
        .from("body_metrics")
        .select(BODY_METRIC_COLUMNS, { count: countRows ? "exact" : undefined })
        .order("logged_date", { ascending: true })
        .range(from, to),
    pageSize,
  );
  if (!read.ok) return read;
  return {
    ok: true,
    requests: read.requests,
    rows: read.rows.map((row) => ({
      logged_date: row.logged_date,
      weight_kg: toNumber(row.weight_kg),
      waist_cm: toNumber(row.waist_cm),
    })),
  };
}

export interface HistoryPageRead {
  history: HistoryRead;
  metrics: PagedRead<BodyMetric>;
}

/**
 * Loads `/history` workouts and body metrics concurrently while isolating any
 * metrics read failure (returned `{ ok: false }` or rejected promise) from the
 * workout read and from `resolveOwnerRead`'s access gate (#16, R1-1).
 */
export async function loadHistoryPageData(
  readHistory: () => Promise<HistoryRead>,
  readMetrics: () => Promise<PagedRead<BodyMetric>>,
): Promise<HistoryPageRead> {
  const [historyResult, metricsResult] = await Promise.allSettled([
    Promise.resolve().then(readHistory),
    Promise.resolve().then(readMetrics),
  ]);
  if (historyResult.status === "rejected") throw historyResult.reason;
  return {
    history: historyResult.value,
    metrics: metricsResult.status === "fulfilled" ? metricsResult.value : { ok: false },
  };
}
