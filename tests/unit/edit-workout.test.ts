// Editing a finished workout (#34): the rows of the edit screen, and every
// outcome of the server half against an in-memory store.

import assert from "node:assert/strict";
import { test } from "node:test";
import { applyEditAction, buildEdit, editDraft, type DraftAction, type LocalDraft, type WorkoutEdit } from "../../src/domain/draft.ts";
import type { ExerciseEntry, Workout } from "../../src/domain/types.ts";
import { editWith, type EditableRead, type EditStore } from "../../src/lib/edit.ts";
import { editHref } from "../../src/lib/history-navigation.ts";
import { hold, lift, sets, warmup, workout } from "./helpers.ts";

const ID = "33333333-3333-4333-8333-333333333333";
const PRESS = { id: "incline_db_press", label: "Incline DB press", unit_label: "kg", metric_type: "weight_reps" } as const;

let keys = 0;
const ctx = { now: 0, newKey: () => `k${keys++}` };
const run = (draft: LocalDraft, ...actions: DraftAction[]) =>
  actions.reduce((current, action) => applyEditAction(current, action, ctx), draft);

function built(draft: LocalDraft): WorkoutEdit {
  const result = buildEdit(draft);
  assert.ok(result.ok, JSON.stringify(result));
  return result.edit;
}

/** One exercise of every kind, with a warm-up, decimals, BW, added load and assistance. */
function finished(): Workout {
  const exercises: ExerciseEntry[] = [
    lift("incline_db_press", [warmup(10, 12), ...sets(22.5, 10, 9), ...sets(20.25, 8)]),
    lift("custom:bw:madeupdip", [...sets(0, 8), ...sets(2.5, 6), ...sets(-10, 5)], "bw_plus"),
    { exercise_id: "custom:hold:madeuphold", label: "Made-up hold", metric_type: "duration", timing: "single", sets: [hold(30)] },
    { exercise_id: "custom:hold_side:madeupside", label: "Made-up side", metric_type: "duration", timing: "per_side", sets: [hold(20), hold(15)] },
  ];
  return { ...workout("2026-03-02T17:00:00Z", exercises, "A"), id: ID, note: "Line one\nline two" };
}

test("#34: an untouched workout of every metric goes out as it came in", () => {
  const w = finished();
  assert.deepEqual(built(editDraft(w)), { title: w.title, note: w.note, exercises: w.exercises });
  assert.deepEqual(built(editDraft({ ...w, note: null })).note, null);
});

test("#34: changing one load leaves its neighbours alone, checked and without a cascade", () => {
  const w = { ...finished(), exercises: [lift("incline_db_press", sets(20, 10, 9, 8))] };
  const next = run(editDraft(w), { type: "set_value", exercise: "e0", set: "e0s0", field: "weight", text: "22,5" });
  assert.deepEqual(built(next).exercises[0].sets.map((set) => set.weight_kg), [22.5, 20, 20]);
  assert.ok(next.exercises.every((entry) => entry.sets.every((set) => set.done)));
  assert.equal(next.timer, null);
});

test("#34: an added set copies the last one and is saved without being checked", () => {
  const next = run(editDraft(finished()), { type: "add_set", exercise: "e0" });
  const [press] = built(next).exercises;
  assert.deepEqual(press.sets.at(-1), { weight_kg: 20.25, reps: 8, duration_sec: null, is_warmup: false });
  assert.equal(press.sets.length, 5);
});

test("#34: an added set doesn't follow a later change of set 1", () => {
  const w = { ...finished(), exercises: [lift("incline_db_press", sets(20, 10))] };
  const next = run(
    editDraft(w),
    { type: "add_set", exercise: "e0" },
    { type: "set_value", exercise: "e0", set: "e0s0", field: "weight", text: "25" },
  );
  assert.deepEqual(built(next).exercises[0].sets.map((set) => set.weight_kg), [25, 20]);
});

