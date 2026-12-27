// Pure URL and history-list visibility helpers for `/`, `/history`, `/progress`,
// `/progress/lift`, and `/weight` (#16, #85, F14). Free of Next.js imports so
// unit tests drive every branch directly (ADR-011).

import { localDate } from "../domain/attendance.ts";
import { deduplicateWorkouts } from "../domain/history.ts";
import { loggedExercises, type LoggedExercise } from "../domain/lift-graph.ts";
import type { Workout } from "../domain/types.ts";

/** Minimum counted workouts History shows in whole months before "Show all" (M3). */
export const HISTORY_PREVIEW = 20;

/** Canonical `/history` URL (R1-3, #85). */
export function historyHref(params: { all?: boolean } = {}): string {
  const query = new URLSearchParams();
  if (params.all) query.set("history", "all");
  const text = query.toString();
  return `/history${text ? `?${text}` : ""}#history`;
}

/** Canonical lift page URL on `/progress/lift` (L6, X1). */
export function liftHref(exerciseId: string, all = false): string {
  const query = new URLSearchParams({ exercise: exerciseId });
  if (all) query.set("history", "all");
  return `/progress/lift?${query.toString()}`;
}

/** Canonical full-session link (`#workout-<id>`). */
export function workoutHref(workoutId: string): string {
  const query = new URLSearchParams({ workout: workoutId });
  return `/history?${query.toString()}#workout-${encodeURIComponent(workoutId)}`;
}

/** The edit screen of one finished workout (#34). */
export function editHref(workoutId: string): string {
  return `/history/edit?${new URLSearchParams({ workout: workoutId }).toString()}`;
}

/** The on-demand monthly training report (#50, W4-18). */
export function reportHref(month?: string): string {
  if (!month) return "/history/report";
  return `/history/report?${new URLSearchParams({ month }).toString()}`;
}

/**
 * Extracts the DOM element ID from a URL hash fragment (`#history` -> `"history"`,
 * `#workout-abc` -> `"workout-abc"`). Safely decodes percent-encoding and
 * returns null for empty hashes.
 */
