// Wave 4 Slice 2a (#33 part 1, Decision 2B) unit tests: routine validation,
// structural equality, N-routine rotation, concurrency-safe store actions,
// missing-table & per-routine-invalid isolation, template custom exercise
// merge, draft template_revision resilience, and phone rest clear rules.
// Invented data only.

import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  createDraft,
  parseStoredDraft,
  presetPlan,
  templateFromPlan,
  type LocalDraft,
} from "../../src/domain/draft.ts";
import { customExercises, mergeCustomExercises, type ExerciseDefinition } from "../../src/domain/exercises.ts";
import { nextPreset } from "../../src/domain/rotation.ts";
import {
  DEFAULT_ROUTINES,
  editorSlotRest,
  newRoutineKey,
  nextSlotKey,
  restIdsToClearOnReset,
  restIdsToClearOnSave,
  templateCustomExercises,
  type Routine,
} from "../../src/domain/routines.ts";
import { validateWorkout } from "../../src/domain/validate.ts";
import {
  compareRoutines,
  MAX_ROUTINE_TEMPLATES,
  normalizeRoutine,
  validateRoutine,
} from "../../src/domain/validate-routine.ts";
import { clearRestDefaults, readRestDefaults, writeRestDefault } from "../../src/lib/draft-storage.ts";
import { loggerData } from "../../src/lib/offline-data.ts";
import {
  deleteRoutineWith,
  isMissingRoutineTableError,
  loadRoutines,
  parseStoredRoutineRow,
  reorderRoutinesWith,
  restoreDefaultRoutineWith,
  restoreDefaultRoutinesWith,
  routinesForExport,
  saveRoutineWith,
  splitHomeRoutines,
  usableRoutines,
  type RoutineInsertRow,
  type RoutineStore,
  type StoredRoutineRow,
} from "../../src/lib/routines.ts";
import { lift, sets, workout } from "./helpers.ts";

const hipThrust: ExerciseDefinition = {
  id: "custom:reps:hipthrust",
  label: "Hip thrust",
  unit_label: "kg",
  metric_type: "weight_reps",
};

const sidePlank: ExerciseDefinition = {
  id: "custom:hold_side:sideplank",
  label: "Side plank",
  unit_label: "s per side",
  metric_type: "duration",
  timing: "per_side",
};

const strongFly: ExerciseDefinition = {
  id: "strong:cable_fly",
  label: "Cable fly",
  unit_label: "kg",
  metric_type: "weight_reps",
};

function makeCustomRoutine(key = "r_a1b2c3d4", overrides: Partial<Routine> = {}): Routine {
  return {
    key,
    title: "Workout C",
    position: 2,
    in_rotation: true,
    slots: [
      {
        slot: "slot-1",
        kind: "main",
        exercise_ids: ["leg_press"],
        sets: 3,
        target: { min: 10, max: 15, unit: "reps" },
        rest_sec: 120,
      },
      {
        slot: "slot-2",
        kind: "finisher",
        exercise_ids: [hipThrust.id],
        custom_exercises: { [hipThrust.id]: hipThrust },
        sets: 2,
        target: null,
        rest_sec: 90,
      },
    ],
    ...overrides,
  };
}

class MemoryRoutineStore implements RoutineStore {
  rows: StoredRoutineRow[] = [];
  failNext: "none" | "list_error" | "list_unsupported" | "insert_error" | "update_error" | "delete_error" = "none";
  onBeforeInsert?: () => void;
  onBeforeUpdate?: () => void;
  onBeforeRemove?: () => void;

  async list() {
    if (this.failNext === "list_error") return { status: "error" as const };
    if (this.failNext === "list_unsupported") return { status: "unsupported" as const };
    return { status: "ok" as const, rows: structuredClone(this.rows) };
  }

  async insertMany(batch: readonly RoutineInsertRow[]) {
    this.onBeforeInsert?.();
    if (this.failNext === "insert_error") return "error" as const;
    // Atomic all-or-nothing multi-row insert, matching Postgres.
    const existingKeys = new Set(this.rows.map((r) => r.routine_key));
    const batchKeys = new Set<string>();
    for (const row of batch) {
      if (existingKeys.has(row.routine_key) || batchKeys.has(row.routine_key)) return "duplicate" as const;
      batchKeys.add(row.routine_key);
    }
    for (const row of batch) {
      this.rows.push(structuredClone(row));
    }
    return "inserted" as const;
  }

  async update(
    routineKey: string,
    expectedRevision: number,
    fields: Pick<RoutineInsertRow, "title" | "position" | "in_rotation" | "slots">,
  ) {
    this.onBeforeUpdate?.();
    if (this.failNext === "update_error") return "error" as const;
    const row = this.rows.find((r) => r.routine_key === routineKey && r.revision === expectedRevision);
    if (!row) return "none" as const;
    row.title = fields.title;
    row.position = fields.position;
    row.in_rotation = fields.in_rotation;
    row.slots = structuredClone(fields.slots);
    row.revision = expectedRevision + 1;
    return "updated" as const;
  }

  async updatePosition(routineKey: string, expectedRevision: number, position: number) {
    this.onBeforeUpdate?.();
    if (this.failNext === "update_error") return "error" as const;
    const row = this.rows.find((r) => r.routine_key === routineKey && r.revision === expectedRevision);
    if (!row) return "none" as const;
    row.position = position;
    row.revision = expectedRevision + 1;
    return "updated" as const;
  }

