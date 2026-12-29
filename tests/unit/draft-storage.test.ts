// The draft on the device with two tabs (ADR-013): a write lands only over
// the revision the tab last stored, so an old tab never replaces a newer
// draft, a frozen finish or a cleared one. Invented data only.

import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { applyDraftAction, buildSubmission, createDraft, presetTemplate, repeatTemplate, type LocalDraft } from "../../src/domain/draft.ts";
import { ROUTINES } from "../../src/domain/routines.ts";
import { lift, sets, workout } from "./helpers.ts";
import {
  clearDraft,
  clearUnreadable,
  draftKey,
  dropUnstoredDraft,
  hasUnstoredDraft,
  readDraft,
  readRestDefaults,
  storeUnstoredDraft,
  subscribeDraft,
  writeDraft,
  writeRestDefault,
} from "../../src/lib/draft-storage.ts";

class FakeStorage {
  items = new Map<string, string>();
  refuse = false;
  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    if (this.refuse) throw new Error("QuotaExceededError");
    this.items.set(key, value);
  }
  removeItem(key: string): void {
    this.items.delete(key);
  }
}

let store: FakeStorage;
let users = 0;
let user: string;
beforeEach(() => {
  store = new FakeStorage();
  Object.defineProperty(globalThis, "localStorage", { value: store, configurable: true });
  user = `user-${++users}`;
});

function draft(id: string, rev = 0): LocalDraft {
  return { ...createDraft(presetTemplate(ROUTINES.A, []), id, "2026-03-02T17:00:00.000Z"), rev };
}
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

test("a new draft never replaces one that exists: Start in a stale Home tab", () => {
  assert.equal(writeDraft(user, draft(A), null), "stored");
  assert.equal(writeDraft(user, draft(B), null), "stale");
  const read = readDraft(user);
  assert.equal(read.status === "draft" && read.draft.id, A);
});

test("an edit lands only over the revision this tab last stored", () => {
  writeDraft(user, draft(A, 0), null);
  // Tab 1 and tab 2 both opened revision 0. Tab 1 writes revision 1.
  assert.equal(writeDraft(user, { ...draft(A, 1), note: "tab 1" }, 0), "stored");
  // Tab 2 still thinks 0 is stored: its edit is refused, tab 1's stays.
  assert.equal(writeDraft(user, { ...draft(A, 1), note: "tab 2" }, 0), "stale");
  const read = readDraft(user);
  assert.ok(read.status === "draft");
  assert.deepEqual([read.draft.note, read.storedRev], ["tab 1", 1]);
});

test("a tab can't write back a workout another tab finished or discarded", () => {
  writeDraft(user, draft(A, 0), null);
  assert.equal(clearDraft(user, A, 0), true);
  assert.equal(writeDraft(user, draft(A, 1), 0), "stale");
  assert.equal(readDraft(user).status, "none");
});

test("a discard removes only the draft and revision it was confirmed for", () => {
  writeDraft(user, draft(A), null);
  // Another draft (a replacement started in another tab).
  assert.equal(clearDraft(user, B, 0), false);
  // A newer revision of the same draft (an edit in another tab).
  writeDraft(user, { ...draft(A, 1), note: "newer" }, 0);
  assert.equal(clearDraft(user, A, 0), false);
  const read = readDraft(user);
  assert.ok(read.status === "draft");
  assert.equal(read.draft.note, "newer");
  assert.equal(clearDraft(user, A, 1), true);
  assert.equal(store.getItem(draftKey(user)), null);
});

test("a draft held only in memory is cleared by its id", () => {
  store.refuse = true;
  assert.equal(writeDraft(user, draft(A), null), "memory");
  assert.equal(clearDraft(user, B, null), true, "nothing of B's to clear");
  assert.equal(readDraft(user).status, "draft");
  assert.equal(clearDraft(user, A, null), true);
  assert.equal(readDraft(user).status, "none");
});

