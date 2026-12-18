// The draft on this device (ADR-008, ADR-013): localStorage under a key that
// holds the server-verified user id, so one account never sees another's
// draft. Browser-only, but it reads `globalThis.localStorage`, so unit tests
// can stand one in; relative imports for the same reason (ADR-011).
//
// Several tabs can hold the same draft. Every write states the revision it
// last stored and is refused as "stale" when storage holds anything else,
// so an old tab never replaces a newer draft, a frozen finish or a cleared
// one. When storage refuses a write, the draft lives on in this tab's memory
// only: it then can't survive a reload, and the screen says so.

import { clampRest, parseStoredDraft, type LocalDraft } from "../domain/draft.ts";

const memory = new Map<string, LocalDraft>();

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
   * `storedRev` is the revision storage holds of it (null: none).
   */
  | { status: "draft"; draft: LocalDraft; stored: boolean; storedRev: number | null }
  /** Something is stored under the key but isn't a draft this version reads. */
  | { status: "unreadable" };

export function readDraft(userId: string): DraftRead {
  const key = draftKey(userId);
  const current = peek(userId);
  const unsaved = memory.get(key);
  const onDisk = current?.draft ?? null;
  // This tab's unstored copy wins over nothing or an older revision of itself.
  if (unsaved && (onDisk === null || (onDisk.id === unsaved.id && onDisk.rev < unsaved.rev))) {
    return { status: "draft", draft: unsaved, stored: false, storedRev: onDisk?.rev ?? null };
  }
  if (onDisk) return { status: "draft", draft: onDisk, stored: true, storedRev: onDisk.rev };
  if (current && current.text !== null) return { status: "unreadable" };
  return { status: "none" };
}

export type WriteResult =
  /** On the device. */
  | "stored"
  /** Storage refused it; only this tab's memory has it. */
  | "memory"
  /** Storage holds another draft or revision, or none: nothing was written. */
  | "stale";

/**
 * Stores `draft` if storage still holds what this tab last stored:
 * `expectedRev` of the same draft, or no draft at all when it is null (a new
 * draft never replaces one that exists; an unreadable one it does).
 */
export function writeDraft(userId: string, draft: LocalDraft, expectedRev: number | null): WriteResult {
  const key = draftKey(userId);
  const current = peek(userId);
  if (current !== undefined) {
    const onDisk = current.draft;
    if (expectedRev === null ? onDisk !== null : onDisk === null || onDisk.id !== draft.id || onDisk.rev !== expectedRev) {
      return "stale";
    }
    try {
      storage()?.setItem(key, JSON.stringify(draft));
      memory.delete(key);
      return "stored";
    } catch {
      // Full or blocked storage: keep it in memory, and the caller warns.
    }
  }
  memory.set(key, draft);
  return "memory";
}

/**
 * Removes this draft, its frozen finish included, if storage still holds the
 * revision the caller last saw (`rev`, null when it saw none stored); never
 * a newer revision or a different draft. True when it is gone.
 */
export function clearDraft(userId: string, id: string, rev: number | null): boolean {
  const key = draftKey(userId);
  const current = peek(userId);
  if (current?.draft && (current.draft.id !== id || current.draft.rev !== rev)) return false;
  if (memory.get(key)?.id === id) memory.delete(key);
  try {
    if (current?.draft) storage()?.removeItem(key);
  } catch {
    return false;
  }
  return true;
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