  async remove(routineKey: string, expectedRevision: number) {
    this.onBeforeRemove?.();
    if (this.failNext === "delete_error") return "error" as const;
    const index = this.rows.findIndex((r) => r.routine_key === routineKey && r.revision === expectedRevision);
    if (index < 0) return "none" as const;
    this.rows.splice(index, 1);
    return "deleted" as const;
  }
}

// ---------------------------------------------------------------------------
// Validation & comparison

test("#33: validateRoutine accepts defaults, custom exercises, Strong IDs, multi-variant slots, and null targets", () => {
  assert.deepEqual(validateRoutine(DEFAULT_ROUTINES.A), []);
  assert.deepEqual(validateRoutine(DEFAULT_ROUTINES.B), []);
  assert.deepEqual(validateRoutine(makeCustomRoutine()), []);

  const multiCustom = makeCustomRoutine("r_deadbeef", {
    in_rotation: false,
    slots: [
      {
        slot: "slot-1",
        kind: "optional",
        exercise_ids: [hipThrust.id, strongFly.id, "pull_up"],
        custom_exercises: { [hipThrust.id]: hipThrust, [strongFly.id]: strongFly },
        choice: { label: "Bonus", ask_first: true },
        sets: 20,
        target: { min: 1, max: 1000, unit: "reps" },
        rest_sec: 600,
      },
      {
        slot: "slot-2",
        kind: "finisher",
        exercise_ids: [sidePlank.id, "adductor_squeeze"],
        custom_exercises: { [sidePlank.id]: sidePlank },
        choice: { label: "Core hold" },
        sets: 1,
        target: { min: 15, max: 30, unit: "seconds" },
        rest_sec: 15,
      },
      {
        // Mixed-metric multi-variant slot is valid with target: null.
        slot: "slot-3",
        kind: "optional",
        exercise_ids: ["weighted_decline_crunch", "copenhagen_plank"],
        choice: { label: "Core" },
        sets: 2,
        target: null,
        rest_sec: 90,
      },
    ],
  });
  assert.deepEqual(validateRoutine(multiCustom), []);
});

test("#33: validateRoutine enforces every W4-5 constraint", () => {
  const check = (mutate: (copy: Record<string, unknown>) => void) => {
    const copy = structuredClone(makeCustomRoutine()) as unknown as Record<string, unknown>;
    mutate(copy);
    return validateRoutine(copy);
  };
  const slot0 = (copy: Record<string, unknown>) => (copy.slots as Record<string, unknown>[])[0];

  // Key, title, position, in_rotation, unknown top-level keys.
  for (const badKey of ["", " A", "A ", "A B", "A/B", "A\n", "a".repeat(65), 123]) {
    assert.ok(check((c) => { c.key = badKey; }).some((p) => p.startsWith("key:")), String(badKey));
  }
  assert.ok(check((c) => { c.title = "   "; }).some((p) => p.startsWith("title:")));
  assert.ok(check((c) => { c.title = "t".repeat(201); }).some((p) => p.startsWith("title:")));
  assert.ok(check((c) => { c.position = -1; }).some((p) => p.startsWith("position:")));
  assert.ok(check((c) => { c.position = 1.5; }).some((p) => p.startsWith("position:")));
  assert.ok(check((c) => { c.in_rotation = "yes"; }).some((p) => p.startsWith("in_rotation:")));
  assert.ok(check((c) => { c.extra = 1; }).some((p) => p.startsWith("extra:")));

  // Slot count & slot keys.
  assert.ok(check((c) => { c.slots = []; }).some((p) => p.startsWith("slots:")));
  assert.ok(
    check((c) => {
      c.slots = Array.from({ length: 31 }, (_, i) => ({
        slot: `slot-${i}`,
        kind: "main",
        exercise_ids: ["leg_press"],
        sets: 1,
        target: null,
        rest_sec: 90,
      }));
    }).some((p) => p.startsWith("slots:")),
  );
  assert.ok(check((c) => { slot0(c).slot = ""; }).some((p) => p.includes(".slot:")));
  assert.ok(check((c) => { slot0(c).slot = "s".repeat(65); }).some((p) => p.includes(".slot:")));
  assert.ok(check((c) => { (c.slots as Record<string, unknown>[])[1].slot = "slot-1"; }).some((p) => p.includes("duplicate slot key")));
  assert.ok(check((c) => { slot0(c).kind = "warmup"; }).some((p) => p.includes(".kind:")));

  // Exercise IDs, duplicates, historical rejection, custom definitions.
  assert.ok(check((c) => { slot0(c).exercise_ids = ["chest_dip_unconfirmed"]; }).some((p) => p.includes("historical")));
  assert.ok(check((c) => { slot0(c).exercise_ids = ["leg_press", "leg_press"]; slot0(c).choice = { label: "Dup" }; }).some((p) => p.includes("duplicate exercise")));
  assert.ok(
    check((c) => {
      (c.slots as Record<string, unknown>[])[1].exercise_ids = ["leg_press"];
      delete (c.slots as Record<string, unknown>[])[1].custom_exercises;
    }).some((p) => p.includes("another slot")),
  );
  assert.ok(
    check((c) => {
      slot0(c).exercise_ids = ["incline_db_press", "pull_up", "leg_press", "seated_leg_curl", "db_lateral_raise", "db_bicep_curl"];
      slot0(c).choice = { label: "Too many" };
    }).some((p) => p.includes(".exercise_ids:")),
  );
  assert.ok(
    check((c) => {
      slot0(c).custom_exercises = { leg_press: { id: "leg_press", label: "Leg press", unit_label: "kg", metric_type: "weight_reps" } };
    }).some((p) => p.includes("catalogue exercises must not be embedded")),
  );
  assert.ok(
    check((c) => {
      delete (c.slots as Record<string, unknown>[])[1].custom_exercises;
    }).some((p) => p.includes("definition required")),
  );
  assert.ok(
    check((c) => {
      (c.slots as Record<string, unknown>[])[1].custom_exercises = {
        [hipThrust.id]: { ...hipThrust, metric_type: "duration", timing: "single", unit_label: "s" },
      };
    }).some((p) => p.includes("custom ID made for this metric")),
  );
  assert.ok(
    check((c) => {
      (c.slots as Record<string, unknown>[])[1].custom_exercises = {
        [hipThrust.id]: hipThrust,
        "custom:reps:orphan": { id: "custom:reps:orphan", label: "Orphan", unit_label: "kg", metric_type: "weight_reps" },
      };
    }).some((p) => p.includes("not listed in exercise_ids")),
  );

  // Choice rules.
  assert.ok(check((c) => { slot0(c).choice = { label: "Unneeded" }; }).some((p) => p.includes(".choice:")));
  assert.ok(check((c) => { slot0(c).exercise_ids = ["leg_press", "seated_leg_curl"]; }).some((p) => p.includes(".choice:")));
  assert.ok(
    check((c) => {
      slot0(c).exercise_ids = ["leg_press", "seated_leg_curl"];
      slot0(c).choice = { label: "x".repeat(61) };
    }).some((p) => p.includes(".choice.label:")),
  );
  assert.ok(
    check((c) => {
      slot0(c).exercise_ids = ["leg_press", "seated_leg_curl"];
      slot0(c).choice = { label: "Legs", ask_first: false };
    }).some((p) => p.includes(".choice.ask_first:")),
  );

  // Sets, rest, and target rules.
  for (const badSets of [0, 21, 2.5, "3"]) {
    assert.ok(check((c) => { slot0(c).sets = badSets; }).some((p) => p.includes(".sets:")), String(badSets));
  }
  for (const badRest of [0, 10, 20, 615, 90.5]) {
    assert.ok(check((c) => { slot0(c).rest_sec = badRest; }).some((p) => p.includes(".rest_sec:")), String(badRest));
  }
  assert.ok(check((c) => { slot0(c).target = { min: 8.5, max: 10, unit: "reps" }; }).some((p) => p.includes(".target.min:")));
  assert.ok(check((c) => { slot0(c).target = { min: 12, max: 10, unit: "reps" }; }).some((p) => p.includes(".target.max:")));
  assert.ok(check((c) => { slot0(c).target = { min: 10, max: 20, unit: "seconds" }; }).some((p) => p.includes("timed hold")));
  assert.ok(
    check((c) => {
      slot0(c).exercise_ids = ["copenhagen_plank"];
      slot0(c).target = { min: 10, max: 20, unit: "reps" };
    }).some((p) => p.includes("counts reps")),
  );
  assert.ok(
    check((c) => {
      slot0(c).exercise_ids = ["weighted_decline_crunch", "copenhagen_plank"];
      slot0(c).choice = { label: "Core" };
      slot0(c).target = { min: 10, max: 15, unit: "reps" };
    }).some((p) => p.includes(".target.unit:")),
  );
});

