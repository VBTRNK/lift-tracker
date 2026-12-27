// S5b (#85, Proposal E2 & E3) unit tests: buildRoutineFromEditor per-slot
// problem reporting, collapsed row summaries, and rotation-neighbour swaps
// stepping past routines outside the rotation. Invented data only.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildRoutineFromEditor,
  editorSlotSummary,
  openEditorFor,
  rotationNumbers,
  rotationPosition,
  routineErrorSummary,
  swapRotationNeighbor,
  type EditorState,
  type RoutineListItem,
} from "../../src/domain/routine-editor.ts";
import { DEFAULT_ROUTINES, type Routine } from "../../src/domain/routines.ts";

function okItem(routine: Routine, revision = 1): Extract<RoutineListItem, { status: "ok" }> {
  return { status: "ok", routine, revision };
}

function makeEditor(overrides: Partial<EditorState> = {}): EditorState {
  const base = openEditorFor(okItem(DEFAULT_ROUTINES.A, 1), {});
  return { ...base, ...overrides };
}

test("E2: buildRoutineFromEditor reports Enter a title. and Add an exercise.", () => {
  const emptyTitle = buildRoutineFromEditor(makeEditor({ title: "   " }));
  assert.equal(emptyTitle.ok, false);
  assert.deepEqual(emptyTitle.problems, [{ slotKey: null, field: "title", message: "Enter a title." }]);
  assert.equal(routineErrorSummary(emptyTitle.problems), "Enter a title.");

  const noSlots = buildRoutineFromEditor(makeEditor({ slots: [] }));
  assert.equal(noSlots.ok, false);
  assert.deepEqual(noSlots.problems, [{ slotKey: null, field: "slots", message: "Add an exercise." }]);
  assert.equal(routineErrorSummary(noSlots.problems), "Add an exercise.");

  const both = buildRoutineFromEditor(makeEditor({ title: "", slots: [] }));
  assert.equal(both.ok, false);
  assert.deepEqual(
    both.problems.map((p) => p.field),
    ["title", "slots"],
  );
  assert.equal(routineErrorSummary(both.problems), "Enter a title.");
});

test("E2: buildRoutineFromEditor collects every offending slot with its uiKey and field", () => {
  const editor = makeEditor();
  // Break slot 0 (missing target max), slot 2 (max < min), and slot 6 (missing choice label on multi-variant finisher).
  const slots = editor.slots.map((slot, i) => {
    if (i === 0) return { ...slot, targetMin: "8", targetMax: "" };
    if (i === 2) return { ...slot, targetMin: "15", targetMax: "10" };
    if (i === 6) return { ...slot, choiceLabel: "  ", targetMin: "", targetMax: "20" };
    return slot;
  });
  const result = buildRoutineFromEditor({ ...editor, slots });
  assert.equal(result.ok, false);
  assert.deepEqual(
    result.problems.map((p) => [p.slotKey, p.field]),
    [
      [slots[0].uiKey, "targetMax"],
      [slots[2].uiKey, "targetMax"],
      [slots[6].uiKey, "choice"],
      [slots[6].uiKey, "targetMin"],
    ],
  );
  assert.equal(routineErrorSummary(result.problems), "Fix the marked exercises.");
});

test("E2: buildRoutineFromEditor validates target bounds and returns clean Routine on valid input", () => {
  const editor = makeEditor();
  const badMin = buildRoutineFromEditor({
    ...editor,
    slots: editor.slots.map((slot, i) => (i === 0 ? { ...slot, targetMin: "0", targetMax: "10" } : slot)),
  });
  assert.equal(badMin.ok, false);
  assert.equal(badMin.problems[0].slotKey, editor.slots[0].uiKey);
  assert.equal(badMin.problems[0].field, "targetMin");

  const valid = buildRoutineFromEditor(editor);
  assert.equal(valid.ok, true);
  assert.equal(valid.routine.title, "Workout A");
  assert.equal(valid.routine.slots.length, DEFAULT_ROUTINES.A.slots.length);
});