test("a refused write keeps the newest copy in memory, and the next write still lands over the stored one", () => {
  writeDraft(user, draft(A, 0), null);
  store.refuse = true;
  assert.equal(writeDraft(user, { ...draft(A, 1), note: "only in memory" }, 0), "memory");
  const unsaved = readDraft(user);
  assert.ok(unsaved.status === "draft");
  assert.deepEqual([unsaved.stored, unsaved.storedRev, unsaved.draft.note], [false, 0, "only in memory"]);
  store.refuse = false;
  assert.equal(writeDraft(user, { ...draft(A, 2), note: "stored" }, 0), "stored");
  const read = readDraft(user);
  assert.ok(read.status === "draft");
  assert.deepEqual([read.stored, read.storedRev, read.draft.note], [true, 2, "stored"]);
});

test("unreadable text is reported and never written over", () => {
  for (const text of ['{"version":0}', '{"version":2,"id":"x"}', "not json", ""]) {
    store.setItem(draftKey(user), text);
    assert.deepEqual(readDraft(user), { status: "unreadable", text });
    // A new workout (Home, Repeat), and a logger still open on an older draft.
    assert.equal(writeDraft(user, draft(A), null), "stale");
    assert.equal(writeDraft(user, draft(A, 1), 0), "stale");
    assert.equal(clearDraft(user, A, 0), true, "nothing of A's to clear");
    assert.equal(store.getItem(draftKey(user)), text);
  }
});

test("discarding an unreadable workout removes only the exact text it was confirmed for", () => {
  store.setItem(draftKey(user), "newer");
  assert.equal(clearUnreadable(user, "older"), false);
  assert.equal(store.getItem(draftKey(user)), "newer");
  assert.equal(clearUnreadable(user, "newer"), true);
  assert.equal(store.getItem(draftKey(user)), null);
  assert.equal(writeDraft(user, draft(A), null), "stored");
});

test("a workout only in memory is never replaced by another start", () => {
  store.refuse = true;
  assert.equal(writeDraft(user, draft(A), null), "memory");
  assert.equal(writeDraft(user, draft(B), null), "stale");
  store.refuse = false;
  assert.equal(writeDraft(user, draft(B), null), "stale");
  const kept = readDraft(user);
  assert.ok(kept.status === "draft");
  assert.deepEqual([kept.draft.id, kept.stored], [A, false]);
  // Its own Retry lands.
  assert.equal(writeDraft(user, kept.draft, kept.storedRev), "stored");
  assert.equal(readDraft(user).status === "draft" && writeDraft(user, draft(B), null), "stale");
});

test("a move stores what is only in memory first, and is blocked while storage refuses (R1-1)", () => {
  assert.equal(storeUnstoredDraft(), true, "nothing to lose");
  store.refuse = true;
  writeDraft(user, draft(A), null);
  assert.equal(hasUnstoredDraft(), true);
  assert.equal(storeUnstoredDraft(), false);
  assert.equal(readDraft(user).status, "draft");
  store.refuse = false;
  assert.equal(storeUnstoredDraft(), true);
  assert.deepEqual([hasUnstoredDraft(), store.getItem(draftKey(user)) !== null], [false, true]);
  // The page's own Retry, which still expects nothing stored, finds it done.
  assert.equal(writeDraft(user, draft(A), null), "stored");
  // An edit of a stored draft lands over the revision it was based on.
  store.refuse = true;
  assert.equal(writeDraft(user, { ...draft(A, 1), note: "edit" }, 0), "memory");
  store.refuse = false;
  assert.equal(storeUnstoredDraft(), true);
  const read = readDraft(user);
  assert.ok(read.status === "draft");
  assert.deepEqual([read.draft.note, read.storedRev, read.stored], ["edit", 1, true]);
});

test("giving up the unstored copy leaves an older stored revision (R2-1)", () => {
  writeDraft(user, draft(A, 0), null);
  store.refuse = true;
  writeDraft(user, { ...draft(A, 1), note: "only here" }, 0);
  dropUnstoredDraft();
  assert.equal(hasUnstoredDraft(), false);
  const read = readDraft(user);
  assert.ok(read.status === "draft");
  assert.deepEqual([read.stored, read.storedRev, read.draft.note], [true, 0, draft(A).note]);
});