test("#33: compareRoutines ignores JSONB key order and catches every real change", () => {
  const base = makeCustomRoutine();
  // Simulate Postgres jsonb key reordering and surrounding whitespace.
  const reordered: Routine = {
    slots: [
      {
        rest_sec: 120,
        target: { unit: "reps", max: 15, min: 10 },
        sets: 3,
        exercise_ids: ["leg_press"],
        kind: "main",
        slot: "slot-1",
      },
      {
        rest_sec: 90,
        target: null,
        sets: 2,
        custom_exercises: {
          [hipThrust.id]: { metric_type: "weight_reps", unit_label: "kg", label: "Hip thrust ", id: hipThrust.id },
        },
        exercise_ids: [hipThrust.id],
        kind: "finisher",
        slot: "slot-2",
      },
    ],
    in_rotation: true,
    position: 2,
    title: "  Workout C  ",
    key: "r_a1b2c3d4",
  };
  assert.equal(compareRoutines(base, reordered), true);
  assert.equal(compareRoutines(base, { ...base, title: "Workout C2" }), false);
  assert.equal(compareRoutines(base, { ...base, position: 3 }), false);
  assert.equal(compareRoutines(base, { ...base, in_rotation: false }), false);
  assert.equal(
    compareRoutines(base, {
      ...base,
      slots: [{ ...base.slots[0], sets: 4 }, base.slots[1]],
    }),
    false,
  );
  assert.equal(
    compareRoutines(base, {
      ...base,
      slots: [{ ...base.slots[0], target: null }, base.slots[1]],
    }),
    false,
  );
});

test("#33: nextSlotKey and newRoutineKey produce valid deterministic / collision-free keys", () => {
  assert.equal(nextSlotKey([]), "slot-1");
  assert.equal(nextSlotKey([{ slot: "1" }, { slot: "slot-1" }, { slot: "slot-2" }]), "slot-3");
  const key = newRoutineKey(new Set(["r_00000001"]), () => "00000002");
  assert.equal(key, "r_00000002");
});

// ---------------------------------------------------------------------------
// Rotation & widened validateWorkout

