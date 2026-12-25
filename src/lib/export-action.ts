// Core export Server Action logic (#37, W4-1). Free of Next.js imports so
// unit tests drive every access, validation, and partial-failure branch
// directly (ADR-011).

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  exportFilename,
  formatJsonBackup,
  formatMarkdownDigest,
  parseExportRequest,
  type ExportFormat,
} from "../domain/export.ts";
import { DEFAULT_ROUTINE_LIST } from "../domain/routines.ts";
import type { BodyMetric } from "../domain/types.ts";
import { loadBodyMetrics, loadHistory, type HistoryRead, type PagedRead } from "./history.ts";
import { loadRoutines, routinesForExport, type RoutinesRead } from "./routines.ts";
import { writeRefusal, type Denied } from "./write-refusal.ts";

export type ExportResult =
  | {
      status: "ok";
      format: ExportFormat;
      filename: string;
      mime: "text/markdown;charset=utf-8" | "application/json;charset=utf-8";
      content: string;
    }
  | { status: "error" }
  | Denied;

export type ExportAccess<C> =
  | { state: "owner"; supabase: C }
  | { state: "signed_out" }
  | { state: "no_access" }
  | { state: "unavailable" }
  | { state: "unconfigured" };

export interface ExportReaders<C> {
  loadHistory(supabase: C): Promise<HistoryRead>;
  loadBodyMetrics(supabase: C): Promise<PagedRead<BodyMetric>>;
  loadRoutines?(supabase: C): Promise<RoutinesRead>;
}

/**
 * Production export readers shared between `exportHistory` and the local-stack
 * integration tests so strict multi-page consistency stays covered (#37, R1-1,
 * R2-N2, #33).
 */
export const exportReaders: ExportReaders<SupabaseClient> = {
  loadHistory: (supabase) => loadHistory(supabase, undefined, { strict: true }),
  loadBodyMetrics: (supabase) => loadBodyMetrics(supabase, undefined, { strict: true }),
  loadRoutines: (supabase) => loadRoutines(supabase),
};

/**
 * Validates the request at runtime (R2-N7), checks owner access, reads full
 * paged history and body metrics in parallel, and fails closed if either read
 * fails so an export is never silently incomplete. Never logs exported data.
 */
export async function exportWith<C>(
  request: unknown,
  now: Date,
  getAccess: () => Promise<ExportAccess<C>>,
  readers: ExportReaders<C>,
): Promise<ExportResult> {
  const parsed = parseExportRequest(request);
  if (!parsed) return { status: "error" };

  const access = await getAccess();
  if (access.state !== "owner") return writeRefusal(access.state);

  const [historyResult, metricsResult, routinesResult] = await Promise.allSettled([
    Promise.resolve().then(() => readers.loadHistory(access.supabase)),
    Promise.resolve().then(() => readers.loadBodyMetrics(access.supabase)),
    Promise.resolve().then(() =>
      readers.loadRoutines
        ? readers.loadRoutines(access.supabase)
        : ({ status: "unsupported", routines: DEFAULT_ROUTINE_LIST, revisions: { A: 0, B: 0 } } as RoutinesRead),
    ),
  ]);

  if (historyResult.status !== "fulfilled" || !historyResult.value.ok) {
    return { status: "error" };
  }
  if (metricsResult.status !== "fulfilled" || !metricsResult.value.ok) {
    return { status: "error" };
  }
  if (routinesResult.status !== "fulfilled") {
    return { status: "error" };
  }
  const resolvedRoutines = routinesForExport(routinesResult.value);
  if (!resolvedRoutines.ok) {
    return { status: "error" };
  }

  const workouts = historyResult.value.workouts;
  const metrics = metricsResult.value.rows;
  const routines = resolvedRoutines.routines;

  if (parsed.format === "json") {
    return {
      status: "ok",
      format: "json",
      filename: exportFilename("json", now),
      mime: "application/json;charset=utf-8",
      content: formatJsonBackup(workouts, metrics, now, routines),
    };
  }

  return {
    status: "ok",
    format: "markdown",
    filename: exportFilename("markdown", now),
    mime: "text/markdown;charset=utf-8",
    content: formatMarkdownDigest(workouts, metrics, parsed.range, now, routines),
  };
}
