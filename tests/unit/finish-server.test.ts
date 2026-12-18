// T7 (lost response), server half: the finish is idempotent by ID and never
// overwrites. An in-memory store stands in for the table; it returns rows
// the way Postgres does (timestamps with +00:00).

import assert from "node:assert/strict";
import { test } from "node:test";
import { checkWith, finishWith, type WorkoutStore } from "../../src/lib/finish.ts";
import type { Workout } from "../../src/domain/types.ts";
import { lift, sets, workout } from "./helpers.ts";

class MemoryStore implements WorkoutStore {
  rows = new Map<string, Workout>();
  failInsert = false;
  failRead = false;
  async insert(row: Workout) {
    if (this.failInsert) return "error" as const;
    if (this.rows.has(row.id)) return "duplicate" as const;
    this.rows.set(row.id, structuredClone(row));
    return "inserted" as const;
  }
  async read(id: string) {
    if (this.failRead) return "error" as const;
    const row = this.rows.get(id);
    if (!row) return { found: false as const };
    const pg = (iso: string) => iso.replace(/\.000Z$/, "+00:00");
    return { found: true as const, row: { ...structuredClone(row), started_at: pg(row.started_at), ended_at: pg(row.ended_at) } };
  }
}

function submission(): Workout {
  const w = workout("2026-03-02T17:00:00Z", [lift("seated_leg_curl", sets(42.5, 12, 11))], "A");
  return { ...w, id: "22222222-2222-4222-8222-222222222222" };
}

test("T7: a finish saved before its response was lost is a success on retry, stored once", async () => {
  const store = new MemoryStore();
  const sent = submission();
  assert.deepEqual(await finishWith(store, sent), { status: "saved" });
  // The client never saw that answer and retries the same frozen submission.
  assert.deepEqual(await finishWith(store, structuredClone(sent)), { status: "saved" });
  assert.equal(store.rows.size, 1);
  assert.deepEqual(await checkWith(store, sent), { status: "saved" });
});

test("T7: a different workout under the same ID is a conflict and is never overwritten", async () => {
  const store = new MemoryStore();
  const first = submission();
  await finishWith(store, first);
  const other = structuredClone(first);
  other.exercises[0].sets[1].reps = 10;
  assert.deepEqual(await finishWith(store, other), { status: "conflict", path: "exercises[0].sets[1].reps" });
  assert.equal(store.rows.get(first.id)?.exercises[0].sets[1].reps, 11);
});

test("T7: a true failure leaves nothing stored, and the check by ID says so", async () => {
  const store = new MemoryStore();
  store.failInsert = true;
  assert.deepEqual(await finishWith(store, submission()), { status: "error" });
  assert.equal(store.rows.size, 0);
  assert.deepEqual(await checkWith(store, submission()), { status: "absent" });
  store.failRead = true;
  assert.deepEqual(await checkWith(store, submission()), { status: "error" });
});

test("the server rejects invalid submissions before writing", async () => {
  const store = new MemoryStore();
  const notUuid = { ...submission(), id: "abc" };
  assert.equal((await finishWith(store, notUuid)).status, "invalid");
  const imported = { ...submission(), source: "strong_import", routine_key: null, import_key: "strong:x" };
  assert.equal((await finishWith(store, imported)).status, "invalid");
  const blankLoad = submission();
  blankLoad.exercises[0].sets[0].weight_kg = null;
  assert.equal((await finishWith(store, blankLoad)).status, "invalid");
  assert.equal(store.rows.size, 0);
});

test("only the row's own fields are written", async () => {
  const store = new MemoryStore();
  await finishWith(store, { ...submission(), owner_id: "33333333-3333-4333-8333-333333333333", extra: 1 });
  const row = [...store.rows.values()][0] as unknown as Record<string, unknown>;
  assert.deepEqual(Object.keys(row).sort(), [
    "ended_at", "exercises", "id", "import_key", "note", "routine_key", "source", "started_at", "title",
  ]);
});
