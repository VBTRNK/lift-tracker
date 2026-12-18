// The draft on the device with two tabs (ADR-013): a write lands only over
// the revision the tab last stored, so an old tab never replaces a newer
// draft, a frozen finish or a cleared one. Invented data only.

import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { createDraft, presetTemplate, type LocalDraft } from "../../src/domain/draft.ts";
import { ROUTINES } from "../../src/domain/routines.ts";
import {
  clearDraft,
  draftKey,
  readDraft,
  readRestDefaults,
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

test("unreadable text is reported, and a new draft may replace it", () => {
  store.setItem(draftKey(user), "{\"version\":0}");
  assert.equal(readDraft(user).status, "unreadable");
  assert.equal(writeDraft(user, draft(A), null), "stored");
});

test("the remembered rest per exercise is clamped, and bad stored values are ignored", () => {
  writeRestDefault(user, "incline_db_press", 127);
  writeRestDefault(user, "seated_leg_curl", 5);
  assert.deepEqual(readRestDefaults(user), { incline_db_press: 120, seated_leg_curl: 15 });
  store.setItem(`lift-tracker:rest:v1:${user}`, "[1,2]");
  assert.deepEqual(readRestDefaults(user), {});
});
