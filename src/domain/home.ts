// What Home shows (#85, ADR-014): this week's letters, when a routine was
// last done, which workout stands in the big place and in what order the
// others follow, and the words of a routine's lines. Pure, so the screen only
// prints what these return.

import { addDays, counted, localDate, periodStart } from "./attendance.ts";
import type { SlotChoice } from "./draft.ts";
import { formatDayIn, formatDuration, formatTarget } from "./format.ts";
import { setsText } from "./recap.ts";
import { sortRoutines, type Routine, type RoutineSlot } from "./routines.ts";
import type { HomeWorkoutSummary, RoutineKey, Workout, WorkoutSource } from "./types.ts";

/** Stands for a workout without a routine: custom, imported, or of a deleted one. */
export const OTHER_LETTER = "+";

/** A routine's letter: its title's last word if that is one letter, else its first letter ("2 Upper" is U). */
export function titleLetter(title: string): string {
  const words = title.trim().split(/\s+/);
  const last = words[words.length - 1];
  const letter = /^\p{L}$/u.test(last) ? last : (/\p{L}/u.exec(title)?.[0] ?? [...words[0]][0] ?? OTHER_LETTER);
  return letter.toUpperCase();
}

/** `routineKeys`: the routines that exist, or null when they couldn't be read, so none can be called deleted. */
export function workoutLetter(
  workout: { source: WorkoutSource; routine_key: RoutineKey | null; title: string },
  routineKeys: readonly string[] | null,
): string {
  if (workout.source !== "preset" || workout.routine_key === null) return OTHER_LETTER;
  if (routineKeys !== null && !routineKeys.includes(workout.routine_key)) return OTHER_LETTER;
  return titleLetter(workout.title);
}

/** A workout as the week needs it. */
export type WeekWorkout = Pick<Workout, "id" | "started_at"> & { letter: string };

/** The workouts from this week's Monday on, each under the title it was saved with. */
export function weekWorkouts(
  history: readonly HomeWorkoutSummary[],
  routineKeys: readonly string[] | null,
  now: Date,
): WeekWorkout[] {
  const monday = periodStart(localDate(now), "week");
  return history
    .filter((workout) => localDate(workout.started_at) >= monday)
    .map((workout) => ({
      id: workout.id,
      started_at: workout.started_at,
      letter: workoutLetter(workout, routineKeys),
    }));
}

export interface WeekDay {
  /** YYYY-MM-DD. */
  date: string;
  /** The day's workout, the later one of two; null without any. */
  letter: string | null;
  when: "past" | "today" | "coming";
}

/** Monday to Sunday of the week `today` (YYYY-MM-DD) is in. Later days never have a letter. */
export function weekDays(workouts: readonly WeekWorkout[], today: string): WeekDay[] {
  // Oldest first, so the later workout of a day is the one that stays.
  const letters = new Map(counted(workouts, today).map((one) => [localDate(one.started_at), one.letter]));
  const monday = periodStart(today, "week");
  return Array.from({ length: 7 }, (_, i) => {
    const date = addDays(monday, i);
    return {
      date,
      letter: letters.get(date) ?? null,
      when: date < today ? "past" : date === today ? "today" : "coming",
    };
  });
}

/** What a day's mark means, for a screen reader. `busy`: the letter of a workout in progress, which then has the mark. */
export function dayText({ letter, when }: Pick<WeekDay, "letter" | "when">, busy: string | null = null): string {
  const name = (one: string) => (one === OTHER_LETTER ? "Other workout" : one);
  if (busy !== null) return `${name(busy)} in progress`;
  if (letter !== null) return `${name(letter)} done`;
  return { past: "no workout", today: "no workout yet", coming: "to come" }[when];
}

/** When a routine was last done, and for how long. */
export interface LastDone {
  /** YYYY-MM-DD. */
  date: string;
  duration: string | null;
}

/** The latest finished workout of each routine, up to today. */
export function lastDone(history: readonly HomeWorkoutSummary[], now: Date): Record<RoutineKey, LastDone> {
  const result: Record<RoutineKey, LastDone> = {};
  for (const workout of counted(history, localDate(now))) {
    if (workout.source !== "preset") continue;
    result[workout.routine_key] = {
      date: localDate(workout.started_at),
      duration: formatDuration(workout.started_at, workout.ended_at, workout.source),
    };
  }
  return result;
}

/** "Last 23 Dec, 55m". */
export function lastText(last: LastDone, today: string): string {
  return ["Last " + formatDayIn(last.date, today), last.duration].filter((part) => part !== null).join(", ");
}

export type Place = RoutineKey | "custom";

export interface HomePlaces {
  /** In the big place; null while the owner still has to choose. */
  shown: Routine | "custom" | null;
  /** The suggested workout is the one in the big place. */
  isNext: boolean;
  /** One line for each other workout: the rotation, routines outside it, Custom. */
  lines: ({ routine: Routine; isNext: boolean } | "custom")[];
}

/**
 * `picked` is the line the owner tapped; one that no longer exists counts as
 * none. Without a pick the suggestion is shown, and without either nothing.
 */
export function homePlaces(
  routines: readonly Routine[],
  suggested: RoutineKey | null,
  picked: Place | null,
): HomePlaces {
  const sorted = sortRoutines(routines);
  const ordered = [...sorted.filter((one) => one.in_rotation), ...sorted.filter((one) => !one.in_rotation)];
  const find = (key: Place | null) => ordered.find((one) => one.key === key) ?? null;
  const shown = picked === "custom" ? picked : (find(picked) ?? find(suggested));
  const isNext = (routine: Routine) => routine.key === suggested;
  return {
    shown,
    isNext: shown !== null && shown !== "custom" && isNext(shown),
    lines: [
      ...ordered.filter((one) => one !== shown).map((routine) => ({ routine, isNext: isNext(routine) })),
      ...(shown === "custom" ? [] : ["custom" as const]),
    ],
  };
}

/** "3×6–10", "1×15–20s", or "3 sets" without a target. */
export function slotText(slot: Pick<RoutineSlot, "sets" | "target">): string {
  const target = formatTarget(slot.target);
  return target === null ? setsText(slot.sets) : `${slot.sets}×${target}`;
}

/** The variant after `current`, around again after the last; the first one while none is chosen. */
export function nextVariant(choice: Pick<SlotChoice, "options">, current: string | null): string {
  const at = choice.options.findIndex((option) => option.id === current);
  return choice.options[(at + 1) % choice.options.length].id;
}
