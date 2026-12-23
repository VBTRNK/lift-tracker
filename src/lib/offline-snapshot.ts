// What the phone keeps of the owner's data for use without signal (ADR-003,
// ADR-013): the props Home and the logger need, in localStorage, written only
// by a verified render of `/` (src/lib/offline.ts) and removed with its
// session (src/lib/signed-out.ts). No notes, workout titles or weigh-ins.
// Built in src/lib/offline-data.ts. Every page imports this file, so it has
// type imports only, relative for the unit tests (ADR-011).

import type { PresetPlan } from "../domain/draft.ts";
import type { ExerciseDefinition } from "../domain/exercises.ts";
import type { ExerciseSummaries } from "../domain/summaries.ts";
import type { RoutineKey } from "../domain/types.ts";

/**
 * One key per session. An ended session removes its own key, so it can
 * neither miss its snapshot nor hit a newer session's, without a lock.
 */
export const SNAPSHOT_PREFIX = "lift-tracker:offline:v1:";

export function snapshotKey(sessionId: string): string {
  return SNAPSHOT_PREFIX + sessionId;
}

/** Raised with any change to these props that an older `/offline` page can't show. */
export const SNAPSHOT_VERSION = 1;

/** What the logger needs from the finished workouts. */
export interface LoggerData {
  summaries: ExerciseSummaries;
  customs: ExerciseDefinition[];
}

export interface OfflineSnapshot extends LoggerData {
  version: typeof SNAPSHOT_VERSION;
  /**
   * When the server began reading the history, in UTC milliseconds. A read
   * that began after a save contains it, and wins over every read that began
   * before, whichever answer arrives last.
   */
  readAt: number;
  userId: string;
  /** Identifies the sign-in it belongs to; gives no access by itself. */
  sessionId: string;
  plans: Record<RoutineKey, PresetPlan>;
  suggested: RoutineKey | null;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The stored text as a snapshot; null for another version or anything incomplete. */
export function parseSnapshot(text: string | null): OfflineSnapshot | null {
  let value: unknown;
  try {
    value = JSON.parse(text ?? "null");
  } catch {
    return null;
  }
  if (!isObject(value) || value.version !== SNAPSHOT_VERSION) return null;
  const { readAt, userId, sessionId, plans, suggested, summaries, customs } = value;
  const complete =
    typeof readAt === "number" &&
    typeof userId === "string" &&
    userId !== "" &&
    typeof sessionId === "string" &&
    sessionId !== "" &&
    isObject(plans) &&
    [plans.A, plans.B].every((plan) => isObject(plan) && Array.isArray(plan.choices)) &&
    (suggested === null || suggested === "A" || suggested === "B") &&
    isObject(summaries) &&
    Array.isArray(customs);
  return complete ? (value as unknown as OfflineSnapshot) : null;
}

function snapshotKeys(): string[] {
  const store = globalThis.localStorage;
  return Array.from({ length: store.length }, (_, i) => store.key(i) ?? "").filter((key) => key.startsWith(SNAPSHOT_PREFIX));
}

/** The newest snapshot on the phone; there is normally one. */
export function readSnapshot(): OfflineSnapshot | null {
  try {
    return snapshotKeys()
      .map((key) => parseSnapshot(globalThis.localStorage.getItem(key)))
      .reduce((newest, one) => (one && (!newest || one.readAt > newest.readAt) ? one : newest), null);
  } catch {
    return null;
  }
}

/** Removes this session's snapshot, and only that. Whether there was one. */
export function dropSnapshotOf(sessionId: string): boolean {
  try {
    const key = snapshotKey(sessionId);
    const found = globalThis.localStorage.getItem(key) !== null;
    globalThis.localStorage.removeItem(key);
    return found;
  } catch {
    // Storage is blocked; the list still keeps the session's pages shut.
    return false;
  }
}

/** Removes what earlier sessions left, once this one has stored its own. */
export function dropSnapshotsExcept(sessionId: string): void {
  for (const key of snapshotKeys()) if (key !== snapshotKey(sessionId)) globalThis.localStorage.removeItem(key);
}
