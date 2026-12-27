// The set the logger marks as next (ADR-016), on a fresh Workout A changed
// with the app's own actions. "2.1" is the first set of the second exercise.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyDraftAction,
  checkedRowProblems,
  createDraft,
  nextSet,
  presetTemplate,
  type DraftAction,
  type LocalDraft,
} from "../../src/domain/draft.ts";
import { ROUTINES } from "../../src/domain/routines.ts";

const T0 = Date.UTC(2026, 9, 5, 17, 0);
const fresh = createDraft(presetTemplate(ROUTINES.A, []), "11111111-1111-4111-8111-111111111111", new Date(T0).toISOString());

let keys = 0;
const act = (draft: LocalDraft, action: DraftAction) =>
  applyDraftAction(draft, action, { now: T0, newKey: () => `new-${++keys}` });
function at(draft: LocalDraft, where: string) {
  const [e, s] = where.split(".").map(Number);
  const entry = draft.exercises[e - 1];
  return { exercise: entry.key, set: entry.sets[s - 1].key };
}
/** Ticks each set in turn; a second tick takes the first one back. */
const tick = (draft: LocalDraft, ...sets: string[]) =>
  sets.reduce((now, where) => act(now, { type: "toggle_done", ...at(now, where) }), draft);
const tickAll = (draft: LocalDraft, e: number) =>
  tick(draft, ...draft.exercises[e - 1].sets.map((_, s) => `${e}.${s + 1}`));
function next(draft: LocalDraft): string | null {
  const key = nextSet(draft.exercises);
  for (const [e, entry] of draft.exercises.entries()) {
    const s = entry.sets.findIndex((set) => set.key === key);
    if (s >= 0) return `${e + 1}.${s + 1}`;
  }
  return key;
}

test("the fixture has the shape the cases need", () => {
  assert.ok(fresh.exercises.length > 4);
  assert.equal(fresh.exercises[0].sets.length, 3);
  assert.ok(fresh.exercises[1].sets.length > 1);
});

const withoutReps = tick(fresh, "1.1", "1.2", "1.3");
const cases: [name: string, draft: LocalDraft, want: string | null][] = [
  ["nothing done yet", fresh, "1.1"],
  ["after the first set", tick(fresh, "1.1"), "1.2"],
  ["the first exercise finished", tickAll(fresh, 1), "2.1"],
  ["begun with the third exercise", tick(fresh, "3.1"), "3.2"],
  ["the third finished first", tickAll(fresh, 3), "1.1"],
  ["a last set left open, the next exercise not begun", tick(fresh, "1.1", "1.2"), "1.3"],
  ["then the next exercise begun", tick(fresh, "1.1", "1.2", "2.1"), "2.2"],
  ["and finished: the one left open comes back", tickAll(tick(fresh, "1.1", "1.2"), 2), "1.3"],
  ["the first set forgotten, the second ticked", tick(fresh, "1.2"), "1.1"],
  ["a tick taken back", tick(fresh, "1.1", "1.2", "1.1"), "1.1"],
  ["a warm-up counts like any set", act(fresh, { type: "toggle_warmup", ...at(fresh, "1.1") }), "1.1"],
  ["a ticked set without reps isn't open", withoutReps, "2.1"],
  ["everything ticked", fresh.exercises.reduce((draft, _, e) => tickAll(draft, e + 1), fresh), null],
];
for (const [name, draft, want] of cases) {
  test(`next set: ${name}`, () => assert.equal(next(draft), want));
}

test("a ticked set without reps has its own warning", () => {
  assert.equal(checkedRowProblems(tick(fresh, "1.1")).length, 1);
});
