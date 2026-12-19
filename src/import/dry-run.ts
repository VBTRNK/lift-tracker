// The import dry run (private plan §7, §8 "Baseline and retry"): parse the
// export, import it twice into one in-memory store, and report counts only.

import { parseStrongCsv } from "./strong.ts";
import {
  findingLines,
  outcomeLine,
  parseLines,
  summarizeParse,
  totalsLine,
  type ParseSummary,
} from "./report.ts";
import {
  importWorkouts,
  MemoryWorkoutStore,
  totals,
  type ImportOutcome,
  type StoreTotals,
} from "./store.ts";

export interface DryRunReport extends ParseSummary {
  firstLines: number[];
  first: ImportOutcome;
  retry: ImportOutcome;
  store: StoreTotals;
}

export async function dryRun(csv: string, newId?: () => string): Promise<DryRunReport> {
  const store = new MemoryWorkoutStore();
  const parsed = parseStrongCsv(csv, newId);
  const first = await importWorkouts(store, parsed.workouts);
  // The retry parses again, as a second run of the script would: new IDs,
  // same import keys.
  const retry = await importWorkouts(store, parseStrongCsv(csv, newId).workouts);
  return {
    ...summarizeParse(parsed),
    firstLines: parsed.firstLines,
    first,
    retry,
    store: totals(store.rows),
  };
}

/** A clean run: no problems, and the retry inserted and changed nothing. */
export function isClean(report: DryRunReport): boolean {
  return (
    report.problems.size === 0 &&
    report.first.stopped === null &&
    report.first.findings.length === 0 &&
    report.retry.stopped === null &&
    report.retry.inserted === 0 &&
    report.retry.findings.length === 0 &&
    report.retry.unchanged === report.first.inserted
  );
}

/** Terminal lines: counts and CSV line numbers only (see report.ts). */
export function formatReport(report: DryRunReport): string[] {
  return [
    "Strong import: dry run into an in-memory store (nothing is written)",
    ...parseLines(report),
    outcomeLine("First import", report.first),
    outcomeLine("Retry", report.retry),
    ...findingLines(report.retry, report.firstLines),
    totalsLine("Store", report.store),
    isClean(report) ? "Result: clean" : "Result: needs attention",
  ];
}
