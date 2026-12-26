// Pure structural diff between a finished preset workout and its current
// routine template (#33 part 2, W4-9, Decision 8A as amended in Rev 4, R1-2).
// Additive only: offers added exercises and more working sets; never removes
// slots, never lowers set counts, never prompts for or applies a changed
// exercise order, and ignores warm-ups, loads/reps, one-off swaps
// (`substitute_for`), and second variants of the same multi-variant slot.

import { catalogueExercise, exerciseLabel } from "./catalogue.ts";
import { customIdFits, MAX_EXERCISE_NAME_LENGTH, unitLabelFor, type ExerciseDefinition } from "./exercises.ts";
import { setsText } from "./recap.ts";
import {
  DEFAULT_REST_SEC,
  nextSlotKey,
  slotExerciseDefinition,
  type Routine,
  type RoutineSlot,
} from "./routines.ts";
import type { ExerciseEntry, HomeWorkoutSummary } from "./types.ts";
import {
  compareRoutines,
  MAX_EXERCISE_ID_LENGTH,
  MAX_ROUTINE_SLOTS,
  MAX_SLOT_SETS,
  normalizeRoutine,
  validateRoutine,
} from "./validate-routine.ts";

const CONTROL_CHARS = /[\u0000-\u001F\u007F]/;

export interface TemplateDiff {
  /** Terse change items for Home's inline prompt (W4-10). */
  summary: string[];
  /** Proposed updated routine template, keeping existing slot order and passing `validateRoutine`. */
  nextTemplate: Routine;
}

interface SlotClaim {
  /** Logged `exercise_id` of the first claiming entry so repeats in this slot sum cleanly. */
  exerciseId: string;
  workingSets: number;
}

interface AddedExercise {
  id: string;
  label: string;
  customDef?: ExerciseDefinition;
  workingSets: number;
  /** Original template slot index logged immediately before this addition, or null if before any matched slot. */
  afterSlotIdx: number | null;
}

function buildAddedExercise(
  entry: ExerciseEntry,
  workingSets: number,
  afterSlotIdx: number | null,
): AddedExercise | null {
  const id = entry.exercise_id;
  if (
    typeof id !== "string" ||
    id.trim() === "" ||
    id.trim() !== id ||
    CONTROL_CHARS.test(id) ||
    [...id].length > MAX_EXERCISE_ID_LENGTH
  ) {
    return null;
  }

  const known = catalogueExercise(id);
  if (known) {
    if (known.historical) return null;
    return {
      id,
      label: known.label,
      workingSets,
      afterSlotIdx,
    };
  }

  const trimmedLabel = entry.label.trim();
  if (trimmedLabel === "" || [...trimmedLabel].length > MAX_EXERCISE_NAME_LENGTH) {
    return null;
  }
  const timing = entry.metric_type === "duration" ? entry.timing : undefined;
  if (!customIdFits(id, entry.metric_type, timing)) {
    return null;
  }
  const customDef: ExerciseDefinition =
    entry.metric_type === "duration"
      ? {
          id,
          label: trimmedLabel,
          unit_label: unitLabelFor("duration", entry.timing),
          metric_type: "duration",
          timing: entry.timing,
        }
      : {
          id,
          label: trimmedLabel,
          unit_label: unitLabelFor(entry.metric_type),
          metric_type: entry.metric_type,
        };

  return {
    id,
    label: exerciseLabel(id, trimmedLabel),
    customDef,
    workingSets,
    afterSlotIdx,
  };
}

function slotDisplayLabel(slot: RoutineSlot): string {
  if (slot.choice?.label) return slot.choice.label;
  const firstId = slot.exercise_ids[0];
  return slotExerciseDefinition(slot, firstId)?.label ?? firstId;
}

/**
 * Compares a finished preset workout's working structure against its current
 * template (W4-9, Decision 8A as amended in Rev 4). Returns `null` when no
 * exercises were added and no matched slot gained working sets; otherwise
 * returns `{ summary, nextTemplate }` keeping existing slots in their template
 * order.
 */