test("#34: a new exercise starts blank, blocks the save at its row, and is kept once filled in", () => {
  const previous = { workout_id: ID, started_at: "2026-03-01T17:00:00Z", sets: sets(30, 10) };
  const added = run(editDraft(finished()), { type: "add_exercise", exercise: PRESS, previous: previous as never });
  const entry = added.exercises.at(-1)!;
  assert.deepEqual([entry.sets[0].weight, entry.sets[0].reps], ["", ""]);
  const blank = buildEdit(added);
  assert.ok(!blank.ok);
  assert.deepEqual(blank.problems, [{ exercise_key: entry.key, set_key: entry.sets[0].key, message: "Enter the load" }]);
  const filled = run(
    added,
    { type: "set_value", exercise: entry.key, set: entry.sets[0].key, field: "weight", text: "18" },
    { type: "set_value", exercise: entry.key, set: entry.sets[0].key, field: "reps", text: "12" },
  );
  assert.deepEqual(built(filled).exercises.at(-1), {
    exercise_id: PRESS.id, label: PRESS.label, metric_type: "weight_reps", sets: sets(18, 12),
  });
});

test("#34: the warm-up mark stays, and can be set and taken off", () => {
  const draft = editDraft(finished());
  assert.deepEqual(built(draft).exercises[0].sets.map((set) => set.is_warmup), [true, false, false, false]);
  const next = run(
    draft,
    { type: "toggle_warmup", exercise: "e0", set: "e0s0" },
    { type: "toggle_warmup", exercise: "e0", set: "e0s1" },
  );
  assert.deepEqual(built(next).exercises[0].sets.map((set) => set.is_warmup), [false, true, false, false]);
});

test("#34: removing sets and exercises, and Undo", () => {
  const draft = editDraft(finished());
  const fewer = run(draft, { type: "remove_set", exercise: "e0", set: "e0s1" }, { type: "remove_exercise", exercise: "e1" });
  assert.deepEqual(built(fewer).exercises.map((entry) => entry.sets.length), [3, 1, 2]);
  assert.deepEqual(built(run(fewer, { type: "undo" })).exercises.map((entry) => entry.sets.length), [3, 3, 1, 2]);
  // An exercise can't be left without a row, which the save would drop unseen.
  assert.equal(run(draft, { type: "remove_set", exercise: "e2", set: "e2s0" }), draft);
});

test("#34: a blank title or no exercises blocks the save; an emptied note is no note", () => {
  const draft = editDraft(finished());
  const message = (d: LocalDraft) => {
    const result = buildEdit(d);
    return result.ok ? null : result.problems.map((problem) => problem.message);
  };
  assert.deepEqual(message({ ...draft, title: "  " }), ["Enter a title."]);
  assert.deepEqual(message({ ...draft, exercises: [] }), ["Add an exercise."]);
  const edit = built(run({ ...draft, title: " Leg day " }, { type: "set_note", text: " \n" }));
  assert.deepEqual([edit.title, edit.note], ["Leg day", null]);
});

class MemoryStore implements EditStore {
  rows = new Map<string, { workout: Workout; revision: number }>();
  writes = 0;
  /** What the next update answers instead of the truth; `lost` writes first. */
  next: "refused" | "error" | "lost" | null = null;
  readError = false;
  constructor(row: Workout) {
    this.rows.set(row.id, { workout: structuredClone(row), revision: 1 });
  }
  async read(id: string): Promise<EditableRead> {
    if (this.readError) return { status: "error" };
    const row = this.rows.get(id);
    if (!row) return { status: "missing" };
    const pg = (iso: string) => iso.replace(/\.000Z$/, "+00:00");
    const { workout: w, revision } = structuredClone(row);
    return { status: "found", workout: { ...w, started_at: pg(w.started_at), ended_at: pg(w.ended_at) }, revision };
  }
  async update(id: string, revision: number, edit: WorkoutEdit) {
    const answer = this.next;
    this.next = null;
    if (answer === "refused" || answer === "error") return answer;
    const row = this.rows.get(id);
    if (!row || row.revision !== revision) return "none" as const;
    this.writes++;
    Object.assign(row.workout, structuredClone(edit));
    row.revision++;
    return answer === "lost" ? ("error" as const) : ("updated" as const);
  }
}

