// What the phone keeps of the owner's data for use without signal (ADR-003,
// ADR-013): the props Home and the logger need, in localStorage, written only
// by a verified render of `/` (src/lib/offline.ts) and removed with its
// session (src/lib/signed-out.ts). No notes, finished workout titles or
// weigh-ins; routine titles and templates are kept so offline Home/Start
// match the owner's routines (#33). Built in src/lib/offline-data.ts.
// Type imports only: every page loads this through SessionGate / OfflineReady
// (N4); full routine-schema validation lives in src/lib/offline-snapshot-read.ts.
// Relative imports for the unit tests (ADR-011).

import type { PresetPlan } from "../domain/draft.ts";
import type { ExerciseDefinition } from "../domain/exercises.ts";
import type { Routine } from "../domain/routines.ts";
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
export const SNAPSHOT_VERSION = 2;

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
  routines: Routine[];
  revisions: Record<string, number>;
  plans: Record<string, PresetPlan>;
  suggested: RoutineKey | null;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Structural check used by `offline.ts` (loaded on every route through
 * `OfflineReady`) without pulling `validateRoutine` into `/login`, `/weight`,
 * or `/history` (N4; the exercise catalogue still arrives via `draft-storage.ts`
 * / `draft.ts` as on `main`). `/offline` runs full `validateRoutine` validation
 * via `src/lib/offline-snapshot-read.ts`.
 */
export function parseSnapshotHeader(text: string | null): OfflineSnapshot | null {
  let value: unknown;
  try {
    value = JSON.parse(text ?? "null");
  } catch {
    return null;
  }
  if (!isObject(value) || value.version !== SNAPSHOT_VERSION) return null;
  const { readAt, userId, sessionId, routines, revisions, plans, suggested, summaries, customs } = value;
  if (
    typeof readAt !== "number" ||
    !Number.isFinite(readAt) ||
    typeof userId !== "string" ||
    userId === "" ||
    typeof sessionId !== "string" ||
    sessionId === "" ||
    !Array.isArray(routines) ||
    routines.length === 0 ||
    !isObject(revisions) ||
    !isObject(plans) ||
    !isObject(summaries) ||
    !Array.isArray(customs)
  ) {
    return null;
  }

  const keys = new Set<string>();
  const rotatingKeys = new Set<string>();
  for (const routine of routines) {
    if (
      !isObject(routine) ||
      typeof routine.key !== "string" ||
      routine.key === "" ||
      typeof routine.title !== "string" ||
      routine.title.trim() === "" ||
      typeof routine.position !== "number" ||
      !Number.isInteger(routine.position) ||
      routine.position < 0 ||
      typeof routine.in_rotation !== "boolean" ||
      !Array.isArray(routine.slots) ||
      routine.slots.length === 0
    ) {
      return null;
    }
    if (keys.has(routine.key)) return null;
    keys.add(routine.key);
    if (routine.in_rotation) rotatingKeys.add(routine.key);

    const rev = revisions[routine.key];
    if (typeof rev !== "number" || !Number.isInteger(rev) || rev < 0) return null;

    const plan = plans[routine.key];
    if (
      !isObject(plan) ||
      plan.routine_key !== routine.key ||
      typeof plan.prefill !== "boolean" ||
      !isObject(plan.previous) ||
      !Array.isArray(plan.choices)
    ) {
      return null;
    }
  }

  if (suggested !== null && (typeof suggested !== "string" || !rotatingKeys.has(suggested))) {
    return null;
  }

  return value as unknown as OfflineSnapshot;
}

export function snapshotKeys(): string[] {
  const store = globalThis.localStorage;
  return Array.from({ length: store.length }, (_, i) => store.key(i) ?? "").filter((key) =>
    key.startsWith(SNAPSHOT_PREFIX),
  );
}

/** The newest structurally valid snapshot on the phone (no catalogue import). */
export function readSnapshotHeader(): OfflineSnapshot | null {
  try {
    return snapshotKeys()
      .map((key) => parseSnapshotHeader(globalThis.localStorage.getItem(key)))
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
