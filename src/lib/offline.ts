// Keeps the app usable without signal (ADR-002, ADR-013). After each verified
// render of `/`, the phone gets a new snapshot (src/lib/offline-snapshot.ts)
// and, when the build changed, a new cached copy of the anonymous `/offline`
// page. public/sw.js serves that copy. Everything here holds one browser
// lock, so two windows, or a rollback, never overlap. Browser-only.

import { hasUnstoredDraft } from "./draft-storage.ts";
import {
  dropSnapshotOf,
  dropSnapshotsExcept,
  readSnapshotHeader,
  snapshotKey,
  type OfflineSnapshot,
} from "./offline-snapshot.ts";
import { isSignedOut } from "./signed-out.ts";

/** Set for good by a rollback (ADR-002): windows still open then add nothing more. */
export const OFFLINE_OFF_KEY = "lift-tracker:offline:off";
export const OFFLINE_LOCK = "lift-tracker:offline";
/** The cache names public/sw.js reads: `lt-shell-<build>-<time>`. */
const SHELL = "lt-shell-";
const PAGE = "/offline";
/** How long one refresh may take, so a stalled one releases the lock. What it did fetch stays in the HTTP cache. */
const REFRESH_LIMIT_MS = 30_000;

const listeners = new Set<() => void>();

/** Calls back when the snapshot or the cached page may have changed in this window. */
export function subscribeOffline(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notify(): void {
  for (const listener of [...listeners]) listener();
}

function isOff(): boolean {
  return globalThis.localStorage.getItem(OFFLINE_OFF_KEY) !== null;
}

/**
 * Stores the snapshot, unless a rollback or a sign-out came first, or the
 * phone has one from a later read. Call it inside the lock.
 */
export function writeSnapshot(snapshot: OfflineSnapshot): boolean {
  try {
    if (isOff() || isSignedOut(snapshot.sessionId)) return false;
    const stored = readSnapshotHeader();
    if (stored && stored.readAt > snapshot.readAt) return false;
    globalThis.localStorage.setItem(snapshotKey(snapshot.sessionId), JSON.stringify(snapshot));
    // A sign-out in another tab doesn't take the lock, so it may have come in between.
    if (isSignedOut(snapshot.sessionId)) {
      dropSnapshotOf(snapshot.sessionId);
      return false;
    }
    // Only now: a session that just ended must not take another's snapshot
    // with it, or make room that its sign-out didn't get (`markSignedOut`).
    dropSnapshotsExcept(snapshot.sessionId);
    return true;
  } catch {
    // Full or blocked storage: the last snapshot, if any, stays.
  }
  return false;
}

/** The build files a page needs, as its HTML names them. */
export function shellFiles(html: string): string[] {
  return [...new Set(html.match(/\/_next\/static\/[^"'\\\s?<>]+(?:\?[^"'\\\s<>]*)?/g) ?? [])].sort();
}

/** The build, identified by its files. */
async function buildId(files: readonly string[]): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(files.join("\n")));
  return [...new Uint8Array(digest).slice(0, 8)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export interface Shell {
  name: string;
  build: string;
  time: number;
}

export function parseShellName(name: string): Shell | null {
  const match = /^lt-shell-([0-9a-f]+)-(\d+)$/.exec(name);
  return match ? { name, build: match[1], time: Number(match[2]) } : null;
}

/** The newest shell, and the newest of another build: a page still open on that one keeps its files. */
export function shellsToKeep(shells: readonly Shell[]): Shell[] {
  const [current, ...older] = [...shells].sort((a, b) => b.time - a.time);
  if (!current) return [];
  const previous = older.find((shell) => shell.build !== current.build);
  return previous ? [current, previous] : [current];
}

/** The complete shells, newest first. A cache without the page is one a refresh didn't finish. */
async function listShells(): Promise<{ complete: Shell[]; incomplete: Shell[] }> {
  const complete: Shell[] = [];
  const incomplete: Shell[] = [];
  for (const name of await caches.keys()) {
    const shell = parseShellName(name);
    if (!shell) continue;
    // Not `caches.open`, which would bring a copy back that was just removed.
    const page = await caches.match(PAGE, { cacheName: name, ignoreVary: true });
    (page ? complete : incomplete).push(shell);
  }
  complete.sort((a, b) => b.time - a.time);
  return { complete, incomplete };
}

/** Fetches and stores every file. When one fails it stops the rest, and settles only once none can write any more. */
async function storeFiles(cache: Cache, files: readonly string[], limit: AbortSignal): Promise<boolean> {
  const stop = new AbortController();
  const signal = AbortSignal.any([limit, stop.signal]);
  const results = await Promise.allSettled(
    files.map(async (file) => {
      try {
        const response = await fetch(file, { credentials: "omit", signal });
        if (!response.ok) throw new Error("A build file is missing");
        await cache.put(file, response);
      } catch (error) {
        stop.abort();
        throw error;
      }
    }),
  );
  return results.every(({ status }) => status === "fulfilled");
}

/** Caches the current `/offline` page with its files, if its build isn't cached yet. */
async function refreshShell(): Promise<void> {
  if (isOff()) return;
  const { complete, incomplete } = await listShells();
  for (const shell of incomplete) await caches.delete(shell.name);

  const signal = AbortSignal.timeout(REFRESH_LIMIT_MS);
  // Without credentials, so the copy can't hold owner data or cookies.
  const page = await fetch(PAGE, { credentials: "omit", cache: "no-store", signal });
  if (!page.ok || page.redirected) return;
  const files = shellFiles(await page.clone().text());
  const build = await buildId(files);
  if (files.length === 0 || complete[0]?.build === build) return;

  const time = Date.now();
  const shell: Shell = { name: `${SHELL}${build}-${time}`, build, time };
  let published = false;
  try {
    const cache = await caches.open(shell.name);
    // A rollback sets the off switch without waiting for the lock.
    if ((await storeFiles(cache, files, signal)) && !isOff()) {
      // The page last: it makes the copy complete.
      await cache.put(PAGE, page);
      published = true;
    }
  } finally {
    if (!published) await caches.delete(shell.name);
  }
  if (!published) return;
  const keep = new Set(shellsToKeep([shell, ...complete]).map(({ name }) => name));
  for (const { name } of complete) if (!keep.has(name)) await caches.delete(name);
}

/** Runs after a verified render of `/`. Whatever fails here, the live page goes on without it. */
export async function keepOffline(snapshot: OfflineSnapshot): Promise<void> {
  try {
    if (!("serviceWorker" in navigator) || !("locks" in navigator) || !("caches" in globalThis)) return;
    const stored = await navigator.locks.request(OFFLINE_LOCK, () => writeSnapshot(snapshot));
    notify();
    if (!stored && isOff()) return;
    await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
    await navigator.locks.request(OFFLINE_LOCK, refreshShell);
    notify();
  } catch {
    // No signal, no room, or a refused worker: the next Home tries again.
  }
}

/** Whether `/offline` would open now and lose nothing: a snapshot, a cached page, and a stored workout. */
export async function offlineReady(): Promise<boolean> {
  try {
    const snapshot = readSnapshotHeader();
    if (!snapshot || isSignedOut(snapshot.sessionId) || hasUnstoredDraft()) return false;
    return (await listShells()).complete.length > 0;
  } catch {
    return false;
  }
}