function edit(title = "Edited"): WorkoutEdit {
  const { note, exercises } = finished();
  return { title, note, exercises };
}

test("#34: a save writes three fields, raises the revision and keeps the rest", async () => {
  const store = new MemoryStore(finished());
  assert.deepEqual(await editWith(store, ID, 1, { ...edit(), started_at: "2020-01-01T00:00:00Z", source: "custom", id: "x" }), { status: "saved" });
  assert.deepEqual(store.rows.get(ID), { workout: { ...finished(), title: "Edited" }, revision: 2 });
});

test("#34: a lost answer, then Save again, is saved once", async () => {
  const store = new MemoryStore(finished());
  store.next = "lost";
  assert.deepEqual(await editWith(store, ID, 1, edit()), { status: "error" });
  assert.deepEqual(await editWith(store, ID, 1, edit()), { status: "saved" });
  assert.deepEqual([store.writes, store.rows.get(ID)?.revision], [1, 2]);
});

test("#34: the second of two different saves from one revision changes nothing", async () => {
  const store = new MemoryStore(finished());
  assert.deepEqual(await editWith(store, ID, 1, edit("First")), { status: "saved" });
  assert.deepEqual(await editWith(store, ID, 1, edit("Second")), { status: "changed" });
  assert.equal(store.rows.get(ID)?.workout.title, "First");
  assert.deepEqual(await editWith(store, ID, 2, edit("Second")), { status: "saved" });
});

test("#34: a workout deleted before or during the save", async () => {
  const store = new MemoryStore(finished());
  const update = store.update.bind(store);
  store.update = async (...args) => {
    store.rows.clear();
    return update(...args);
  };
  assert.deepEqual(await editWith(store, ID, 1, edit()), { status: "deleted" });
  assert.deepEqual(await editWith(store, ID, 1, edit()), { status: "deleted" });
});

test("#34: refusals write nothing", async () => {
  const store = new MemoryStore(finished());
  const status = async (...args: [unknown, unknown, unknown]) => (await editWith(store, ...args)).status;
  assert.equal(await status(ID, 1, { ...edit(), title: " " }), "invalid");
  assert.equal(await status(ID, 1, { ...edit(), exercises: [] }), "invalid");
  assert.equal(await status(ID, 1, { ...edit(), exercises: [{ ...lift("x", sets(20, 8)), extra: 1 }] }), "invalid");
  // `bw_plus` without a load is for imports only.
  assert.equal(await status(ID, 1, { ...edit(), exercises: [lift("x", sets(null, 8), "bw_plus")] }), "invalid");
  for (const input of [null, undefined, "x", {}]) assert.equal(await status(ID, 1, input), "invalid");
  for (const revision of [0, 1.5, "1", null]) assert.equal(await status(ID, revision, edit()), "invalid");
  store.next = "refused";
  assert.equal(await status(ID, 1, edit()), "invalid");
  assert.equal(store.writes, 0);

  const imported = new MemoryStore({ ...workout("2026-03-02T17:00:00Z", finished().exercises, "import"), id: ID });
  assert.equal((await editWith(imported, ID, 1, edit())).status, "invalid");
  assert.equal(imported.writes, 0);
});

test("#34: no clear answer is an error, never saved, changed or deleted", async () => {
  const store = new MemoryStore(finished());
  store.next = "error";
  assert.deepEqual(await editWith(store, ID, 1, edit()), { status: "error" });
  store.readError = true;
  assert.deepEqual(await editWith(store, ID, 1, edit()), { status: "error" });
  store.readError = false;
  await editWith(store, ID, 1, edit("First"));
  const update = store.update.bind(store);
  store.update = async (...args) => {
    store.readError = true;
    return update(...args);
  };
  assert.deepEqual(await editWith(store, ID, 1, edit("Second")), { status: "error" });
});

test("#34: the edit link", () => {
  assert.equal(editHref(ID), `/history/edit?workout=${ID}`);
});
