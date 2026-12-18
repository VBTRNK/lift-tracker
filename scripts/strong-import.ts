// Dry run of the Strong import (ADR-010). Local only: the export holds
// personal data, so it never runs in CI and never prints rows.
//
//   npm run import:strong -- <path to the export CSV>
//
// The path has no default. The write path arrives with S6 behind an explicit
// flag; until then this script only reads.

import { readFile } from "node:fs/promises";
import { dryRun, formatReport, isClean } from "../src/import/dry-run.ts";

async function main(args: string[]): Promise<number> {
  const paths = args.filter((arg) => !arg.startsWith("--"));
  const flags = args.filter((arg) => arg.startsWith("--"));
  if (flags.length > 0) {
    console.error(`Unknown option: ${flags[0]}. Only the dry run exists.`);
    return 2;
  }
  if (paths.length !== 1) {
    console.error("Usage: npm run import:strong -- <path to the export CSV>");
    return 2;
  }
  let text: string;
  try {
    text = await readFile(paths[0], "utf8");
  } catch {
    console.error("Can't read that file.");
    return 2;
  }
  const report = await dryRun(text);
  for (const line of formatReport(report)) console.log(line);
  return isClean(report) ? 0 : 1;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : "The dry run failed.");
    process.exitCode = 2;
  },
);
