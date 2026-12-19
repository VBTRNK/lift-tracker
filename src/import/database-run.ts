// The import against a database (ADR-010): sign in as the owner, check the
// allow-list, run the pre-flight against what is stored and, when asked and
// clean, write the new workouts. Reports counts only.

import { parseStrongCsv } from "./strong.ts";
import { parseLines, findingLines, summarizeParse, totalsLine, type ParseSummary } from "./report.ts";
import { importWorkouts, totals, type ImportOutcome, type StoreTotals } from "./store.ts";
import {
  isAllowed,
  isLoopback,
  signInOwner,
  signOutOwner,
  supabaseWorkoutStore,
  type ImporterEnv,
} from "./supabase-store.ts";

export type Access = "allowed" | "sign_in_failed" | "not_allowed" | "unknown";

export interface DatabaseRunReport extends ParseSummary {
  firstLines: number[];
  target: "local" | "hosted";
  /** The write flag was given. */
  writeAsked: boolean;
  access: Access;
  /** Null when the run stopped before the pre-flight. */
  outcome: ImportOutcome | null;
  /** Imported workouts stored after the run, as the account reads them. */
  imported: StoreTotals | null;
}

export async function databaseRun(
  csv: string,
  env: ImporterEnv,
  options: { write: boolean; chunkSize?: number; newId?: () => string },
): Promise<DatabaseRunReport> {
  const parsed = parseStrongCsv(csv, options.newId);
  const report: DatabaseRunReport = {
    ...summarizeParse(parsed),
    firstLines: parsed.firstLines,
    target: isLoopback(new URL(env.url)) ? "local" : "hosted",
    writeAsked: options.write,
    access: "sign_in_failed",
    outcome: null,
    imported: null,
  };
  const session = await signInOwner(env);
  if (!session.ok) return report;
  try {
    const allowed = await isAllowed(session.client);
    report.access = allowed === null ? "unknown" : allowed ? "allowed" : "not_allowed";
    if (!allowed) return report;
    const store = supabaseWorkoutStore(session.client);
    report.outcome = await importWorkouts(store, parsed.workouts, {
      // A file with problems is never written: each problem changes what
      // would be stored, so the owner decides first.
      write: options.write && report.problems.size === 0,
      chunkSize: options.chunkSize,
    });
    const after = await store.readAll();
    if (Array.isArray(after)) {
      report.imported = totals(after.filter((workout) => workout.source === "strong_import"));
    }
    return report;
  } finally {
    await signOutOwner(session.client);
  }
}

export function isDatabaseRunClean(report: DatabaseRunReport): boolean {
  const outcome = report.outcome;
  if (report.access !== "allowed" || outcome === null || report.problems.size > 0) return false;
  if (outcome.findings.length > 0) return false;
  if (report.writeAsked) return outcome.stopped === null && outcome.inserted === outcome.fresh;
  return outcome.stopped === "preflight_only";
}

const ACCESS_LINE: Record<Exclude<Access, "allowed">, string> = {
  sign_in_failed: "Sign-in failed: nothing read or written.",
  not_allowed: "This account is not on the allow-list: nothing read or written.",
  unknown: "Couldn't check the allow-list: nothing read or written.",
};

/** Terminal lines: counts, CSV lines and paths; never a value, URL or email. */
export function formatDatabaseReport(report: DatabaseRunReport): string[] {
  const where = report.target === "local" ? "a local stack" : "a hosted project";
  const lines = [
    report.writeAsked
      ? `Strong import: pre-flight, then write into ${where} as the signed-in owner`
      : `Strong import: pre-flight against ${where} (nothing is written)`,
    ...parseLines(report),
  ];
  if (report.access !== "allowed") {
    lines.push(ACCESS_LINE[report.access], "Result: needs attention");
    return lines;
  }
  lines.push("Account: on the allow-list");
  const outcome = report.outcome!;
  if (outcome.stopped === "denied" || outcome.stopped === "error") {
    if (outcome.fresh === 0 && outcome.unchanged === 0 && outcome.findings.length === 0) {
      lines.push("Couldn't read the stored workouts: nothing written.", "Result: needs attention");
      return lines;
    }
  }
  const parts = [`${outcome.fresh} new`, `${outcome.unchanged} unchanged`, `${outcome.mismatched} mismatched`];
  if (outcome.overlapping > 0) parts.push(`${outcome.overlapping} overlapping`);
  lines.push(`Pre-flight: ${parts.join(", ")}`);
  if (report.writeAsked) {
    if (report.problems.size > 0) {
      lines.push("Nothing written: the file has problems (listed above).");
    } else if (outcome.stopped === "overlap") {
      lines.push("Nothing written: new workouts overlap stored ones.");
    } else {
      const conflicts = outcome.conflicts > 0 ? `, ${outcome.conflicts} conflicts` : "";
      lines.push(`Write: ${outcome.inserted} inserted${conflicts}`);
      if (outcome.stopped === "denied") lines.push("Stopped: the database refused a write. A rerun skips what is stored.");
      if (outcome.stopped === "error") lines.push("Stopped by a database error. A rerun skips what is stored.");
    }
  }
  lines.push(...findingLines(outcome, report.firstLines));
  if (report.imported) lines.push(totalsLine("Imported workouts stored", report.imported));
  lines.push(isDatabaseRunClean(report) ? "Result: clean" : "Result: needs attention");
  return lines;
}