test("#33: nextPreset handles A/B, 3+ rotating routines, non-rotating templates, deleted routines, and 0 rotating", () => {
  const c = makeCustomRoutine("r_c", { position: 2, in_rotation: true });
  const bonus = makeCustomRoutine("r_bonus", { position: 3, in_rotation: false });
  const three = [DEFAULT_ROUTINES.A, DEFAULT_ROUTINES.B, c, bonus];

  assert.equal(nextPreset([], three), null);
  const wA = workout("2026-03-01T17:00:00Z", [lift("leg_press", sets(90, 10))], "A");
  const wB = workout("2026-03-03T17:00:00Z", [lift("leg_press", sets(90, 10))], "B");
  const wC = workout("2026-03-05T17:00:00Z", [lift("leg_press", sets(90, 10))], "r_c");
  const wBonus = workout("2026-03-06T17:00:00Z", [lift("leg_press", sets(90, 10))], "r_bonus");
  const wDeleted = workout("2026-03-07T17:00:00Z", [lift("leg_press", sets(90, 10))], "r_deleted");
  const wCustom = workout("2026-03-08T17:00:00Z", [lift("leg_press", sets(90, 10))], "custom");

  assert.equal(nextPreset([wA], three), "B");
  assert.equal(nextPreset([wA, wB], three), "r_c");
  assert.equal(nextPreset([wA, wB, wC], three), "A");
  // Non-rotating, deleted, and custom workouts never disrupt rotation.
  assert.equal(nextPreset([wA, wB, wBonus, wDeleted, wCustom], three), "r_c");
  // Reordering changes rotation order.
  const reordered = [
    { ...c, position: 0 },
    { ...DEFAULT_ROUTINES.A, position: 1 },
    { ...DEFAULT_ROUTINES.B, position: 2 },
  ];
  assert.equal(nextPreset([wC], reordered), "A");
  assert.equal(nextPreset([wB], reordered), "r_c");
  // Only deleted routine in history -> null.
  assert.equal(nextPreset([wDeleted], three), null);
  // Zero rotating routines -> null.
  assert.equal(
    nextPreset([wA], [{ ...DEFAULT_ROUTINES.A, in_rotation: false }, { ...DEFAULT_ROUTINES.B, in_rotation: false }]),
    null,
  );
});

test("#33: validateWorkout accepts arbitrary slug routine_key and rejects bad ones", () => {
  const ok = workout("2026-03-01T17:00:00Z", [lift("leg_press", sets(90, 10))], "r_1234abcd");
  assert.deepEqual(validateWorkout(ok), []);
  for (const bad of ["", " A", "A B", "A/B", "A\n", "x".repeat(65)]) {
    const w = workout("2026-03-01T17:00:00Z", [lift("leg_press", sets(90, 10))], bad);
    assert.ok(validateWorkout(w).some((p) => p.startsWith("routine_key:")), JSON.stringify(bad));
  }
});

// ---------------------------------------------------------------------------
// Store actions: seeding, concurrency, deletion, reordering, recovery

test("#33: first-write seeding never resurrects deleted defaults and prevents ghost resurrection", async () => {
  const store = new MemoryRoutineStore();
  // First edit of A seeds B alongside edited A.
  const editedA: Routine = { ...DEFAULT_ROUTINES.A, title: "Upper A" };
  assert.deepEqual(await saveRoutineWith(store, "A", 0, editedA), { status: "saved", revision: 1 });
  assert.deepEqual(store.rows.map((r) => [r.routine_key, r.title, r.revision]), [
    ["A", "Upper A", 1],
    ["B", "Workout B", 1],
  ]);

  // Deleting B leaves only A.
  assert.deepEqual(await deleteRoutineWith(store, "B", 1), { status: "deleted" });
  assert.deepEqual(store.rows.map((r) => r.routine_key), ["A"]);

  // Deleting last remaining routine is refused.
  assert.deepEqual(await deleteRoutineWith(store, "A", 1), { status: "last_routine" });
  assert.deepEqual(store.rows.map((r) => r.routine_key), ["A"]);

  // Stale tab trying to save B at rev 0 gets "deleted" and never resurrects B!
  assert.deepEqual(await saveRoutineWith(store, "B", 0, { ...DEFAULT_ROUTINES.B, title: "Ghost B" }), {
    status: "deleted",
  });
  assert.deepEqual(store.rows.map((r) => r.routine_key), ["A"]);

  // Creating C on the already-seeded table never resurrects deleted B!
  const c = makeCustomRoutine("r_11112222");
  assert.deepEqual(await saveRoutineWith(store, c.key, 0, c), { status: "saved", revision: 1 });
  assert.deepEqual(store.rows.map((r) => r.routine_key), ["A", "r_11112222"]);

  // Lost-response retry creating the same C at rev 0 returns saved cleanly.
  assert.deepEqual(await saveRoutineWith(store, c.key, 0, c), { status: "saved", revision: 1 });
  // Different content at the same key returns changed.
  assert.deepEqual(await saveRoutineWith(store, c.key, 0, { ...c, title: "Other C" }), { status: "changed" });
});

test("#33: deleting default A from 0 rows seeds B and rejects stale concurrent edit of A", async () => {
  const store = new MemoryRoutineStore();
  assert.deepEqual(await deleteRoutineWith(store, "A", 0), { status: "deleted" });
  assert.deepEqual(store.rows.map((r) => [r.routine_key, r.revision]), [["B", 1]]);
  // Retrying delete A at rev 0 is idempotent.
  assert.deepEqual(await deleteRoutineWith(store, "A", 0), { status: "deleted" });

  // Concurrent race: Tab 2 reads 0 rows while trying to edit A, Tab 1 deletes A before Tab 2's insert lands.
  const raceStore = new MemoryRoutineStore();
  raceStore.onBeforeInsert = () => {
    raceStore.onBeforeInsert = undefined;
    // Tab 1 seeded only B (deleted A) right before Tab 2's atomic [editedA, defaultB] insert.
    raceStore.rows.push({
      routine_key: "B",
      title: DEFAULT_ROUTINES.B.title,
      position: 1,
      in_rotation: true,
      slots: DEFAULT_ROUTINES.B.slots,
      revision: 1,
    });
  };
  assert.deepEqual(
    await saveRoutineWith(raceStore, "A", 0, { ...DEFAULT_ROUTINES.A, title: "Late A" }),
    { status: "deleted" },
  );
  assert.deepEqual(raceStore.rows.map((r) => r.routine_key), ["B"], "atomic rollback prevented resurrecting A");
});

