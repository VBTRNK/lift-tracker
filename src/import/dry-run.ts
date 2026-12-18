// The import dry run (private plan §7, §8 "Baseline and retry"): parse the
// export, import it twice into one in-memory store, and report counts only.

import {
  parseStrongCsv,
  PROBLEM_EFFECT,
  type ProblemCategory,
  type StrongParseResult,
} from "./strong.ts";
import {
  importWorkouts,
  MemoryWorkoutStore,
  totals,
  type ImportOutcome,
  type StoreTotals,
} from "./store.ts";

export interface DryRunReport {
  rows: number;
  parsedWorkouts: number;
  problems: Map<ProblemCategory, number[]>;
  unmapped: Map<string, number>;
  setNotesDropped: number;
  loadsRounded: number;
  first: ImportOutcome;
  retry: ImportOutcome;
  store: StoreTotals;
}

export async function dryRun(csv: string, newId?: () => string): Promise<DryRunReport> {
  const store = new MemoryWorkoutStore();
  const parsed: StrongParseResult = parseStrongCsv(csv, newId);
  const first = await importWorkouts(store, parsed.workouts);
  // The retry parses again, as a second run of the script would: new IDs,
  // same import keys.
  const retry = await importWorkouts(store, parseStrongCsv(csv, newId).workouts);
  const problems = new Map<ProblemCategory, number[]>();
  for (const { category, line } of parsed.problems) {
    problems.set(category, [...(problems.get(category) ?? []), line]);
  }
  return {
    rows: parsed.rows,
    parsedWorkouts: parsed.workouts.length,
    problems,
    unmapped: parsed.unmapped,
    setNotesDropped: parsed.setNotesDropped,
    loadsRounded: parsed.loadsRounded,
    first,
    retry,
    store: totals(store.rows),
  };
}

/** A clean run: no problems, and the retry inserted and changed nothing. */
export function isClean(report: DryRunReport): boolean {
  return (
    report.problems.size === 0 &&
    report.retry.inserted === 0 &&
    report.retry.mismatched === 0 &&
    report.retry.unchanged === report.first.inserted
  );
}

/**
 * Terminal lines: counts, problem line numbers and unmapped exercise labels.
 * Never a date, load, note or workout title.
 */
export function formatReport(report: DryRunReport): string[] {
  const lines = [
    "Strong import: dry run into an in-memory store (nothing is written)",
    `Source rows: ${report.rows}`,
    `Workouts parsed: ${report.parsedWorkouts}`,
    `First import: ${report.first.inserted} inserted, ${report.first.unchanged} unchanged, ${report.first.mismatched} mismatched`,
    `Retry: ${report.retry.inserted} inserted, ${report.retry.unchanged} unchanged, ${report.retry.mismatched} mismatched`,
    `Store: ${report.store.workouts} workouts, ${report.store.setRows} set rows (${report.store.repRows} rep, ${report.store.timedRows} timed, ${report.store.warmupRows} warm-up)`,
    `Exercise sessions with mixed loads: ${report.store.mixedLoadSessions}`,
    `Set notes not imported: ${report.setNotesDropped}`,
    `Loads rounded to hundredths: ${report.loadsRounded}`,
  ];
  if (report.problems.size === 0) {
    lines.push("Problems: none");
  } else {
    lines.push("Problems, with their effect, by CSV line:");
    for (const [category, at] of report.problems) {
      const shown = at.slice(0, 10).join(", ");
      lines.push(
        `  ${category} (${PROBLEM_EFFECT[category]}): ${at.length} (lines ${shown}${at.length > 10 ? ", ..." : ""})`,
      );
    }
  }
  if (report.unmapped.size === 0) {
    lines.push("Unmapped exercise labels: none");
  } else {
    lines.push("Unmapped exercise labels (imported under strong: IDs), with set rows:");
    for (const [label, count] of [...report.unmapped].sort()) lines.push(`  ${label}: ${count}`);
  }
  lines.push(isClean(report) ? "Result: clean" : "Result: needs attention");
  return lines;
}
