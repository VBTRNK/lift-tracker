// Pure URL, history-list visibility, and interim chart-message helpers for
// the `/`, `/history`, and `/weight` routes (#16, F14). Free of Next.js
// imports so unit tests drive every branch directly (ADR-011).

import type { LoggedExercise } from "../domain/lift-graph.ts";
import type { BodyMetric } from "../domain/types.ts";

/** How many finished workouts History lists before "Show all". */
export const HISTORY_PREVIEW = 20;

/** Canonical `/history` URL for exercise filters and "Show all" links (R1-3). */
export function historyHref(params: { exercise?: string; all?: boolean } = {}): string {
  const query = new URLSearchParams();
  if (params.exercise) query.set("exercise", params.exercise);
  if (params.all) query.set("history", "all");
  const text = query.toString();
  return `/history${text ? `?${text}` : ""}#history`;
}

/** Canonical full-session link from a filtered exercise row (`#workout-<id>`). */
export function workoutHref(workoutId: string): string {
  const query = new URLSearchParams({ workout: workoutId });
  return `/history?${query.toString()}#workout-${encodeURIComponent(workoutId)}`;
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

/**
 * Redirect target for legacy Home history URLs (`/?exercise=…`, `/?history=all`),
 * preserving encoded query parameters and landing at `#history` (#16, R1-3).
 */
export function legacyHistoryRedirect(
  params: Record<string, string | string[] | undefined>,
): string | null {
  const rawExercise = params.exercise;
  const hasExercise = typeof rawExercise === "string";
  const showAll = params.history === "all";
  if (!hasExercise && !showAll) return null;
  const exercise = hasExercise && rawExercise !== "" ? rawExercise : undefined;
  return historyHref({ exercise, all: showAll });
}

/** True only when the URL's query string carries `saved=1` (F14). */
export function hasSavedParam(search: string): boolean {
  return new URLSearchParams(search).get("saved") === "1";
}

/**
 * Removes only `saved` from the URL when `saved=1` is present, preserving any
 * other query parameters and hash fragment (F14). Returns null when unchanged.
 */
export function stripSavedParam(
  pathname: string,
  search: string,
  hash: string,
): string | null {
  const query = new URLSearchParams(search);
  if (query.get("saved") !== "1") return null;
  query.delete("saved");
  const nextSearch = query.toString();
  return `${pathname}${nextSearch ? `?${nextSearch}` : ""}${hash}`;
}

export interface VisibleWorkouts<T> {
  shown: T[];
  total: number;
  hasMore: boolean;
  /** True when `?workout=<id>` did not match any finished workout. */
  missingTarget: boolean;
  /** The matched workout ID when found, else null. */
  expandedId: string | null;
}

/**
 * Selects the newest-first workout rows rendered by `HistoryList`. A matched
 * `?workout=<id>` beyond `previewLimit` is appended beside the preview rather
 * than expanding the entire history, preserving "Show all N workouts" (R1-3).
 */
export function selectVisibleWorkouts<T extends { id: string }>(
  workouts: readonly T[],
  showAll: boolean,
  expandedWorkoutId: string | null,
  previewLimit = HISTORY_PREVIEW,
): VisibleWorkouts<T> {
  const newestFirst = [...workouts].reverse();
  const total = newestFirst.length;
  const preview = showAll ? newestFirst : newestFirst.slice(0, previewLimit);

  if (!expandedWorkoutId) {
    return {
      shown: preview,
      total,
      hasMore: !showAll && total > preview.length,
      missingTarget: false,
      expandedId: null,
    };
  }

  const matchIndex = newestFirst.findIndex((workout) => workout.id === expandedWorkoutId);
  if (matchIndex === -1) {
    return {
      shown: preview,
      total,
      hasMore: !showAll && total > preview.length,
      missingTarget: true,
      expandedId: null,
    };
  }

  const shown =
    showAll || matchIndex < previewLimit
      ? preview
      : [...preview, newestFirst[matchIndex]];

  return {
    shown,
    total,
    hasMore: !showAll && total > shown.length,
    missingTarget: false,
    expandedId: expandedWorkoutId,
  };
}

/**
 * Interim empty-state message for `bw_plus` Epley charts before #20 removes
 * body-weight dependence (R1-1): distinguishes an unavailable metrics read
 * (`metrics === null`) from an empty weigh-in history (`[]`).
 */
export function e1rmEmptyMessage(
  exercise: Pick<LoggedExercise, "label" | "metric_type">,
  metrics: readonly BodyMetric[] | null,
): string {
  if (exercise.metric_type === "bw_plus") {
    if (metrics === null) {
      return "Weigh-ins couldn't be loaded, so this estimate isn't available right now.";
    }
    if (metrics.every((metric) => metric.weight_kg === null)) {
      return "Save a weigh-in to estimate this lift: its 1RM counts body weight.";
    }
  }
  return `No set of ${exercise.label} has both a load and reps yet.`;
}