test("editorSlotSummary formats rep ranges, hold ranges, equal min/max, and blank targets", () => {
  const editor = makeEditor();
  assert.equal(editorSlotSummary(editor.slots[0]), "3×8–10");
  assert.equal(editorSlotSummary(editor.slots[6]), "1×15–20s");
  assert.equal(editorSlotSummary({ ...editor.slots[0], targetMin: "10", targetMax: "10" }), "3×10");
  assert.equal(editorSlotSummary({ ...editor.slots[0], targetMin: "", targetMax: "" }), "3 sets");
  assert.equal(editorSlotSummary({ ...editor.slots[0], sets: 1, targetMin: "", targetMax: "" }), "1 set");
  // Incomplete target falls back cleanly to set count until fixed.
  assert.equal(editorSlotSummary({ ...editor.slots[0], targetMin: "8", targetMax: "" }), "3 sets");
});

test("E3: rotationPosition, rotationNumbers, and swapRotationNeighbor step past non-rotating and invalid routines", () => {
  const routineA: Routine = { ...DEFAULT_ROUTINES.A, position: 0, in_rotation: true };
  const routineC: Routine = { ...DEFAULT_ROUTINES.A, key: "r_cccccccc", title: "Mobility", position: 1, in_rotation: false };
  const invalidRow: RoutineListItem = {
    status: "invalid",
    key: "r_bad00001",
    title: "Broken",
    position: 2,
    inRotation: true,
    revision: 1,
  };
  const routineB: Routine = { ...DEFAULT_ROUTINES.B, position: 3, in_rotation: true };
  const routineD: Routine = { ...DEFAULT_ROUTINES.B, key: "r_dddddddd", title: "Arms", position: 4, in_rotation: true };

  const items: RoutineListItem[] = [
    okItem(routineA, 1),
    okItem(routineC, 2),
    invalidRow,
    okItem(routineB, 3),
    okItem(routineD, 4),
  ];

  // Settings numbers: only readable rotating routines get 1, 2, 3.
  const nums = rotationNumbers(items);
  assert.equal(nums.get("A"), 1);
  assert.equal(nums.has("r_cccccccc"), false);
  assert.equal(nums.has("r_bad00001"), false);
  assert.equal(nums.get("B"), 2);
  assert.equal(nums.get("r_dddddddd"), 3);

  // Position of A: 1 of 3, next neighbour is B at index 3 (skipping C and invalidRow).
  assert.deepEqual(rotationPosition(items, "A"), {
    index: 0,
    total: 3,
    prevItemIndex: null,
    nextItemIndex: 3,
  });
  assert.equal(rotationPosition(items, "r_cccccccc"), null);
  assert.equal(rotationPosition(items, "r_bad00001"), null);

  // Moving A down swaps index 0 (A) with index 3 (B), keeping C at 1, invalidRow at 2, D at 4.
  const afterDown = swapRotationNeighbor(items, "A", 1);
  assert.ok(afterDown);
  assert.deepEqual(
    afterDown.map((item) => (item.status === "ok" ? item.routine.key : item.key)),
    ["B", "r_cccccccc", "r_bad00001", "A", "r_dddddddd"],
  );

  // Moving A up from index 3 steps back past invalidRow and C to swap with B at index 0.
  const afterUp = swapRotationNeighbor(afterDown, "A", -1);
  assert.ok(afterUp);
  assert.deepEqual(
    afterUp.map((item) => (item.status === "ok" ? item.routine.key : item.key)),
    ["A", "r_cccccccc", "r_bad00001", "B", "r_dddddddd"],
  );

  // Out-of-bounds moves and non-rotating moves return null.
  assert.equal(swapRotationNeighbor(items, "A", -1), null);
  assert.equal(swapRotationNeighbor(items, "r_dddddddd", 1), null);
  assert.equal(swapRotationNeighbor(items, "r_cccccccc", 1), null);
});
