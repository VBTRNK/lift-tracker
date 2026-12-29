// The draft on this device (ADR-008, ADR-013): localStorage under a key that
// holds the server-verified user id, so one account never sees another's
// draft. Browser-only, but it reads `globalThis.localStorage`, so unit tests
// can stand one in; relative imports for the same reason (ADR-011).
//
// Several tabs can hold the same draft. Every write states the revision it
// last stored and is refused as "stale" when storage holds anything else,
// so an old tab never replaces a newer draft, a frozen finish or a cleared
// one. When storage refuses a write, the draft lives on in this tab's memory
// only: it then can't survive a reload, so the screen says so, the app doesn't
// navigate, and the browser asks before the page goes away.

import { clampRest, parseStoredDraft, type LocalDraft } from "../domain/draft.ts";

/** Per user, the newest copy storage refused, and the revision it was to replace (null: none). */
const memory = new Map<string, { draft: LocalDraft; base: number | null }>();
const listeners = new Set<() => void>();
const draftListeners = new Set<(userId: string) => void>();

/** Calls back after this tab wrote or removed a workout, on the phone or only in its memory. */
export function subscribeDraft(listener: (userId: string) => void): () => void {
  draftListeners.add(listener);
  return () => {
    draftListeners.delete(listener);
  };
}

/** What listens never gets in the way of the write itself. */
function changed(userId: string): void {
  for (const listener of [...draftListeners]) {
    try {
      listener(userId);
    } catch {
      // The write is done either way.
    }
  }
}

