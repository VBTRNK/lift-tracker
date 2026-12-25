// Routine templates and defaults (#33, ADR-007, ADR-014). Targets, set counts
// and rest belong to the routine; loads never do (D2: starting loads are typed
// once and never stored). Starting a workout copies a routine; editing a
// template never alters active drafts or past finished workouts.

import { catalogueDefinition, type ExerciseDefinition } from "./exercises.ts";
import type { RoutineKey } from "./types.ts";

/** Rest after an exercise that the routine doesn't list (§5's short rest). */
export const DEFAULT_REST_SEC = 90;
/** Bounds and step of an exercise's rest, in seconds (ADR-013). */
export const MIN_REST_SEC = 15;
export const MAX_REST_SEC = 600;
export const REST_STEP_SEC = 15;

export interface Target {
  min: number;
  max: number;
  unit: "reps" | "seconds";
}

export interface RoutineSlot {
  /** Stable key within the routine ("1"–"6", "finisher", "optional", or "slot-<n>"). */
  slot: string;
  kind: "main" | "finisher" | "optional";
  /**
   * The exercise, or the variants to choose from. The first is the default
   * when nothing was chosen before.
   */
  exercise_ids: readonly [string, ...string[]];
  /**
   * Embedded definitions for non-catalogue IDs in `exercise_ids` only (#33,
   * ADR-014). Catalogue IDs stay omitted so catalogue label renames keep
   * working live (ADR-007).
   */
  custom_exercises?: Readonly<Record<string, ExerciseDefinition>>;
  /**
   * With several variants: what Home calls the choice. Later sessions reuse
   * the variant the latest finished session of this routine used.
   */
  choice?: {
    label: string;
    /** No default before the first choice: the owner picks one (the dip, §5). */
    ask_first?: true;
  };
  /** Rows the preset starts with. An extra set goes in with Add set. */
  sets: number;
  target: Target | null;
  rest_sec: number;
}

export interface Routine {
  key: RoutineKey;
  title: string;
  /** Ordering for display and rotation (tie-breaker: `key` asc). */
  position: number;
  /** Whether Home's next-workout rotation includes this template. */
  in_rotation: boolean;
  slots: readonly RoutineSlot[];
}

export type DefaultRoutineKey = "A" | "B";

const LONG_REST = 150;
const SHORT_REST = 90;

function main(
  slot: number,
  exercise_ids: readonly [string, ...string[]],
  sets: number,
  min: number,
  max: number,
  choice?: RoutineSlot["choice"],
): RoutineSlot {
  return {
    slot: String(slot),
    kind: "main",
    exercise_ids,
    ...(choice ? { choice } : {}),
    sets,
    target: { min, max, unit: "reps" },
    rest_sec: slot <= 2 ? LONG_REST : SHORT_REST,
  };
}

export const DEFAULT_ROUTINES: Readonly<Record<DefaultRoutineKey, Routine>> = {
  A: {
    key: "A",
    title: "Workout A",
    position: 0,
    in_rotation: true,
    slots: [
      main(1, ["incline_db_press"], 3, 8, 10),
      main(2, ["pull_up"], 3, 6, 12),
      main(3, ["seated_leg_curl"], 2, 10, 15),
      main(4, ["db_lateral_raise"], 2, 12, 15),
      main(5, ["triceps_extension"], 2, 10, 15),
      main(6, ["leg_press_calf_raise"], 2, 12, 15),
      {
        slot: "finisher",
        kind: "finisher",
        exercise_ids: ["copenhagen_plank", "adductor_squeeze"],
        choice: { label: "Finisher" },
        sets: 1,
        target: { min: 15, max: 20, unit: "seconds" },
        rest_sec: SHORT_REST,
      },
    ],
  },
  B: {
    key: "B",
    title: "Workout B",
    position: 1,
    in_rotation: true,
    slots: [
      main(1, ["seated_machine_row"], 3, 6, 10),
      // The owner picks the dip on the first B; later Bs reuse the latest.
      main(2, ["chest_dip_machine", "chest_dip_bw"], 3, 10, 15, { label: "Dip", ask_first: true }),
      main(3, ["leg_press"], 2, 10, 15),
      main(4, ["seated_db_overhead_press"], 2, 8, 10),
      main(5, ["db_bicep_curl"], 2, 10, 15),
      main(6, ["standing_calf_raise", "leg_press_calf_raise"], 2, 12, 15, { label: "Calf raise" }),
      // Part of B, skipped by leaving it unchecked: never a third workout.
      {
        slot: "optional",
        kind: "optional",
        exercise_ids: ["weighted_decline_crunch"],
        sets: 2,
        target: { min: 12, max: 15, unit: "reps" },
        rest_sec: SHORT_REST,
      },
    ],
  },
};

/** Alias retained for callers and tests referencing the built-in A/B defaults. */
export const ROUTINES = DEFAULT_ROUTINES;

export const DEFAULT_ROUTINE_LIST: readonly Routine[] = [DEFAULT_ROUTINES.A, DEFAULT_ROUTINES.B];

export function isDefaultRoutineKey(key: string): key is DefaultRoutineKey {
  return key === "A" || key === "B";
}

