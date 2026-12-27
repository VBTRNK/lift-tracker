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

/** Slimmer projection for `/`, which needs next-preset rotation, variant memory, prefill across all sources (#16), the recap (#44) and this week's letters (#85). */
export const HOME_WORKOUT_COLUMNS = "id, started_at, ended_at, title, routine_key, source, exercises";

/** Slimmer projection for `/workout`, which needs only Previous, records and custom exercises. */
export const WORKOUT_SUMMARY_COLUMNS = "id, started_at, exercises";

export const BODY_METRIC_COLUMNS = "logged_date, weight_kg, waist_cm";

export type PagedRead<T> = { ok: true; rows: T[]; requests: number } | { ok: false };

type Page = PromiseLike<{ data: unknown[] | null; error: unknown; count: number | null }>;

export interface PagedReadOptions<T = unknown> {
  /**
   * When true, request the exact count on every page, overlap subsequent pages
   * by one row (when `keyOf` is provided and `pageSize >= 2`), and fail closed
   * if the table count is missing or changes between pages, if the boundary
   * overlap key shifts, if an empty/short page arrives before `total` rows are
   * collected, if a duplicate row key appears across pages, or if the final
   * row count differs from `total` (#37, R1-1).
   */
  strict?: boolean;
  /** Unique row key used in strict mode to reject shifted/duplicate pages. */
  keyOf?: (row: T) => string;
}

/**
 * Calls `page(from, to, countRows)` until it has every row. `page` must order
 * by a unique key, so pages neither overlap nor skip.
 */
export async function readAllPages<T>(
  page: (from: number, to: number, countRows: boolean) => Page,
  pageSize = HISTORY_PAGE_SIZE,
  options: PagedReadOptions<T> = {},
): Promise<PagedRead<T>> {
  const { strict = false, keyOf } = options;
  const rows: T[] = [];
  const seen = strict && keyOf ? new Set<string>() : null;
  let lastKey: string | null = null;
  let total: number | null = null;
  let requests = 0;
  while (total === null || rows.length < total) {
    // In strict mode with a row key, overlap subsequent pages by 1 row so any
    // shift before the boundary (even a simultaneous delete + insert that
    // leaves the total count unchanged) is detected and fails closed (R1-1).
    const overlap = strict && keyOf && rows.length > 0 && pageSize >= 2 ? 1 : 0;
    const from = rows.length - overlap;
    const { data, error, count } = await page(from, from + pageSize - 1, strict || requests === 0);
    requests++;
    if (error || !data) return { ok: false };
    if (total === null) {
      if (strict && (count === null || count === undefined)) return { ok: false };
      total = count ?? 0;
    } else if (strict && count !== total) {
      return { ok: false };
    }
    // A smaller `max_rows` returns short pages; an empty one means the table
    // shrank meanwhile. Strict callers (exports) fail closed instead of
    // returning a partial snapshot.
    if (data.length === 0) {
      if (strict && rows.length !== total) return { ok: false };
      break;
    }
    if (overlap === 1) {
      if (keyOf!(data[0] as T) !== lastKey) return { ok: false };
      if (data.length === 1) {
        if (rows.length !== total) return { ok: false };
        break;
      }
    }
    for (let i = overlap; i < data.length; i++) {
      const row = data[i] as T;
      if (seen && keyOf) {
        const key = keyOf(row);
        if (seen.has(key)) return { ok: false };
        seen.add(key);
        lastKey = key;
      }
      rows.push(row);
    }
    if (strict && rows.length > total) return { ok: false };
  }
  if (strict && rows.length !== total) return { ok: false };
  return { ok: true, rows, requests };
}

export type HistoryRead =
  | { ok: true; workouts: Workout[]; requests: number }
  | { ok: false };

export async function loadHistory(
  supabase: SupabaseClient,
  pageSize = HISTORY_PAGE_SIZE,
  options: Pick<PagedReadOptions<Workout>, "strict"> = {},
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
    options.strict ? { strict: true, keyOf: (row) => row.id } : undefined,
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
  options: Pick<PagedReadOptions<{ logged_date: string }>, "strict"> = {},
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
    options.strict ? { strict: true, keyOf: (row) => row.logged_date } : undefined,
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
 * Loads the monthly report's workouts and body metrics concurrently while isolating any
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