test("#33: conditional update handles lost-response retry, concurrent edit, deleted, invalid, outage, and 20-template cap", async () => {
  const store = new MemoryRoutineStore();
  const c = makeCustomRoutine("r_00000001");
  assert.deepEqual(await saveRoutineWith(store, c.key, 0, c), { status: "saved", revision: 1 });
  assert.equal(store.rows.length, 3, "seeded A and B plus C");

  const updatedC = { ...c, title: "Workout C v2" };
  assert.deepEqual(await saveRoutineWith(store, c.key, 1, updatedC), { status: "saved", revision: 2 });
  // Lost-response retry with revision 1 and identical content -> saved at revision 2.
  assert.deepEqual(await saveRoutineWith(store, c.key, 1, updatedC), { status: "saved", revision: 2 });
  // Concurrent different content with revision 1 -> changed.
  assert.deepEqual(await saveRoutineWith(store, c.key, 1, { ...c, title: "Stale edit" }), { status: "changed" });

  // Deleting C then attempting update -> deleted.
  assert.deepEqual(await deleteRoutineWith(store, c.key, 2), { status: "deleted" });
  assert.deepEqual(await saveRoutineWith(store, c.key, 2, updatedC), { status: "deleted" });

  // Invalid routine rejected before touching store.
  assert.equal((await saveRoutineWith(store, "A", 1, { ...DEFAULT_ROUTINES.A, slots: [] })).status, "invalid");

  // Outage returns error.
  store.failNext = "update_error";
  assert.deepEqual(await saveRoutineWith(store, "A", 1, DEFAULT_ROUTINES.A), { status: "error" });
  store.failNext = "none";

  // 20-template cap enforced.
  for (let i = store.rows.length; i < MAX_ROUTINE_TEMPLATES; i++) {
    const key = `r_${String(i).padStart(8, "0")}`;
    assert.equal((await saveRoutineWith(store, key, 0, makeCustomRoutine(key, { position: i }))).status, "saved");
  }
  assert.equal(store.rows.length, MAX_ROUTINE_TEMPLATES);
  const overflow = await saveRoutineWith(store, "r_overflow", 0, makeCustomRoutine("r_overflow", { position: 25 }));
  assert.equal(overflow.status, "invalid");
});

test("#33: reorderRoutinesWith seeds unseeded defaults, bumps moved revisions, and flags concurrent changes", async () => {
  const store = new MemoryRoutineStore();
  // Swap A and B from 0 stored rows.
  assert.deepEqual(
    await reorderRoutinesWith(store, [
      { key: "B", revision: 0, position: 0 },
      { key: "A", revision: 0, position: 1 },
    ]),
    { status: "saved", revisions: { A: 1, B: 1 } },
  );
  assert.deepEqual(
    store.rows.map((r) => [r.routine_key, r.position, r.revision]),
    [["A", 1, 1], ["B", 0, 1]],
  );

  // Add C at position 2, then swap B (pos 0) and A (pos 1) -> C stays at rev 1!
  const c = makeCustomRoutine("r_c", { position: 2 });
  assert.deepEqual(await saveRoutineWith(store, c.key, 0, c), { status: "saved", revision: 1 });
  assert.deepEqual(
    await reorderRoutinesWith(store, [
      { key: "A", revision: 1, position: 0 },
      { key: "B", revision: 1, position: 1 },
      { key: "r_c", revision: 1, position: 2 },
    ]),
    { status: "saved", revisions: { A: 2, B: 2, r_c: 1 } },
  );

  // Stale revision rejected cleanly.
  assert.deepEqual(
    await reorderRoutinesWith(store, [
      { key: "B", revision: 1, position: 0 },
      { key: "A", revision: 2, position: 1 },
      { key: "r_c", revision: 1, position: 2 },
    ]),
    { status: "changed" },
  );
});

test("#33 R2-N3: restoreDefaultRoutinesWith recovers a lone invalid custom row and refuses valid/default/multi rows", async () => {
  const store = new MemoryRoutineStore();
  store.rows.push({
    routine_key: "r_broken11",
    title: "Broken",
    position: 0,
    in_rotation: true,
    slots: [{ bad: true }],
    revision: 3,
  });
  // Wrong revision -> changed.
  assert.deepEqual(await restoreDefaultRoutinesWith(store, "r_broken11", 2), { status: "changed" });
  // Default key rejected as invalid.
  assert.equal((await restoreDefaultRoutinesWith(store, "A", 1)).status, "invalid");
  // Exact key & revision -> restored (table empty, A & B defaults active again).
  assert.deepEqual(await restoreDefaultRoutinesWith(store, "r_broken11", 3), { status: "restored" });
  assert.equal(store.rows.length, 0);

  // Valid sole custom row cannot be wiped.
  store.rows.push({
    routine_key: "r_good1111",
    title: "Good",
    position: 0,
    in_rotation: true,
    slots: makeCustomRoutine("r_good1111").slots,
    revision: 1,
  });
  assert.deepEqual(await restoreDefaultRoutinesWith(store, "r_good1111", 1), { status: "changed" });
  assert.equal(store.rows.length, 1);
});

