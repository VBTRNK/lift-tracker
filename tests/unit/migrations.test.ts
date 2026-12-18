import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, test } from "node:test";
import { compareCatalogue } from "../../scripts/catalogue-parity.mjs";
import { checkMigrationNames } from "../../scripts/check-migration-names.mjs";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "lift-tracker-mig-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

test("the repository's own migrations are well named (ADR-004)", () => {
  const dir = path.resolve(import.meta.dirname, "../../supabase/migrations");
  assert.deepEqual(checkMigrationNames(dir), []);
});

test("badly named and duplicate-version migrations are rejected", () => {
  const dir = makeTempDir();
  writeFileSync(path.join(dir, "20261218120000_wrong_prefix.sql"), "-- x\n");
  writeFileSync(path.join(dir, "20261218_lift_tracker_short.sql"), "-- x\n");
  writeFileSync(path.join(dir, "20261218120000_lift_tracker_ok.sql"), "-- x\n");
  writeFileSync(path.join(dir, "20261218120000_lift_tracker_dup.sql"), "-- x\n");

  const problems = checkMigrationNames(dir);
  assert.equal(problems.length, 3);
  assert.ok(problems.some((p) => p.includes("wrong_prefix")));
  assert.ok(problems.some((p) => p.includes("short")));
  assert.ok(problems.some((p) => p.includes("Duplicate migration version")));
});

test("catalogue parity reports missing and drifted copies", () => {
  const source = makeTempDir();
  const catalogue = makeTempDir();
  writeFileSync(path.join(source, "20261218120000_lift_tracker_init.sql"), "select 1;\n");
  writeFileSync(path.join(source, "20261219120000_lift_tracker_next.sql"), "select 2;\n");
  writeFileSync(path.join(catalogue, "20261218120000_lift_tracker_init.sql"), "select 1;\n");

  assert.deepEqual(compareCatalogue(source, catalogue).problems, [
    "20261219120000_lift_tracker_next.sql is not in the catalogue. Merge its VBTRNK/supabase PR first.",
  ]);

  writeFileSync(path.join(catalogue, "20261219120000_lift_tracker_next.sql"), "select 3;\n");
  assert.deepEqual(compareCatalogue(source, catalogue).problems, [
    "20261219120000_lift_tracker_next.sql differs from the catalogue copy. Migrations are copied unchanged.",
  ]);

  writeFileSync(path.join(catalogue, "20261219120000_lift_tracker_next.sql"), "select 2;\n");
  const clean = compareCatalogue(source, catalogue);
  assert.deepEqual(clean.problems, []);
  assert.equal(clean.count, 2);
});