test("a move never stores over, or brings back, what another tab changed, finished or discarded", () => {
  writeDraft(user, draft(A, 0), null);
  store.refuse = true;
  writeDraft(user, { ...draft(A, 1), note: "only here" }, 0);
  store.refuse = false;
  const newer = JSON.stringify(draft(A, 2));
  store.setItem(draftKey(user), newer);
  assert.equal(storeUnstoredDraft(), true, "the other tab's copy counts");
  assert.equal(store.getItem(draftKey(user)), newer);
  store.removeItem(draftKey(user));
  assert.equal(readDraft(user).status, "none");
  assert.equal(storeUnstoredDraft(), true);
  assert.equal(store.getItem(draftKey(user)), null);
});

test("the Leave site prompt is on only while the newest copy is in memory", () => {
  const target = new EventTarget();
  const add = Object.getOwnPropertyDescriptor(globalThis, "addEventListener");
  const remove = Object.getOwnPropertyDescriptor(globalThis, "removeEventListener");
  Object.defineProperty(globalThis, "addEventListener", { value: target.addEventListener.bind(target), configurable: true });
  Object.defineProperty(globalThis, "removeEventListener", { value: target.removeEventListener.bind(target), configurable: true });
  const asks = () => !target.dispatchEvent(new Event("beforeunload", { cancelable: true }));
  try {
    writeDraft(user, draft(A), null);
    assert.equal(asks(), false);
    store.refuse = true;
    writeDraft(user, draft(A, 1), 0);
    assert.equal(asks(), true);
    // Another tab stored a newer revision: this copy is no longer the newest.
    store.items.set(draftKey(user), JSON.stringify(draft(A, 2)));
    assert.equal(asks(), false);
    store.items.set(draftKey(user), JSON.stringify(draft(A, 0)));
    assert.equal(asks(), true);
    store.refuse = false;
    writeDraft(user, draft(A, 1), 0);
    assert.equal(asks(), false);
  } finally {
    for (const [name, original] of [["addEventListener", add], ["removeEventListener", remove]] as const) {
      if (original) Object.defineProperty(globalThis, name, original);
      else delete (globalThis as Record<string, unknown>)[name];
    }
  }
});

test("the remembered rest per exercise is clamped, and bad stored values are ignored", () => {
  writeRestDefault(user, "incline_db_press", 127);
  writeRestDefault(user, "seated_leg_curl", 5);
  assert.deepEqual(readRestDefaults(user), { incline_db_press: 120, seated_leg_curl: 15 });
  store.setItem(`lift-tracker:rest:v1:${user}`, "[1,2]");
  assert.deepEqual(readRestDefaults(user), {});
});

test("#56: durable Undo survives storage round-trip, dismissal bumps rev, and stale tabs cannot resurrect it", () => {
  const ctx = { now: Date.parse("2026-03-02T17:00:00Z"), newKey: () => "n1" };
  const initial = draft(A, 0);
  assert.equal(writeDraft(user, initial, null), "stored");

  // Tab 1 removes a set and stores rev 1.
  const press = initial.exercises[0];
  const removed = {
    ...applyDraftAction(initial, { type: "remove_set", exercise: press.key, set: press.sets[2].key }, ctx),
    rev: 1,
  };
  assert.equal(writeDraft(user, removed, 0), "stored");
  const afterReload = readDraft(user);
  assert.equal(afterReload.status, "draft");
  assert.equal(afterReload.draft.undo?.kind, "set");
  assert.equal(afterReload.storedRev, 1);

  // Dismissing Undo bumps rev to 2 and persists undo: null; a stale tab at rev 1 cannot overwrite it.
  const dismissed = { ...applyDraftAction(afterReload.draft, { type: "dismiss_undo" }, ctx), rev: 2 };
  assert.equal(writeDraft(user, dismissed, 1), "stored");
  const afterDismissReload = readDraft(user);
  assert.equal(afterDismissReload.status, "draft");
  assert.equal(afterDismissReload.draft.undo, null);
  assert.equal(afterDismissReload.storedRev, 2);

  const staleUndo = { ...applyDraftAction(removed, { type: "undo" }, ctx), rev: 2 };
  assert.equal(writeDraft(user, staleUndo, 1), "stale");

  // Legacy stored JSON without an `undo` property reads cleanly as undo: null.
  const legacyObj = JSON.parse(JSON.stringify(initial)) as Record<string, unknown>;
  delete legacyObj.undo;
  store.setItem(draftKey(user), JSON.stringify(legacyObj));
  const legacyRead = readDraft(user);
  assert.equal(legacyRead.status, "draft");
  assert.equal(legacyRead.draft.undo, null);

  // Storage refusal on dismiss keeps undo: null in memory without losing storedRev, and retry lands cleanly.
  assert.equal(writeDraft(user, removed, 0), "stored");
  store.refuse = true;
  const dismissedInMemory = { ...applyDraftAction(removed, { type: "dismiss_undo" }, ctx), rev: 2 };
  assert.equal(writeDraft(user, dismissedInMemory, 1), "memory");
  const unsaved = readDraft(user);
  assert.equal(unsaved.status, "draft");
  assert.deepEqual([unsaved.stored, unsaved.storedRev, unsaved.draft.undo], [false, 1, null]);
  store.refuse = false;
  assert.equal(writeDraft(user, dismissedInMemory, 1), "stored");
});