// ---------------------------------------------------------------------------
// loadRoutines: missing table, outage, and per-routine invalid isolation

test("#33 R1-1 & R2-N3: loadRoutines maps PGRST205/42P01 to unsupported, isolates invalid rows, and maps outages to error", async () => {
  assert.equal(isMissingRoutineTableError({ code: "PGRST205" }), true);
  assert.equal(isMissingRoutineTableError({ code: "42P01" }), true);
  assert.equal(isMissingRoutineTableError({ code: "57014" }), false);

  const fakeClient = (result: { data: unknown; error: { code?: string } | null }) =>
    ({
      schema() {
        return {
          from() {
            return {
              select() {
                const chain = {
                  order() {
                    return chain;
                  },
                  then(resolve: (value: unknown) => void) {
                    resolve(result);
                  },
                };
                return chain;
              },
            };
          },
        };
      },
    }) as unknown as SupabaseClient;

  // Missing table codes -> unsupported with defaults.
  for (const code of ["PGRST205", "42P01"]) {
    const res = await loadRoutines(fakeClient({ data: null, error: { code } }));
    assert.equal(res.status, "unsupported");
    assert.deepEqual(res.routines.map((r) => r.key), ["A", "B"]);
    assert.deepEqual(res.revisions, { A: 0, B: 0 });
  }

  // Outage -> error.
  const err = await loadRoutines(fakeClient({ data: null, error: { code: "08006" } }));
  assert.deepEqual(err, { status: "error" });
  assert.deepEqual(splitHomeRoutines(err), { status: "error" });
  assert.deepEqual(usableRoutines(err).map((r) => r.key), ["A", "B"]);
  assert.deepEqual(routinesForExport(err), { ok: false });

  // 0 rows -> defaults at revision 0.
  const empty = await loadRoutines(fakeClient({ data: [], error: null }));
  assert.equal(empty.status, "ok");
  assert.equal(empty.seeded, false);
  assert.deepEqual(
    empty.items.map((item) => [item.status, item.status === "ok" ? item.routine.key : item.key, item.revision]),
    [["ok", "A", 0], ["ok", "B", 0]],
  );

  // One invalid row + one valid row: valid stays ok, invalid is isolated!
  const mixed = await loadRoutines(
    fakeClient({
      data: [
        {
          routine_key: "A",
          title: "Workout A",
          position: 0,
          in_rotation: true,
          slots: DEFAULT_ROUTINES.A.slots,
          revision: 2,
        },
        {
          routine_key: "B",
          title: "Broken B",
          position: 1,
          in_rotation: true,
          slots: [{ slot: "1", kind: "main", exercise_ids: ["chest_dip_unconfirmed"], sets: 3, target: null, rest_sec: 90 }],
          revision: 4,
        },
        {
          routine_key: "r_bad",
          title: "Broken C",
          position: 2,
          in_rotation: true,
          slots: [{ bad: true }],
          revision: 1,
        },
      ],
      error: null,
    }),
  );
  assert.equal(mixed.status, "ok");
  assert.deepEqual(
    mixed.items.map((item) => item.status),
    ["ok", "invalid", "invalid"],
  );
  // Home sees valid A + invalid B & Broken C.
  const home = splitHomeRoutines(mixed);
  assert.equal(home.status, "ok");
  assert.deepEqual(home.routines.map((r) => r.key), ["A"]);
  assert.deepEqual(home.invalid, [{ key: "B", title: "Broken B" }, { key: "r_bad", title: "Broken C" }]);
  // Best-effort consumers keep valid A, fall back to built-in default for invalid B, and skip invalid custom r_bad.
  assert.deepEqual(usableRoutines(mixed).map((r) => r.key), ["A", "B"]);
  // Export fails closed when any stored row is invalid.
  assert.deepEqual(routinesForExport(mixed), { ok: false });

  // Direct row parser check preserves inRotation on invalid rows (S2a-R1-2).
  const parsedBad = parseStoredRoutineRow({
    routine_key: "A",
    title: "A",
    position: 2,
    in_rotation: false,
    slots: [],
    revision: 0,
  });
  assert.equal(parsedBad.status, "invalid");
  assert.equal(parsedBad.position, 2);
  assert.equal(parsedBad.inRotation, false);
});

