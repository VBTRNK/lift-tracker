// The Strong import (ADR-010). Local only: the export holds personal data, so
// it never runs in CI against real data and never prints rows.
//
//   node scripts/strong-import.ts <export.csv>
//       Dry run into an in-memory store, imported twice. The default.
//   node scripts/strong-import.ts <export.csv> --env <file>
//       Pre-flight against the database in the env file; writes nothing.
//   node scripts/strong-import.ts <export.csv> --env <file> --write
//       Pre-flight, then insert the new workouts when it is clean.
//
// Run with node directly, never through an npm script: npm echoes the
// command line and keeps it in its debug log, paths included. The script
// itself never prints an argument or the file's free text.
//
// Paths have no default. The env file lives outside this repo and holds
// SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, IMPORT_EMAIL and IMPORT_PASSWORD:
// the importer signs in as the owner with the publishable key (D1). Quote a
// value that contains `#`, which otherwise starts a comment.

import { readFile, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { dryRun, formatReport, isClean } from "../src/import/dry-run.ts";
import { databaseRun, formatDatabaseReport, isDatabaseRunClean } from "../src/import/database-run.ts";
import { ImportInputError } from "../src/import/csv.ts";
import { parseImporterEnv } from "../src/import/supabase-store.ts";

const USAGE = "Usage: node scripts/strong-import.ts <path to the export CSV> [--env <private env file> [--write]]";
const REPO = join(import.meta.dirname, "..");

type Args = { csv: string; env: string | null; write: boolean } | { error: string };

function parseArgs(args: string[]): Args {
  const paths: string[] = [];
  let env: string | null = null;
  let write = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--write") write = true;
    else if (arg === "--env") {
      const value = args[++i];
      if (value === undefined || value.startsWith("--")) return { error: "--env needs a path." };
      env = value;
    } else if (arg.startsWith("--env=")) env = arg.slice("--env=".length);
    // Never echo an argument: it may hold a path, a name or a credential.
    else if (arg.startsWith("--")) return { error: `Unknown option. ${USAGE}` };
    else paths.push(arg);
  }
  if (paths.length !== 1) return { error: USAGE };
  if (write && env === null) return { error: "--write needs --env <private env file>." };
  if (env === "") return { error: "--env needs a path." };
  return { csv: paths[0], env, write };
}

/** True when `file` is this checkout or inside it. */
async function insideRepo(file: string): Promise<boolean> {
  const [repo, target] = await Promise.all([realpath(REPO), realpath(file)]);
  const fold = (path: string) => (process.platform === "win32" ? path.toLowerCase() : path);
  const rel = relative(fold(repo), fold(target));
  // Outside means a real parent step, not a name that starts with "..".
  const outside = rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel);
  return !outside;
}

async function main(argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  if ("error" in args) {
    console.error(args.error);
    return 2;
  }
  let csv: string;
  try {
    csv = await readFile(args.csv, "utf8");
  } catch {
    console.error("Can't read the export.");
    return 2;
  }
  if (args.env === null) {
    const report = await dryRun(csv);
    for (const line of formatReport(report)) console.log(line);
    return isClean(report) ? 0 : 1;
  }

  let envText: string;
  try {
    if (await insideRepo(args.env)) {
      console.error("The env file must live outside this repo.");
      return 2;
    }
    envText = await readFile(args.env, "utf8");
  } catch {
    console.error("Can't read the env file.");
    return 2;
  }
  const env = parseImporterEnv(envText);
  if (!env.ok) {
    console.error(env.problem);
    return 2;
  }
  const report = await databaseRun(csv, env.env, { write: args.write });
  for (const line of formatDatabaseReport(report)) console.log(line);
  return isDatabaseRunClean(report) ? 0 : 1;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    // Only input errors carry a message known to hold no private value.
    console.error(error instanceof ImportInputError ? error.message : "The import stopped on an unexpected error.");
    process.exitCode = 2;
  },
);