test("#29: set-1 load cascade linkage survives localStorage round-trip and Undo; legacy drafts stay unlinked", () => {
  const ctx = { now: Date.parse("2026-03-02T17:00:00Z"), newKey: () => "n1" };
  let current = draft(A, 0);
  const press = current.exercises[0];
  const [p1, p2, p3] = press.sets;

  // Cascade set 1 -> detach set 2 -> remove set 1 -> store rev 1 -> reload.
  current = {
    ...applyDraftAction(current, { type: "set_value", exercise: press.key, set: p1.key, field: "weight", text: "20" }, ctx),
    rev: 0,
  };
  current = applyDraftAction(current, { type: "set_value", exercise: press.key, set: p2.key, field: "weight", text: "15" }, ctx);
  current = {
    ...applyDraftAction(current, { type: "remove_set", exercise: press.key, set: p1.key }, ctx),
    rev: 1,
  };
  assert.equal(writeDraft(user, current, null), "stored");

  const reloaded = readDraft(user);
  assert.equal(reloaded.status, "draft");
  const restored = { ...applyDraftAction(reloaded.draft, { type: "undo" }, ctx), rev: 2 };
  assert.equal(writeDraft(user, restored, 1), "stored");

  const reloadedRestored = readDraft(user);
  assert.equal(reloadedRestored.status, "draft");
  const afterEdit = applyDraftAction(
    reloadedRestored.draft,
    { type: "set_value", exercise: press.key, set: p1.key, field: "weight", text: "22,5" },
    ctx,
  );
  assert.deepEqual(
    afterEdit.exercises[0].sets.map((s) => [s.key, s.weight]),
    [
      [p1.key, "22,5"],
      [p2.key, "15"],
      [p3.key, "22,5"],
    ],
  );

  // Legacy v1 stored JSON without load_source/load_followers loads cleanly and leaves existing loads untouched.
  const legacyObj = JSON.parse(JSON.stringify(afterEdit)) as {
    exercises: Record<string, unknown>[];
  };
  for (const ex of legacyObj.exercises) {
    delete ex.load_source;
    delete ex.load_followers;
  }
  const legacySets = legacyObj.exercises[0].sets as { weight: string }[];
  legacySets[0].weight = "20";
  legacySets[1].weight = "20";
  legacySets[2].weight = "20";
  store.setItem(draftKey(user), JSON.stringify(legacyObj));

  const legacyRead = readDraft(user);
  assert.equal(legacyRead.status, "draft");
  const legacyEdited = applyDraftAction(
    legacyRead.draft,
    { type: "set_value", exercise: press.key, set: p1.key, field: "weight", text: "25" },
    ctx,
  );
  assert.deepEqual(
    legacyEdited.exercises[0].sets.map((s) => s.weight),
    ["25", "20", "20"],
  );
});

