// Terminal lines for the Strong import (ADR-010): counts, CSV line numbers,
// JSON paths and fixed text. Nothing from the file's free text (labels,
// titles, notes), no date, load, email, URL or path, so a report can be
// pasted where others read it.

import { PROBLEM_EFFECT, type ProblemCategory, type StrongParseResult } from "./strong.ts";
import type { ImportOutcome, StoreTotals } from "./store.ts";

export interface ParseSummary {
  rows: number;
  parsedWorkouts: number;
  problems: Map<ProblemCategory, number[]>;
  unmapped: Map<string, number>;
  unmappedLines: Map<string, number>;
  exerciseNotesDropped: number;
  distancesDropped: number;
  loadsRounded: number;
}

export function summarizeParse(parsed: StrongParseResult): ParseSummary {
  const problems = new Map<ProblemCategory, number[]>();
  for (const { category, line } of parsed.problems) {
    problems.set(category, [...(problems.get(category) ?? []), line]);
  }
  return {
    rows: parsed.rows,
    parsedWorkouts: parsed.workouts.length,
    problems,
    unmapped: parsed.unmapped,
    unmappedLines: parsed.unmappedLines,
    exerciseNotesDropped: parsed.exerciseNotesDropped,
    distancesDropped: parsed.distancesDropped,
    loadsRounded: parsed.loadsRounded,
  };
}

const SHOWN = 10;

function lineList(lines: readonly number[]): string {
  return `${lines.slice(0, SHOWN).join(", ")}${lines.length > SHOWN ? ", ..." : ""}`;
}

export function parseLines(summary: ParseSummary): string[] {
  const lines = [
    `Source rows: ${summary.rows}`,
    `Workouts parsed: ${summary.parsedWorkouts}`,
    `Rows with exercise notes not imported: ${summary.exerciseNotesDropped}`,
    `Rows with distances not imported: ${summary.distancesDropped}`,
    `Loads rounded to hundredths: ${summary.loadsRounded}`,
  ];
  if (summary.problems.size === 0) {
    lines.push("Problems: none");
  } else {
    lines.push("Problems, with their effect, by CSV line:");
    for (const [category, at] of summary.problems) {
      lines.push(`  ${category} (${PROBLEM_EFFECT[category]}): ${at.length} (lines ${lineList(at)})`);
    }
  }
  if (summary.unmapped.size === 0) {
    lines.push("Unmapped exercise labels: none");
  } else {
    // By first CSV line, never the label: it is free text from the export.
    lines.push(`Unmapped exercise labels (imported under strong: IDs): ${summary.unmapped.size}`);
    const byLine = [...summary.unmapped].map(([label, rows]) => [summary.unmappedLines.get(label) ?? 0, rows]);
    for (const [line, rows] of byLine.sort((a, b) => a[0] - b[0])) {
      lines.push(`  first at CSV line ${line}: ${rows} set rows`);
    }
  }
  return lines;
}

export function outcomeLine(name: string, outcome: ImportOutcome): string {
  const parts = [
    `${outcome.inserted} inserted`,
    `${outcome.unchanged} unchanged`,
    `${outcome.mismatched} mismatched`,
  ];
  if (outcome.overlapping > 0) parts.push(`${outcome.overlapping} overlapping`);
  if (outcome.conflicts > 0) parts.push(`${outcome.conflicts} conflicts`);
  return `${name}: ${parts.join(", ")}`;
}

/** Each finding by the workout's first CSV line. */
export function findingLines(outcome: ImportOutcome, firstLines: readonly number[]): string[] {
  const groups: [string, number[]][] = [
    ["Stored with other content (skipped, never replaced)", []],
    ["New, but overlapping a stored workout (a possible double log)", []],
    ["Stored by something else during this run (skipped; rerun to compare)", []],
  ];
  const paths: string[] = [];
  for (const finding of outcome.findings) {
    const line = firstLines[finding.index] ?? finding.index + 1;
    if (finding.kind === "mismatch") {
      groups[0][1].push(line);
      if (paths.length < SHOWN) paths.push(`    line ${line}: differs at ${finding.path}`);
    } else if (finding.kind === "overlap") groups[1][1].push(line);
    else groups[2][1].push(line);
  }
  const lines: string[] = [];
  for (const [title, at] of groups) {
    if (at.length === 0) continue;
    lines.push(`${title}: ${at.length} (workouts starting at CSV lines ${lineList(at)})`);
    if (title === groups[0][0]) lines.push(...paths);
  }
  return lines;
}

export function totalsLine(name: string, store: StoreTotals): string {
  return `${name}: ${store.workouts} workouts, ${store.setRows} set rows (${store.repRows} rep, ${store.timedRows} timed, ${store.warmupRows} warm-up), ${store.mixedLoadSessions} exercise sessions with mixed loads`;
}