/** Calls back after every write or removal that may change `hasUnstoredDraft()`. */
export function subscribeUnstoredDraft(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Whether a workout's newest copy is only in this tab, so a full page load would lose it. */
export function hasUnstoredDraft(): boolean {
  return [...memory.keys()].some((userId) => {
    const read = readDraft(userId);
    return read.status === "draft" && !read.stored;
  });
}

/** Tries once more to store what is only in this tab. True when nothing is left to lose. */
export function storeUnstoredDraft(): boolean {
  for (const [userId, { draft, base }] of [...memory]) writeDraft(userId, draft, base);
  return !hasUnstoredDraft();
}

/** Gives up what is only in this tab, once the owner has said so. A stored older revision stays. */
export function dropUnstoredDraft(): void {
  for (const userId of [...memory.keys()]) setMemory(userId, null);
}

function onBeforeUnload(event: Event): void {
  if (hasUnstoredDraft()) event.preventDefault();
}

/** Keeps the browser's "Leave site?" prompt on only while there may be something to lose. */
function setMemory(userId: string, kept: { draft: LocalDraft; base: number | null } | null): void {
  const before = memory.size;
  if (kept) memory.set(userId, kept);
  else memory.delete(userId);
  if (kept || memory.size !== before) for (const listener of [...listeners]) listener();
  // Node, in the unit tests, has no global event target.
  if (typeof globalThis.addEventListener !== "function") return;
  if (memory.size > 0) globalThis.addEventListener("beforeunload", onBeforeUnload);
  else globalThis.removeEventListener("beforeunload", onBeforeUnload);
}

export function draftKey(userId: string): string {
  return `lift-tracker:draft:v1:${userId}`;
}

function restKey(userId: string): string {
  return `lift-tracker:rest:v1:${userId}`;
}

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** What storage holds under the key; undefined when storage can't be read. */
function peek(userId: string): { text: string | null; draft: LocalDraft | null } | undefined {
  const store = storage();
  if (!store) return undefined;
  try {
    const text = store.getItem(draftKey(userId));
    return { text, draft: text === null ? null : parseStoredDraft(text) };
  } catch {
    return undefined;
  }
}

export type DraftRead =
  | { status: "none" }
  /**
   * `stored` is false when this tab's newest copy is only in memory, and
   * `storedRev` is the revision storage holds of it (null: none), over which
   * the next write lands.
   */
  | { status: "draft"; draft: LocalDraft; stored: boolean; storedRev: number | null }
  /** Something is stored under the key but isn't a draft this version reads: `text`. */
  | { status: "unreadable"; text: string };

export function readDraft(userId: string): DraftRead {
  const current = peek(userId);
  const unsaved = memory.get(userId);
  const onDisk = current?.draft ?? null;
  // This tab's unstored copy counts while storage still holds what it was to
  // replace. After that another tab has changed, finished or discarded it.
  if (
    unsaved &&
    (current === undefined ||
      (unsaved.base === null
        ? current.text === null
        : onDisk?.id === unsaved.draft.id && onDisk.rev === unsaved.base))
  ) {
    return { status: "draft", draft: unsaved.draft, stored: false, storedRev: unsaved.base };
  }
  if (onDisk) return { status: "draft", draft: onDisk, stored: true, storedRev: onDisk.rev };
  if (current && current.text !== null) return { status: "unreadable", text: current.text };
  return { status: "none" };
}

export type WriteResult =
  /** On the device. */
  | "stored"
  /** Storage refused it; only this tab's memory has it. */
  | "memory"
  /** Storage holds another draft or revision, none, or one this version can't read: nothing was written. */
  | "stale";

/**
 * Stores `draft` if storage still holds what this tab last stored:
 * `expectedRev` of the same draft, or nothing at all when it is null. So a new
 * draft never replaces one that exists, be it unreadable to this version or
 * only in this tab's memory.
 */
export function writeDraft(userId: string, draft: LocalDraft, expectedRev: number | null): WriteResult {
  const current = peek(userId);
  if (expectedRev === null) {
    const read = readDraft(userId);
    if (read.status === "draft" && !read.stored && read.draft.id !== draft.id) return "stale";
  }
  if (current !== undefined) {
    const onDisk = current.draft;
    // Already there, stored by a move or an earlier Retry.
    if (onDisk?.id === draft.id && onDisk.rev === draft.rev && current.text === JSON.stringify(draft)) {
      setMemory(userId, null);
      return "stored";
    }
    if (
      expectedRev === null
        ? current.text !== null
        : onDisk === null || onDisk.id !== draft.id || onDisk.rev !== expectedRev
    ) {
      return "stale";
    }
    try {
      storage()?.setItem(draftKey(userId), JSON.stringify(draft));
      setMemory(userId, null);
      changed(userId);
      return "stored";
    } catch {
      // Full or blocked storage: keep it in memory, and the caller warns.
    }
  }
  setMemory(userId, { draft, base: expectedRev });
  changed(userId);
  return "memory";
}

/**
 * Removes this draft, its frozen finish included, if storage still holds the
 * revision the caller last saw (`rev`, null when it saw none stored); never
 * a newer revision or a different draft. True when it is gone.
 */
export function clearDraft(userId: string, id: string, rev: number | null): boolean {
  const current = peek(userId);
  if (current?.draft && (current.draft.id !== id || current.draft.rev !== rev)) return false;
  if (memory.get(userId)?.draft.id === id) setMemory(userId, null);
  try {
    if (current?.draft) storage()?.removeItem(draftKey(userId));
  } catch {
    return false;
  }
  changed(userId);
  return true;
}

/**
 * Removes a stored workout this version can't read, if storage still holds
 * exactly the `text` the discard was confirmed for. True when it is gone.
 */
export function clearUnreadable(userId: string, text: string): boolean {
  try {
    const store = storage();
    if (!store || store.getItem(draftKey(userId)) !== text) return false;
    store.removeItem(draftKey(userId));
    changed(userId);
    return true;
  } catch {
    return false;
  }
}

/** The owner's rest per exercise on this device, in seconds. */
export function readRestDefaults(userId: string): Record<string, number> {
  try {
    const text = storage()?.getItem(restKey(userId));
    if (!text) return {};
    const value: unknown = JSON.parse(text);
    if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
    const result: Record<string, number> = {};
    for (const [id, seconds] of Object.entries(value)) {
      if (typeof seconds === "number" && Number.isFinite(seconds)) result[id] = clampRest(seconds);
    }
    return result;
  } catch {
    return {};
  }
}

/** Remembers an exercise's rest for later workouts on this device. */
export function writeRestDefault(userId: string, exerciseId: string, seconds: number): void {
  try {
    const next = { ...readRestDefaults(userId), [exerciseId]: clampRest(seconds) };
    storage()?.setItem(restKey(userId), JSON.stringify(next));
  } catch {
    // Not remembered; this workout still uses it.
  }
}

/**
 * Clears remembered phone rests for the named exercise IDs (clear-only rule,
 * #33 R1-5, R2-N6). Never writes overrides across routines; removing the last
 * entry drops the storage key cleanly.
 */
export function clearRestDefaults(userId: string, exerciseIds: readonly string[]): void {
  if (exerciseIds.length === 0) return;
  try {
    const current = readRestDefaults(userId);
    let changed = false;
    for (const id of exerciseIds) {
      if (Object.hasOwn(current, id)) {
        delete current[id];
        changed = true;
      }
    }
    if (!changed) return;
    if (Object.keys(current).length === 0) storage()?.removeItem(restKey(userId));
    else storage()?.setItem(restKey(userId), JSON.stringify(current));
  } catch {
    // Storage unavailable; ignore cleanly.
  }
}
