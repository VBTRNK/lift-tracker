// Full validation reader for `/offline` (ADR-013, #33, N4): kept separate from
// src/lib/offline-snapshot.ts so `validateRoutine` is not pulled into `/login`,
// `/weight`, or `/history`. Relative imports for the unit tests (ADR-011).

import { validateRoutine } from "../domain/validate-routine.ts";
import { parseSnapshotHeader, snapshotKeys, type OfflineSnapshot } from "./offline-snapshot.ts";

/** The stored text as a fully validated snapshot; null for another version or anything incomplete/invalid. */
export function parseSnapshot(text: string | null): OfflineSnapshot | null {
  const snapshot = parseSnapshotHeader(text);
  if (!snapshot) return null;
  for (const routine of snapshot.routines) {
    if (validateRoutine(routine).length > 0) return null;
  }
  return snapshot;
}

/** The newest fully validated snapshot on the phone; there is normally one. */
export function readSnapshot(): OfflineSnapshot | null {
  try {
    return snapshotKeys()
      .map((key) => parseSnapshot(globalThis.localStorage.getItem(key)))
      .reduce((newest, one) => (one && (!newest || one.readAt > newest.readAt) ? one : newest), null);
  } catch {
    return null;
  }
}
