// The sessions that ended on this device (ADR-009). A page belongs to the
// session it was rendered for; once that session is on this list, the page
// hides itself and stops writing (src/components/session-gate.tsx). Entries
// are never removed, so signing out B can't let a late page of A back in. An
// id identifies a sign-in and gives no access by itself. Reads
// `globalThis.localStorage`, with relative imports only, so unit tests can
// stand one in (ADR-011).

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

/** Puts a session on the list, and tells every page of it in this tab. */
export function markSignedOut(sessionId: string): void {
  if (!isSessionId(sessionId)) return;
  memory.add(sessionId);
  const ids = storedIds();
  if (!ids.includes(sessionId)) {
    try {
      globalThis.localStorage.setItem(SIGNED_OUT_KEY, JSON.stringify([...ids, sessionId]));
    } catch {
      // Full or blocked storage: only this tab knows until the server says so.
    }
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