test("#29 (R1-1): surviving source keeps driving its follower across localStorage reload after Undo or unmarking warm-up", () => {
  const ctx = { now: Date.parse("2026-03-02T17:00:00Z"), newKey: () => "n1" };
  const repeatedWorkout = workout(
    "2026-02-01T17:00:00Z",
    [lift("incline_db_press", sets(19, 10, 9, 8))],
    "custom",
  );
  const startRepeated = (id: string): LocalDraft =>
    createDraft(repeatTemplate(repeatedWorkout), id, "2026-03-02T17:00:00.000Z");

  // 1. Remove A -> B claims cascade at 23 -> reload -> Undo A -> reload -> edit B to 27 => 19 / 27 / 27.
  let flowA = startRepeated(A);
  const exA = flowA.exercises[0];
  const [rA, rB, rC] = exA.sets;
  flowA = applyDraftAction(flowA, { type: "remove_set", exercise: exA.key, set: rA.key }, ctx);
  flowA = { ...applyDraftAction(flowA, { type: "set_value", exercise: exA.key, set: rB.key, field: "weight", text: "23" }, ctx), rev: 1 };
  assert.equal(writeDraft(user, flowA, null), "stored");

  const read1 = readDraft(user);
  assert.equal(read1.status, "draft");
  const undone = { ...applyDraftAction(read1.draft, { type: "undo" }, ctx), rev: 2 };
  assert.equal(writeDraft(user, undone, 1), "stored");

  const read2 = readDraft(user);
  assert.equal(read2.status, "draft");
  assert.deepEqual(read2.draft.exercises[0].sets.map((s) => s.weight), ["19", "23", "23"]);
  let afterEditB = applyDraftAction(read2.draft, { type: "set_value", exercise: exA.key, set: rB.key, field: "weight", text: "27" }, ctx);
  assert.deepEqual(afterEditB.exercises[0].sets.map((s) => s.weight), ["19", "27", "27"]);
  afterEditB = applyDraftAction(afterEditB, { type: "toggle_done", exercise: exA.key, set: rB.key }, ctx);
  afterEditB = applyDraftAction(afterEditB, { type: "toggle_done", exercise: exA.key, set: rC.key }, ctx);
  const built = buildSubmission(afterEditB, ctx.now + 60_000);
  assert.ok(built.ok);
  assert.deepEqual(built.workout.exercises[0].sets.map((s) => s.weight_kg), [27, 27]);

  // 2. Mark A warm-up -> B claims cascade at 23 -> unmark A warm-up -> reload -> edit B to 27 => 19 / 27 / 27.
  assert.equal(clearDraft(user, A, 2), true);
  let flowB = startRepeated(B);
  const exB = flowB.exercises[0];
  const [wA, wB] = exB.sets;
  flowB = applyDraftAction(flowB, { type: "toggle_warmup", exercise: exB.key, set: wA.key }, ctx);
  flowB = applyDraftAction(flowB, { type: "set_value", exercise: exB.key, set: wB.key, field: "weight", text: "23" }, ctx);
  flowB = { ...applyDraftAction(flowB, { type: "toggle_warmup", exercise: exB.key, set: wA.key }, ctx), rev: 1 };
  assert.equal(writeDraft(user, flowB, null), "stored");

  const readWarmup = readDraft(user);
  assert.equal(readWarmup.status, "draft");
  const afterWarmupEditB = applyDraftAction(
    readWarmup.draft,
    { type: "set_value", exercise: exB.key, set: wB.key, field: "weight", text: "27" },
    ctx,
  );
  assert.deepEqual(afterWarmupEditB.exercises[0].sets.map((s) => s.weight), ["19", "27", "27"]);
});

test("every write and removal is announced, a refused or stale one as what it is, and a listener can't break it", () => {
  const heard: string[] = [];
  const stops = [
    subscribeDraft(() => {
      throw new Error("listener");
    }),
    subscribeDraft((userId) => {
      const read = readDraft(userId);
      heard.push(read.status === "draft" ? `${read.draft.rev} ${read.stored}` : read.status);
    }),
  ];
  assert.equal(writeDraft(user, draft(A, 0), null), "stored");
  assert.equal(writeDraft(user, draft(B, 0), null), "stale");
  store.refuse = true;
  assert.equal(writeDraft(user, draft(A, 1), 0), "memory");
  store.refuse = false;
  assert.equal(writeDraft(user, draft(A, 1), 0), "stored");
  assert.equal(clearDraft(user, A, 0), false);
  assert.equal(clearDraft(user, A, 1), true);
  store.setItem(draftKey(user), "{broken");
  assert.equal(clearUnreadable(user, "{broken"), true);
  for (const stop of stops) stop();
  writeDraft(user, draft(A, 0), null);
  assert.deepEqual(heard, ["0 true", "1 false", "1 true", "none", "none"]);
});