test("#33 S2a-R1-3: restoreDefaultRoutineWith restores deleted A or B under original key without weakening stale save", async () => {
  const store = new MemoryRoutineStore();
  // Unseeded 0-row table: A and B are already active defaults -> changed.
  assert.deepEqual(await restoreDefaultRoutineWith(store, "A"), { status: "changed" });
  // Non-default keys are rejected.
  assert.equal((await restoreDefaultRoutineWith(store, "r_custom1")).status, "invalid");

  // Delete A from unseeded table -> seeds only B at pos 1.
  assert.deepEqual(await deleteRoutineWith(store, "A", 0), { status: "deleted" });
  // Stale save of A at rev 0 still answers deleted!
  assert.deepEqual(await saveRoutineWith(store, "A", 0, DEFAULT_ROUTINES.A), { status: "deleted" });

  // Add Workout C at position 2.
  const c = makeCustomRoutine("r_custom1", { title: "Workout C", position: 2 });
  assert.deepEqual(await saveRoutineWith(store, c.key, 0, c), { status: "saved", revision: 1 });

  // Explicit restore brings back A under key 'A' at end of order (position 3, in_rotation true), leaving B and C intact.
  assert.deepEqual(await restoreDefaultRoutineWith(store, "A"), { status: "saved", revision: 1 });
  const restoredA = store.rows.find((row) => row.routine_key === "A");
  assert.ok(restoredA);
  assert.equal(restoredA.title, "Workout A");
  assert.equal(restoredA.position, 3);
  assert.equal(restoredA.in_rotation, true);
  assert.equal(restoredA.revision, 1);
  assert.ok(store.rows.some((row) => row.routine_key === "B") && store.rows.some((row) => row.routine_key === "r_custom1"));

  // Restoring A again while already present returns changed.
  assert.deepEqual(await restoreDefaultRoutineWith(store, "A"), { status: "changed" });

  // Concurrent duplicate restore matching the same default content returns saved.
  store.rows = store.rows.filter((row) => row.routine_key !== "B");
  const racingStore: RoutineStore = {
    list: () => store.list(),
    update: (...args) => store.update(...args),
    updatePosition: (...args) => store.updatePosition(...args),
    remove: (...args) => store.remove(...args),
    async insertMany(rows) {
      await store.insertMany(rows);
      return "duplicate";
    },
  };
  assert.deepEqual(await restoreDefaultRoutineWith(racingStore, "B"), { status: "saved", revision: 1 });

  // Enforces the 20-template cap.
  store.rows = [];
  for (let i = 0; i < MAX_ROUTINE_TEMPLATES; i++) {
    const key = `r_${String(i).padStart(8, "0")}`;
    store.rows.push({
      routine_key: key,
      title: `R ${i}`,
      position: i,
      in_rotation: true,
      slots: DEFAULT_ROUTINES.A.slots,
      revision: 1,
    });
  }
  assert.equal((await restoreDefaultRoutineWith(store, "A")).status, "invalid");
});

test("#33 N1: removing a variant recomputes phone rest from template baseRestSec", () => {
  const dipSlot = DEFAULT_ROUTINES.B.slots[1]; // chest_dip_machine / chest_dip_bw, 150 s
  // Removing BW variant leaves single chest_dip_machine -> shows phone rest 180 s with no differing notes.
  const singleMachine = editorSlotRest(
    { ...dipSlot, exercise_ids: ["chest_dip_machine"], choice: undefined },
    { chest_dip_machine: 180 },
  );
  assert.deepEqual(singleMachine, {
    restSec: 180,
    hasDifferingPhoneRests: false,
    phoneNotes: [],
  });
  // Removing machine variant leaves single chest_dip_bw (no phone rest) -> stays at template 150 s.
  const singleBw = editorSlotRest(
    { ...dipSlot, exercise_ids: ["chest_dip_bw"], choice: undefined },
    { chest_dip_machine: 180 },
  );
  assert.deepEqual(singleBw, {
    restSec: 150,
    hasDifferingPhoneRests: false,
    phoneNotes: [],
  });
});

// ---------------------------------------------------------------------------
// Template custom exercise merge & draft template_revision resilience

test("#33 N1 & R2-N4: templateCustomExercises merges with finished customs without splitting metrics", () => {
  const finished = [
    workout("2026-03-01T17:00:00Z", [{ ...lift(hipThrust.id, sets(60, 10)), label: "Hip Thrust (logged)" }], "custom"),
  ];
  const routine = makeCustomRoutine("r_c", {
    slots: [
      {
        slot: "slot-1",
        kind: "main",
        exercise_ids: [hipThrust.id],
        custom_exercises: { [hipThrust.id]: hipThrust },
        sets: 3,
        target: null,
        rest_sec: 90,
      },
      {
        slot: "slot-2",
        kind: "finisher",
        exercise_ids: [sidePlank.id],
        custom_exercises: { [sidePlank.id]: sidePlank },
        sets: 1,
        target: { min: 20, max: 30, unit: "seconds" },
        rest_sec: 60,
      },
    ],
  });

  const fromTemplate = templateCustomExercises([routine]);
  assert.deepEqual(fromTemplate.map((e) => e.id), [hipThrust.id, sidePlank.id]);

  // Finished workout's label takes precedence; template-only sidePlank is included too.
  const merged = mergeCustomExercises(customExercises(finished), fromTemplate);
  assert.deepEqual(merged.map((e) => [e.id, e.label]), [
    [hipThrust.id, "Hip Thrust (logged)"],
    [sidePlank.id, "Side plank"],
  ]);

  const data = loggerData(finished, [routine]);
  assert.ok(data.customs.some((e) => e.id === sidePlank.id));
  assert.ok(sidePlank.id in data.summaries);

  // presetPlan & templateFromPlan resolve custom exercises in template slots and attach template_revision.
  const plan = presetPlan(routine, finished);
  const template = templateFromPlan(routine, plan, {}, 3);
  assert.ok(template);
  assert.equal(template.template_revision, 3);
  assert.deepEqual(template.exercises.map((e) => [e.exercise_id, e.label, e.target]), [
    [hipThrust.id, "Hip thrust", null],
    [sidePlank.id, "Side plank", { min: 20, max: 30, unit: "seconds" }],
  ]);
});

