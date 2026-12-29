// The sessions that ended on this device (ADR-009). A page belongs to the
// session it was rendered for; once that session is on this list, the page
// hides itself and stops writing (src/components/session-gate.tsx). Entries
// are never removed, so signing out B can't let a late page of A back in. An
// id identifies a sign-in and gives no access by itself. Reads
// `globalThis.localStorage`, with relative imports only, so unit tests can
// stand one in (ADR-011).

import { dropSnapshotOf } from "./offline-snapshot.ts";

export const SIGNED_OUT_KEY = "lift-tracker:revoked:v1";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether a value has the shape of Supabase Auth's `session_id` claim. */
export function isSessionId(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

/** `/login`, naming the session that ended so the server can compare it. */
export function loginHref(sessionId: string): string {
  return `/login?ended=${encodeURIComponent(sessionId)}`;
}

/** `/login`, asking whether anyone is signed in; if not, these sessions are over too. */
export function askAgainHref(...sessionIds: string[]): string {
  return `/login?${sessionIds.map((id) => `was=${encodeURIComponent(id)}`).join("&")}`;
}

/** The sessions `?was=` names: at most two, the phone's snapshot's and the notification's. */
export function askedSessions(was: string | string[] | undefined): string[] {
  return [...new Set([was ?? []].flat().filter(isSessionId))].slice(0, 2);
}

// Also kept in memory: when storage refuses the write, this tab still knows.
const memory = new Set<string>();
const listeners = new Set<() => void>();

function storedIds(): string[] {
  try {
    const value: unknown = JSON.parse(globalThis.localStorage.getItem(SIGNED_OUT_KEY) ?? "[]");
    return Array.isArray(value) ? value.filter(isSessionId) : [];
  } catch {
    return [];
  }
}

function notify(): void {
  for (const listener of [...listeners]) listener();
}

export function isSignedOut(sessionId: string): boolean {
  return memory.has(sessionId) || storedIds().includes(sessionId);
}

/** The sessions this tab put on the list itself, also when storage refused them. */
export function listedHere(): string[] {
  return [...memory];
}

/** Stores a session on the list. False when storage is full or blocked: only this tab knows then. */
function store(sessionId: string): boolean {
  const ids = storedIds();
  if (ids.includes(sessionId)) return true;
  try {
    globalThis.localStorage.setItem(SIGNED_OUT_KEY, JSON.stringify([...ids, sessionId]));
    return true;
  } catch {
    return false;
  }
}

/** Far more than the windows that could each store one late snapshot in between. */
const LIST_TRIES = 10;

/**
 * Puts a session on the list, removes its snapshot, and tells every page of
 * it in this tab. Listed first: another window that stores the snapshot
 * meanwhile either did so before the removal, or finds the session listed
 * right after and removes it itself (`writeSnapshot`). On a full phone the
 * removal makes the room to list it, unless such a window takes that room
 * first, so it tries again for as long as there was a snapshot to remove.
 * Without one, a phone that can't fit the id can't fit a snapshot either.
 */
export function markSignedOut(sessionId: string): void {
  if (!isSessionId(sessionId)) return;
  memory.add(sessionId);
  for (let tries = 0; tries < LIST_TRIES; tries++) {
    const listed = store(sessionId);
    const removed = dropSnapshotOf(sessionId);
    if (listed || !removed) break;
  }
  notify();
}

/** The check right before a local write. When the session ended, its pages hide too. */
export function checkSignedOut(sessionId: string): boolean {
  if (!isSignedOut(sessionId)) return false;
  notify();
  return true;
}

/** Calls back when the list may have changed: here, in another tab, or while this page was hidden. */
export function subscribeSignedOut(listener: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === SIGNED_OUT_KEY || event.key === null) listener();
  };
  listeners.add(listener);
  window.addEventListener("storage", onStorage);
  window.addEventListener("pageshow", listener);
  document.addEventListener("visibilitychange", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("pageshow", listener);
    document.removeEventListener("visibilitychange", listener);
  };
}