export function diffWorkoutAgainstTemplate(
  workout: Pick<HomeWorkoutSummary, "exercises">,
  template: Routine,
): TemplateDiff | null {
  const slotIndexByExerciseId = new Map<string, number>();
  template.slots.forEach((slot, index) => {
    for (const id of slot.exercise_ids) {
      slotIndexByExerciseId.set(id, index);
    }
  });

  const claimedBySlot = new Map<number, SlotClaim>();
  const addedOrder: AddedExercise[] = [];
  const addedById = new Map<string, AddedExercise>();
  let lastMatchedSlotIdx: number | null = null;

  for (const entry of workout.exercises) {
    const workingCount = entry.sets.filter((set) => !set.is_warmup).length;
    if (workingCount === 0) continue;

    // Map one-off swaps (`substitute_for`, ADR-014) via the replaced ID, and
    // direct entries via `exercise_id`. Entries that resolve to the same slot
    // sum working sets whenever they log the same `exercise_id` (S2b-R1-1),
    // while a second distinct variant mapped to that slot stays ignored (R1-2).
    const slotIdx =
      entry.substitute_for !== undefined
        ? slotIndexByExerciseId.get(entry.substitute_for)
        : slotIndexByExerciseId.get(entry.exercise_id);

    if (slotIdx !== undefined) {
      const existing = claimedBySlot.get(slotIdx);
      if (!existing) {
        claimedBySlot.set(slotIdx, {
          exerciseId: entry.exercise_id,
          workingSets: workingCount,
        });
        lastMatchedSlotIdx = slotIdx;
      } else if (existing.exerciseId === entry.exercise_id) {
        existing.workingSets += workingCount;
        lastMatchedSlotIdx = slotIdx;
      }
      continue;
    }

    // One-off swap referencing a slot no longer in the template (e.g. R2-N2):
    // never register a `substitute_for` entry as an added exercise (W4-9).
    if (entry.substitute_for !== undefined) continue;

    const existingAdded = addedById.get(entry.exercise_id);
    if (existingAdded) {
      existingAdded.workingSets += workingCount;
      continue;
    }
    const added = buildAddedExercise(entry, workingCount, lastMatchedSlotIdx);
    if (!added) continue;
    addedById.set(added.id, added);
    addedOrder.push(added);
  }

  const remainingCapacity = Math.max(0, MAX_ROUTINE_SLOTS - template.slots.length);
  const keptAdditions = addedOrder.slice(0, remainingCapacity);

  const updatedSlots = template.slots.map((slot, origIdx) => {
    const claim = claimedBySlot.get(origIdx);
    if (!claim) return slot;
    const nextSets = Math.min(MAX_SLOT_SETS, Math.max(slot.sets, claim.workingSets));
    return nextSets === slot.sets ? slot : { ...slot, sets: nextSets };
  });

  const hasSetIncrease = updatedSlots.some((slot, origIdx) => slot.sets > template.slots[origIdx].sets);
  if (!hasSetIncrease && keptAdditions.length === 0) {
    return null;
  }

  // Existing slots keep their template order (Rev 4). Each added exercise gets
  // a deterministic unique `slot-<n>` key (N2) and sits directly after the
  // matched slot logged immediately before it, or at index 0 if none preceded it.
  const allocatedSlots: Pick<RoutineSlot, "slot">[] = [...template.slots];
  const leadingAdditions: RoutineSlot[] = [];
  const afterByOrigIdx = new Map<number, RoutineSlot[]>();

  for (const added of keptAdditions) {
    const slotKey = nextSlotKey(allocatedSlots);
    const newSlot: RoutineSlot = {
      slot: slotKey,
      kind: "main",
      exercise_ids: [added.id],
      ...(added.customDef ? { custom_exercises: { [added.id]: added.customDef } } : {}),
      sets: Math.min(MAX_SLOT_SETS, added.workingSets),
      target: null,
      rest_sec: DEFAULT_REST_SEC,
    };
    allocatedSlots.push(newSlot);
    if (added.afterSlotIdx === null) {
      leadingAdditions.push(newSlot);
    } else {
      const list = afterByOrigIdx.get(added.afterSlotIdx) ?? [];
      list.push(newSlot);
      afterByOrigIdx.set(added.afterSlotIdx, list);
    }
  }

  const nextSlots: RoutineSlot[] = [...leadingAdditions];
  updatedSlots.forEach((slot, origIdx) => {
    nextSlots.push(slot);
    const trailing = afterByOrigIdx.get(origIdx);
    if (trailing) nextSlots.push(...trailing);
  });

  const nextTemplate = normalizeRoutine({
    ...template,
    slots: nextSlots,
  });

  if (validateRoutine(nextTemplate).length > 0 || compareRoutines(template, nextTemplate)) {
    return null;
  }

  const summary: string[] = [];
  updatedSlots.forEach((slot, origIdx) => {
    const original = template.slots[origIdx];
    if (slot.sets > original.sets) {
      summary.push(`${slotDisplayLabel(original)} ${original.sets} → ${slot.sets} sets`);
    }
  });
  for (const added of keptAdditions) {
    summary.push(`+${added.label} (${setsText(Math.min(MAX_SLOT_SETS, added.workingSets))})`);
  }

  return { summary, nextTemplate };
}
