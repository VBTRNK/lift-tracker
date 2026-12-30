// What Home shows (ADR-014, ADR-015): this week's dated punchcard cells, when
// a routine was last done, the rotation rail and disambiguated monograms,
// inline 2-variant switch vs picker collapse, and set-block summaries. Pure,
// so the screen only prints what these return.

import { addDays, counted, localDate, periodStart } from "./attendance.ts";
import { formatDuration, formatTarget } from "./format.ts";
import { setsText } from "./recap.ts";
import { sortRoutines, type Routine, type RoutineSlot } from "./routines.ts";
import type { HomeWorkoutSummary, RoutineKey, Workout, WorkoutSource } from "./types.ts";

/** Stands for a workout without a routine: custom, imported, or of a deleted one. */
export const OTHER_LETTER = "+";

/** Max characters per button for an inline 2-variant switch on Home (412 px). */
export const MAX_INLINE_CHIP_LENGTH = 11;
/** Individual squares shown per slot before collapsing to `■ ×N`. */
export const MAX_SLOT_SQUARES = 5;
/** Total sets threshold for the header load strip before showing text alone. */
export const MAX_LOAD_STRIP_SETS = 24;
/** Done-set squares shown on an in-progress draft card before collapsing to `■ ×N`. */
export const MAX_DRAFT_SQUARES = 12;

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
  /** Day of month (1..31), for the dated punchcard header. */
  day: number;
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
      day: Number(date.slice(8)),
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

export type Place = RoutineKey | "custom";

export interface RailRoutine {
  routine: Routine;
  /** Single `titleLetter`, or `letter + 1-based index` when another routine in the rail collides (N1). */
  monogram: string;
  isNext: boolean;
  isSelected: boolean;
}

export interface HomeRail {
  /** Currently previewed routine, `"custom"`, or `null` while the owner still has to choose. */
  shown: Routine | "custom" | null;
  /** Whether the previewed routine is the suggested next routine. */
  isNext: boolean;
  /** Rotating routines in canonical `(position, key)` order (N2). */
  rotating: RailRoutine[];
  /** Non-rotating routines in canonical `(position, key)` order. */
  other: RailRoutine[];
}

/** Disambiguates colliding `titleLetter` values in rail order (`W1`/`W2`, `P1`/`P2`). */
export function railMonograms(routines: readonly Pick<Routine, "title">[]): string[] {
  const letters = routines.map((routine) => titleLetter(routine.title));
  const totals = new Map<string, number>();
  for (const letter of letters) totals.set(letter, (totals.get(letter) ?? 0) + 1);
  const seen = new Map<string, number>();
  return letters.map((letter) => {
    if ((totals.get(letter) ?? 0) <= 1) return letter;
    const index = (seen.get(letter) ?? 0) + 1;
    seen.set(letter, index);
    return `${letter}${index}`;
  });
}

/**
 * `picked` is the rail tile the owner tapped; one that no longer exists counts
 * as none. Without a pick the suggestion is shown, and without either nothing.
 * All tiles stay in canonical `(position, key)` order so switching never shifts them.
 */
export function homeRail(
  routines: readonly Routine[],
  suggested: RoutineKey | null,
  picked: Place | null,
): HomeRail {
  const sorted = sortRoutines(routines);
  const rotatingList = sorted.filter((one) => one.in_rotation);
  const otherList = sorted.filter((one) => !one.in_rotation);
  const ordered = [...rotatingList, ...otherList];
  const monograms = railMonograms(ordered);
  const find = (key: Place | null) => ordered.find((one) => one.key === key) ?? null;
  const shown = picked === "custom" ? picked : (find(picked) ?? find(suggested));
  const toTile = (routine: Routine, index: number): RailRoutine => ({
    routine,
    monogram: monograms[index],
    isNext: routine.key === suggested,
    isSelected: shown !== null && shown !== "custom" && routine.key === shown.key,
  });
  return {
    shown,
    isNext: shown !== null && shown !== "custom" && shown.key === suggested,
    rotating: rotatingList.map((routine, i) => toTile(routine, i)),
    other: otherList.map((routine, i) => toTile(routine, rotatingList.length + i)),
  };
}

/** "3×6–10", "1×15–20s", or "3 sets" without a target. */
export function slotText(slot: Pick<RoutineSlot, "sets" | "target">): string {
  const target = formatTarget(slot.target);
  return target === null ? setsText(slot.sets) : `${slot.sets}×${target}`;
}

/** Total prescribed working sets across a routine's slots. */
export function routineTotalSets(routine: Pick<Routine, "slots">): number {
  return routine.slots.reduce((total, slot) => total + slot.sets, 0);
}

export type VariantControl =
  | { kind: "switch"; labels: readonly [string, string] }
  | { kind: "picker" };

function capitalizeFirst(text: string): string {
  const chars = [...text];
  return chars.length === 0 ? "" : chars[0].toUpperCase() + chars.slice(1).join("");
}

function derivePairLabels(first: string, second: string): readonly [string, string] {
  const a = first.trim();
  const b = second.trim();
  const paren = /^(.+?)\s*\(([^()]+)\)$/;
  const ma = paren.exec(a);
  const mb = paren.exec(b);
  if (ma && mb && ma[1].trim().toLowerCase() === mb[1].trim().toLowerCase()) {
    return [capitalizeFirst(ma[2].trim()), capitalizeFirst(mb[2].trim())];
  }

  const wordsA = a.split(/\s+/);
  const wordsB = b.split(/\s+/);
  let start = 0;
  while (
    start < wordsA.length - 1 &&
    start < wordsB.length - 1 &&
    wordsA[start].toLowerCase() === wordsB[start].toLowerCase()
  ) {
    start++;
  }
  let endA = wordsA.length;
  let endB = wordsB.length;
  while (
    endA - start > 1 &&
    endB - start > 1 &&
    wordsA[endA - 1].toLowerCase() === wordsB[endB - 1].toLowerCase()
  ) {
    endA--;
    endB--;
  }
  if (start > 0 || endA < wordsA.length) {
    return [
      capitalizeFirst(wordsA.slice(start, endA).join(" ")),
      capitalizeFirst(wordsB.slice(start, endB).join(" ")),
    ];
  }
  return [a, b];
}

/**
 * Decides whether a variant slot renders as an inline 2-button switch or
 * collapses to a native `<select>` picker: inline only for 2 options whose
 * derived differentiating labels are non-empty, distinct, and `<= 11` chars.
 */
export function variantControl(options: readonly { label: string }[]): VariantControl {
  if (options.length !== 2) return { kind: "picker" };
  const [la, lb] = derivePairLabels(options[0].label, options[1].label);
  if (la === "" || lb === "" || la.toLowerCase() === lb.toLowerCase()) return { kind: "picker" };
  if ([...la].length <= MAX_INLINE_CHIP_LENGTH && [...lb].length <= MAX_INLINE_CHIP_LENGTH) {
    return { kind: "switch", labels: [la, lb] };
  }
  return { kind: "picker" };
}