export function hashTargetId(hash: string): string | null {
  if (!hash.startsWith("#") || hash.length <= 1) return null;
  const raw = hash.slice(1);
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * Where Home and History redirect old links (L6, X1):
 * - A non-empty `exercise` goes to `/progress/lift?exercise=...` (keeping `history=all`).
 * - On `/`, an empty `exercise` or `history=all` goes to `/history` (keeping `history=all`).
 * - On `/history`, an empty `exercise` stays on `/history` (null).
 */
export function oldLink(path: "/" | "/history", params: SearchParams): string | null {
  const rawExercise = params.exercise;
  const hasExercise = typeof rawExercise === "string";
  const id = hasExercise ? rawExercise : "";
  const all = params.history === "all";
  if (id !== "") return liftHref(id, all);
  if (path === "/" && (hasExercise || all)) return historyHref({ all });
  return null;
}

/**
 * Resolves `/progress/lift` (L6, X1):
 * - Missing or empty `exercise` redirects to `/progress`.
 * - A logged lift opens its page (carrying `history=all`).
 * - An unlogged exercise shows the empty message and a link to History (keeping `history=all`).
 */
export function resolveLiftPage(
  list: readonly Workout[],
  params: SearchParams,
):
  | { lift: LoggedExercise; all: boolean }
  | { redirect: string }
  | { text: string; history: string } {
  const id = typeof params.exercise === "string" ? params.exercise : "";
  const all = params.history === "all";
  if (id === "") return { redirect: "/progress" };
  const lift = loggedExercises(list).find((entry) => entry.id === id);
  if (lift) return { lift, all };
  return {
    text: "That exercise has no finished workouts.",
    history: historyHref({ all }),
  };
}

/** Home, right after a finish the server confirmed (F14, #44, #33 W4-10). */
export function savedHref(workoutId: string, templateRevision?: number): string {
  const query = new URLSearchParams({ saved: workoutId });
  if (
    typeof templateRevision === "number" &&
    Number.isSafeInteger(templateRevision) &&
    templateRevision >= 0
  ) {
    query.set("rev", String(templateRevision));
  }
  return `/?${query.toString()}`;
}

/** Parses `?rev=<n>` carried from a preset finish into a non-negative integer, else null (#33 W4-9). */
export function parseSavedRev(raw: string | string[] | undefined): number | null {
  if (typeof raw !== "string" || !/^(0|[1-9]\d*)$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : null;
}

/** True when the URL's query string names a workout just saved (F14, #44). */
export function hasSavedParam(search: string): boolean {
  return Boolean(new URLSearchParams(search).get("saved"));
}

/**
 * Removes `saved` and `rev` from the URL when either is present, preserving any
 * other query parameters and hash fragment (F14, #33 W4-10). Returns null when unchanged.
 */
export function stripSavedParam(
  pathname: string,
  search: string,
  hash: string,
): string | null {
  const query = new URLSearchParams(search);
  if (!query.has("saved") && !query.has("rev")) return null;
  query.delete("saved");
  query.delete("rev");
  const nextSearch = query.toString();
  return `${pathname}${nextSearch ? `?${nextSearch}` : ""}${hash}`;
}

export interface HistoryMonthGroup<T> {
  /** YYYY-MM. */
  month: string;
  /** Total counted workouts in this month. */
  count: number;
  /** Newest first. */
  workouts: T[];
}

export interface VisibleWorkouts<T> {
  /** Workouts strictly after `today`, newest first; always shown on top under "Later" (M5). */
  later: T[];
  /** Whole calendar months of counted workouts, newest month first (M3). */
  months: HistoryMonthGroup<T>[];
  /** Flat newest-first list of every shown workout (`later` followed by `months`). */
  shown: T[];
  /** Total distinct workouts (counted + later), for "Show all N workouts" (M3). */
  total: number;
  hasMore: boolean;
  /** True when `?workout=<id>` did not match any finished workout. */
  missingTarget: boolean;
  /** The matched workout ID when found, else null. */
  expandedId: string | null;
}

/**
 * Selects visible History workouts in whole months (M3) with later-dated
 * workouts always on top under "Later" (M5). Counted workouts are grouped by
 * calendar month (Europe/Amsterdam) newest first; without `showAll`, whole
 * months are included until at least `previewLimit` counted workouts are shown.
 * A linked `?workout=<id>` in an older month brings its whole month too.
 */
export function selectVisibleWorkouts<T extends { id: string; started_at: string }>(
  workouts: readonly T[],
  today: string,
  showAll: boolean,
  expandedWorkoutId: string | null,
  previewLimit = HISTORY_PREVIEW,
): VisibleWorkouts<T> {
  const newestFirst = deduplicateWorkouts(workouts).reverse();
  const total = newestFirst.length;
  const later: T[] = [];
  const monthMap = new Map<string, T[]>();

  for (const workout of newestFirst) {
    const day = localDate(workout.started_at);
    if (day > today) {
      later.push(workout);
      continue;
    }
    const month = day.slice(0, 7);
    const bucket = monthMap.get(month);
    if (bucket) bucket.push(workout);
    else monthMap.set(month, [workout]);
  }

  const allMonths: HistoryMonthGroup<T>[] = [...monthMap.entries()].map(([month, items]) => ({
    month,
    count: items.length,
    workouts: items,
  }));

  const shownMonths: HistoryMonthGroup<T>[] = [];
  if (showAll) {
    shownMonths.push(...allMonths);
  } else {
    let countedShown = 0;
    for (const group of allMonths) {
      shownMonths.push(group);
      countedShown += group.count;
      if (countedShown >= previewLimit) break;
    }
  }

  let missingTarget = false;
  let expandedId: string | null = null;
  if (expandedWorkoutId) {
    if (later.some((w) => w.id === expandedWorkoutId)) {
      expandedId = expandedWorkoutId;
    } else {
      const targetMonth = allMonths.find((group) =>
        group.workouts.some((w) => w.id === expandedWorkoutId),
      );
      if (!targetMonth) {
        missingTarget = true;
      } else {
        expandedId = expandedWorkoutId;
        if (!shownMonths.includes(targetMonth)) {
          shownMonths.push(targetMonth);
        }
      }
    }
  }

  const shown = [...later, ...shownMonths.flatMap((group) => group.workouts)];
  return {
    later,
    months: shownMonths,
    shown,
    total,
    hasMore: !showAll && shown.length < total,
    missingTarget,
    expandedId,
  };
}