/** Canonical routine ordering: `position` ascending, then `key` ascending. */
export function compareRoutinesByOrder(
  a: Pick<Routine, "position" | "key">,
  b: Pick<Routine, "position" | "key">,
): number {
  return a.position - b.position || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
}

export function sortRoutines<T extends Pick<Routine, "position" | "key">>(routines: readonly T[]): T[] {
  return [...routines].sort(compareRoutinesByOrder);
}

/** Resolves an exercise in a slot from `CATALOGUE` first, then `slot.custom_exercises`. */
export function slotExerciseDefinition(
  slot: Pick<RoutineSlot, "custom_exercises">,
  id: string,
): ExerciseDefinition | undefined {
  return catalogueDefinition(id) ?? slot.custom_exercises?.[id];
}

/**
 * Every non-catalogue exercise defined across `routines`, sorted by label then
 * ID (first definition wins in `(position, key)` order if two templates carry
 * the same ID). Merged into pickers so template-only custom exercises cannot
 * collide with a different metric (ADR-014, R2-N4).
 */
export function templateCustomExercises(routines: readonly Routine[]): ExerciseDefinition[] {
  const byId = new Map<string, ExerciseDefinition>();
  for (const routine of sortRoutines(routines)) {
    for (const slot of routine.slots) {
      if (!slot.custom_exercises) continue;
      for (const id of slot.exercise_ids) {
        if (byId.has(id) || catalogueDefinition(id)) continue;
        const definition = slot.custom_exercises[id];
        if (definition) byId.set(id, definition);
      }
    }
  }
  return [...byId.values()].sort((a, b) => a.label.localeCompare(b.label, "en") || (a.id < b.id ? -1 : 1));
}

/** Deterministic unique `slot-<n>` key for an added slot (W4-5, N2). */
export function nextSlotKey(slots: readonly Pick<RoutineSlot, "slot">[]): string {
  const used = new Set(slots.map((slot) => slot.slot));
  for (let n = 1; ; n++) {
    const candidate = `slot-${n}`;
    if (!used.has(candidate)) return candidate;
  }
}

/** Immutable generated key (`r_<8hex>`) for a newly created template (W4-5). */
export function newRoutineKey(
  existingKeys: ReadonlySet<string>,
  randomHex: () => string = () => {
    const bytes = new Uint8Array(4);
    crypto.getRandomValues(bytes);
    return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  },
): RoutineKey {
  for (let attempt = 0; attempt < 64; attempt++) {
    const candidate = `r_${randomHex().slice(0, 8)}`;
    if (!existingKeys.has(candidate)) return candidate;
  }
  throw new Error("Could not generate a unique routine key");
}

export interface SlotRestDisplay {
  /** Rest shown in the editor for this slot. */
  restSec: number;
  /**
   * True for a multi-variant slot whose variants have differing effective
   * phone rests (`phoneRests[id] ?? slot.rest_sec`). In that case, `Save`
   * clears those phone entries only if the owner changed that slot's rest
   * (R2-N6).
   */
  hasDifferingPhoneRests: boolean;
  /** Variants whose phone override differs from `slot.rest_sec` when `hasDifferingPhoneRests` is true. */
  phoneNotes: { id: string; label: string; restSec: number }[];
}

/**
 * Computes what `/routines` displays for a slot's rest given the device's
 * remembered per-exercise rests (`lift-tracker:rest:v1:<user id>`, R1-5, R2-N6).
 */
export function editorSlotRest(
  slot: RoutineSlot,
  phoneRests: Readonly<Record<string, number>>,
): SlotRestDisplay {
  const effective = slot.exercise_ids.map((id) => phoneRests[id] ?? slot.rest_sec);
  const first = effective[0];
  if (effective.every((value) => value === first)) {
    return { restSec: first, hasDifferingPhoneRests: false, phoneNotes: [] };
  }
  const phoneNotes: { id: string; label: string; restSec: number }[] = [];
  for (const id of slot.exercise_ids) {
    const phone = phoneRests[id];
    if (phone !== undefined && phone !== slot.rest_sec) {
      phoneNotes.push({
        id,
        label: slotExerciseDefinition(slot, id)?.label ?? id,
        restSec: phone,
      });
    }
  }
  return { restSec: slot.rest_sec, hasDifferingPhoneRests: true, phoneNotes };
}

/**
 * Exercise IDs to clear from `lift-tracker:rest:v1:<user id>` after saving a
 * routine (R1-5, R2-N6): clears every ID in single-exercise or uniform-rest
 * slots, and clears a differing multi-variant slot only when its rest changed.
 */
export function restIdsToClearOnSave(
  slots: readonly {
    exercise_ids: readonly string[];
    hasDifferingPhoneRests: boolean;
    restEdited: boolean;
  }[],
): string[] {
  const ids = new Set<string>();
  for (const slot of slots) {
    if (!slot.hasDifferingPhoneRests || slot.restEdited) {
      for (const id of slot.exercise_ids) ids.add(id);
    }
  }
  return [...ids];
}

/** Exercise IDs to clear from `lift-tracker:rest:v1:<user id>` on Reset to default (R2-N6). */
export function restIdsToClearOnReset(routine: Routine): string[] {
  const ids = new Set<string>();
  for (const slot of routine.slots) {
    for (const id of slot.exercise_ids) ids.add(id);
  }
  return [...ids];
}