test("#33 R1-3 & R2-N5: parseStoredDraft keeps valid template_revision and drops invalid values without rejecting the draft", () => {
  const template = templateFromPlan(DEFAULT_ROUTINES.A, presetPlan(DEFAULT_ROUTINES.A, []), {}, 4)!;
  const draft = createDraft(template, "11111111-1111-4111-8111-111111111111", "2026-03-02T17:00:00.000Z");

  // Valid revisions (0, 4) survive round-trip.
  assert.equal(parseStoredDraft(JSON.stringify(draft))?.template_revision, 4);
  assert.equal(parseStoredDraft(JSON.stringify({ ...draft, template_revision: 0 }))?.template_revision, 0);

  // Malformed template_revision values are dropped silently without returning null.
  for (const bad of [-1, 1.5, "4", null, {}, true]) {
    const parsed = parseStoredDraft(JSON.stringify({ ...draft, template_revision: bad }));
    assert.ok(parsed, `draft should still parse for template_revision=${JSON.stringify(bad)}`);
    assert.equal("template_revision" in parsed, false);
  }

  // Custom drafts drop template_revision if present.
  const customDraft: LocalDraft = {
    ...draft,
    source: "custom",
    routine_key: null,
    import_key: null,
    template_revision: 2,
  };
  const parsedCustom = parseStoredDraft(JSON.stringify(customDraft));
  assert.ok(parsedCustom);
  assert.equal("template_revision" in parsedCustom, false);
});

// ---------------------------------------------------------------------------
// Phone rest clear rule (R1-5, R2-N6)

class FakeStorage {
  items = new Map<string, string>();
  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.items.set(key, value);
  }
  removeItem(key: string): void {
    this.items.delete(key);
  }
}

let storage: FakeStorage;
beforeEach(() => {
  storage = new FakeStorage();
  Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true });
});

test("#33 R1-5 & R2-N6: editorSlotRest, restIdsToClearOnSave, restIdsToClearOnReset, and clearRestDefaults", () => {
  const singleSlot = DEFAULT_ROUTINES.A.slots[0]; // incline_db_press, 150 s
  const sharedCalfSlot = DEFAULT_ROUTINES.A.slots[5]; // leg_press_calf_raise, 90 s
  const dipSlot = DEFAULT_ROUTINES.B.slots[1]; // chest_dip_machine / chest_dip_bw, 150 s

  // Single-exercise slot shows phone override when present.
  assert.deepEqual(editorSlotRest(singleSlot, { incline_db_press: 120 }), {
    restSec: 120,
    hasDifferingPhoneRests: false,
    phoneNotes: [],
  });

  // Multi-variant slot where all variants share one identical phone rest shows that rest uniformly.
  assert.deepEqual(editorSlotRest(dipSlot, { chest_dip_machine: 120, chest_dip_bw: 120 }), {
    restSec: 120,
    hasDifferingPhoneRests: false,
    phoneNotes: [],
  });

  // Multi-variant slot where only ONE variant has a phone override (120 vs template 150) is differing!
  const partialDiff = editorSlotRest(dipSlot, { chest_dip_machine: 120 });
  assert.equal(partialDiff.restSec, 150);
  assert.equal(partialDiff.hasDifferingPhoneRests, true);
  assert.deepEqual(partialDiff.phoneNotes, [
    { id: "chest_dip_machine", label: "Chest dip (machine)", restSec: 120 },
  ]);

  // Multi-variant slot with two differing overrides displays template rest and lists both notes.
  const twoDiff = editorSlotRest(dipSlot, { chest_dip_machine: 120, chest_dip_bw: 180 });
  assert.equal(twoDiff.restSec, 150);
  assert.equal(twoDiff.hasDifferingPhoneRests, true);
  assert.deepEqual(twoDiff.phoneNotes.map((n) => [n.id, n.restSec]), [
    ["chest_dip_machine", 120],
    ["chest_dip_bw", 180],
  ]);

  // Title-only save preserves differing multi-variant phone rests while clearing single-exercise slots.
  const titleOnlyClear = restIdsToClearOnSave([
    { exercise_ids: singleSlot.exercise_ids, hasDifferingPhoneRests: false, restEdited: false },
    { exercise_ids: dipSlot.exercise_ids, hasDifferingPhoneRests: true, restEdited: false },
  ]);
  assert.deepEqual(titleOnlyClear, ["incline_db_press"]);

  // Editing rest on the differing multi-variant slot clears all its variants.
  const restEditedClear = restIdsToClearOnSave([
    { exercise_ids: dipSlot.exercise_ids, hasDifferingPhoneRests: true, restEdited: true },
  ]);
  assert.deepEqual(restEditedClear, ["chest_dip_machine", "chest_dip_bw"]);

  // Reset to default clears every exercise ID in the routine.
  const resetIds = restIdsToClearOnReset(DEFAULT_ROUTINES.B);
  assert.ok(resetIds.includes("chest_dip_machine") && resetIds.includes("chest_dip_bw") && resetIds.includes("leg_press_calf_raise"));

  // clearRestDefaults clears only targeted IDs and removes storage key when empty.
  const user = "rest-user-1";
  writeRestDefault(user, "leg_press_calf_raise", 120);
  writeRestDefault(user, "chest_dip_machine", 180);
  clearRestDefaults(user, restIdsToClearOnSave([
    { exercise_ids: sharedCalfSlot.exercise_ids, hasDifferingPhoneRests: false, restEdited: false },
  ]));
  assert.deepEqual(readRestDefaults(user), { chest_dip_machine: 180 }, "shared calf raise cleared, untouched dip kept");

  clearRestDefaults(user, ["chest_dip_machine"]);
  assert.deepEqual(readRestDefaults(user), {});
  assert.equal(storage.getItem(`lift-tracker:rest:v1:${user}`), null);
});

test("#33: normalizeRoutine trims strings and omits empty custom_exercises", () => {
  const clean = normalizeRoutine(makeCustomRoutine("r_clean", { title: "  Clean  " }));
  assert.equal(clean.title, "Clean");
  assert.equal("custom_exercises" in clean.slots[0], false);
  assert.ok(clean.slots[1].custom_exercises?.[hipThrust.id]);
});
