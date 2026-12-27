// Pure state, validation, and rotation-reorder rules for the routine editor
// (#85 S5b, Proposal E2 & E3). Free of React and Next.js imports so unit tests
// run directly under `node --test` (ADR-011).

import { parseCount } from "./decimal.ts";
import { catalogueDefinition, type ExerciseDefinition } from "./exercises.ts";
import { setsText } from "./recap.ts";
import {
  editorSlotRest,
  newRoutineKey,
  slotExerciseDefinition,
  type Routine,
  type RoutineSlot,
  type Target,
} from "./routines.ts";
import { MAX_DURATION_SEC, MAX_REPS, MAX_TITLE_LENGTH } from "./validate.ts";
import { MAX_CHOICE_LABEL_LENGTH, validateRoutine } from "./validate-routine.ts";

/** Minimal shape shared by `RoutineReadItem` without importing `src/lib/`. */
export type RoutineListItem =
  | { status: "ok"; routine: Routine; revision: number }
  | { status: "invalid"; key: string; title: string; position: number; inRotation: boolean; revision: number };

export interface EditorSlot {
  uiKey: string;
  slot: string;
  kind: RoutineSlot["kind"];
  exercise_ids: [string, ...string[]];
  custom_exercises: Record<string, ExerciseDefinition>;
  choiceLabel: string;
  askFirst: boolean;
  sets: number;
  targetMin: string;
  targetMax: string;
  baseRestSec: number;
  restSec: number;
  hasDifferingPhoneRests: boolean;
  phoneNotes: { id: string; label: string; restSec: number }[];
  restEdited: boolean;
}

export interface EditorState {
  isNew: boolean;
  key: string;
  revision: number;
  position: number;
  title: string;
  inRotation: boolean;
  slots: EditorSlot[];
  dirty: boolean;
}

export type RoutineProblemField = "title" | "slots" | "choice" | "targetMin" | "targetMax" | "routine";

export interface RoutineEditorProblem {
  /** `uiKey` of the offending slot, or null for routine-level problems. */
  slotKey: string | null;
  field: RoutineProblemField;
  message: string;
}

export type BuildRoutineResult =
  | { ok: true; routine: Routine }
  | { ok: false; problems: RoutineEditorProblem[] };

export function itemKey(item: RoutineListItem): string {
  return item.status === "ok" ? item.routine.key : item.key;
}

export function itemPosition(item: RoutineListItem): number {
  return item.status === "ok" ? item.routine.position : item.position;
}

export function slotTargetMode(slot: Pick<EditorSlot, "exercise_ids" | "custom_exercises">): "reps" | "seconds" | "mixed" {
  const metrics = slot.exercise_ids.map((id) => slotExerciseDefinition(slot, id)?.metric_type);
  if (metrics.every((metric) => metric === "duration")) return "seconds";
  if (metrics.every((metric) => metric === "weight_reps" || metric === "bw_plus")) return "reps";
  return "mixed";
}

/** Compact left-column text for a collapsed exercise row: "3×8–10", "1×15–20s", or "3 sets". */
export function editorSlotSummary(
  slot: Pick<EditorSlot, "exercise_ids" | "custom_exercises" | "sets" | "targetMin" | "targetMax">,
): string {
  const mode = slotTargetMode(slot);
  if (mode !== "mixed") {
    const minText = slot.targetMin.trim();
    const maxText = slot.targetMax.trim();
    if (minText !== "" && maxText !== "") {
      const min = parseCount(minText);
      const max = parseCount(maxText);
      const cap = mode === "seconds" ? MAX_DURATION_SEC : MAX_REPS;
      if (
        min.ok &&
        max.ok &&
        min.value !== null &&
        max.value !== null &&
        min.value >= 1 &&
        max.value >= min.value &&
        max.value <= cap
      ) {
        const range = min.value === max.value ? `${min.value}` : `${min.value}–${max.value}`;
        return `${slot.sets}×${range}${mode === "seconds" ? "s" : ""}`;
      }
    }
  }
  return setsText(slot.sets);
}

export function openEditorFor(
  item: Extract<RoutineListItem, { status: "ok" }>,
  phoneRests: Readonly<Record<string, number>>,
): EditorState {
  const { routine, revision } = item;
  return {
    isNew: false,
    key: routine.key,
    revision,
    position: routine.position,
    title: routine.title,
    inRotation: routine.in_rotation,
    dirty: false,
    slots: routine.slots.map((slot, index) => {
      const rest = editorSlotRest(slot, phoneRests);
      return {
        uiKey: `${routine.key}-${slot.slot}-${index}`,
        slot: slot.slot,
        kind: slot.kind,
        exercise_ids: [...slot.exercise_ids] as [string, ...string[]],
        custom_exercises: slot.custom_exercises ? { ...slot.custom_exercises } : {},
        choiceLabel: slot.choice?.label ?? "",
        askFirst: slot.choice?.ask_first === true,
        sets: slot.sets,
        targetMin: slot.target ? String(slot.target.min) : "",
        targetMax: slot.target ? String(slot.target.max) : "",
        baseRestSec: slot.rest_sec,
        restSec: rest.restSec,
        hasDifferingPhoneRests: rest.hasDifferingPhoneRests,
        phoneNotes: rest.phoneNotes,
        restEdited: false,
      };
    }),
  };
}

export function newEditorState(items: readonly RoutineListItem[]): EditorState {
  const existing = new Set(items.map(itemKey));
  const maxPos = items.reduce((max, item) => Math.max(max, itemPosition(item)), -1);
  return {
    isNew: true,
    key: newRoutineKey(existing),
    revision: 0,
    position: maxPos + 1,
    title: "",
    inRotation: true,
    slots: [],
    dirty: false,
  };
}

/**
 * Validates the routine editor form and returns every offending slot with its
 * field and message so the UI can open the first problem, scroll to its field,
 * and mark every other closed exercise with "!" (E2).
 */
export function buildRoutineFromEditor(editor: EditorState): BuildRoutineResult {
  const problems: RoutineEditorProblem[] = [];
  const title = editor.title.trim();
  if (title === "") {
    problems.push({ slotKey: null, field: "title", message: "Enter a title." });
  } else if ([...title].length > MAX_TITLE_LENGTH) {
    problems.push({
      slotKey: null,
      field: "title",
      message: `Title can be at most ${MAX_TITLE_LENGTH} characters.`,
    });
  }

  if (editor.slots.length === 0) {
    problems.push({ slotKey: null, field: "slots", message: "Add an exercise." });
  }

  const builtSlots: RoutineSlot[] = [];
  for (const slot of editor.slots) {
    const mode = slotTargetMode(slot);

    if (slot.exercise_ids.length > 1) {
      const choiceText = slot.choiceLabel.trim();
      if (choiceText === "") {
        problems.push({
          slotKey: slot.uiKey,
          field: "choice",
          message: "Enter a choice label for these variants.",
        });
      } else if ([...choiceText].length > MAX_CHOICE_LABEL_LENGTH) {
        problems.push({
          slotKey: slot.uiKey,
          field: "choice",
          message: `Choice label can be at most ${MAX_CHOICE_LABEL_LENGTH} characters.`,
        });
      }
    }

    let target: Target | null = null;
    if (mode !== "mixed") {
      const minText = slot.targetMin.trim();
      const maxText = slot.targetMax.trim();
      if (minText !== "" || maxText !== "") {
        if (minText === "") {
          problems.push({
            slotKey: slot.uiKey,
            field: "targetMin",
            message: "Enter both min and max target, or leave both blank.",
          });
        } else if (maxText === "") {
          problems.push({
            slotKey: slot.uiKey,
            field: "targetMax",
            message: "Enter both min and max target, or leave both blank.",
          });
        } else {
          const parsedMin = parseCount(minText);
          const parsedMax = parseCount(maxText);
          const cap = mode === "seconds" ? MAX_DURATION_SEC : MAX_REPS;
          if (!parsedMin.ok || parsedMin.value === null || parsedMin.value < 1) {
            problems.push({
              slotKey: slot.uiKey,
              field: "targetMin",
              message: "Target min must be a whole number at least 1.",
            });
          } else if (!parsedMax.ok || parsedMax.value === null || parsedMax.value < parsedMin.value) {
            problems.push({
              slotKey: slot.uiKey,
              field: "targetMax",
              message: "Target max must be at least min.",
            });
          } else if (parsedMax.value > cap) {
            problems.push({
              slotKey: slot.uiKey,
              field: "targetMax",
              message: `Target max can be at most ${cap}.`,
            });
          } else {
            target = { min: parsedMin.value, max: parsedMax.value, unit: mode };
          }
        }
      }
    }

    const customEntries = Object.entries(slot.custom_exercises).filter(
      ([id]) => slot.exercise_ids.includes(id) && !catalogueDefinition(id),
    );
    builtSlots.push({
      slot: slot.slot,
      kind: slot.kind,
      exercise_ids: [...slot.exercise_ids] as [string, ...string[]],
      ...(customEntries.length > 0 ? { custom_exercises: Object.fromEntries(customEntries) } : {}),
      ...(slot.exercise_ids.length > 1
        ? {
            choice: {
              label: slot.choiceLabel.trim(),
              ...(slot.askFirst ? { ask_first: true as const } : {}),
            },
          }
        : {}),
      sets: slot.sets,
      target,
      rest_sec: slot.restSec,
    });
  }

  if (problems.length > 0) return { ok: false, problems };

  const routine: Routine = {
    key: editor.key,
    title,
    position: editor.position,
    in_rotation: editor.inRotation,
    slots: builtSlots,
  };
  const validationProblems = validateRoutine(routine);
  if (validationProblems.length > 0) {
    return {
      ok: false,
      problems: [{ slotKey: null, field: "routine", message: validationProblems.join("; ") }],
    };
  }
  return { ok: true, routine };
}

/** Header-level summary shown under the routine editor header on Save failure (E2). */
export function routineErrorSummary(problems: readonly RoutineEditorProblem[]): string {
  const titleProblem = problems.find((p) => p.field === "title");
  if (titleProblem) return titleProblem.message;
  const slotsProblem = problems.find((p) => p.field === "slots");
  if (slotsProblem) return slotsProblem.message;
  if (problems.some((p) => p.slotKey !== null)) return "Fix the marked exercises.";
  return problems[0]?.message ?? "";
}

/** 1-based place in the rotation for each readable rotating routine; non-rotating routines are omitted. */
export function rotationNumbers(items: readonly RoutineListItem[]): ReadonlyMap<string, number> {
  const map = new Map<string, number>();
  let n = 0;
  for (const item of items) {
    if (item.status === "ok" && item.routine.in_rotation) {
      n += 1;
      map.set(item.routine.key, n);
    }
  }
  return map;
}

export interface RotationPosition {
  /** 0-based index among readable routines in rotation. */
  index: number;
  /** Total readable routines in rotation. */
  total: number;
  /** Index in `items` of the earlier rotating neighbour, or null if first. */
  prevItemIndex: number | null;
  /** Index in `items` of the later rotating neighbour, or null if last. */
  nextItemIndex: number | null;
}

/** Place of `key` in the rotation and the item indices of its rotating neighbours (E3). */
export function rotationPosition(
  items: readonly RoutineListItem[],
  key: string,
): RotationPosition | null {
  const rotatingIndices: number[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.status === "ok" && item.routine.in_rotation) {
      rotatingIndices.push(i);
    }
  }
  const pos = rotatingIndices.findIndex((idx) => {
    const item = items[idx];
    return item.status === "ok" && item.routine.key === key;
  });
  if (pos === -1) return null;
  return {
    index: pos,
    total: rotatingIndices.length,
    prevItemIndex: pos > 0 ? rotatingIndices[pos - 1] : null,
    nextItemIndex: pos < rotatingIndices.length - 1 ? rotatingIndices[pos + 1] : null,
  };
}

/**
 * Trades `key` with its neighbour in the rotation, stepping past any routine
 * outside the rotation (or unreadable row) in between (E3). Returns null if
 * `key` isn't rotating or is already at that end of the rotation.
 */
export function swapRotationNeighbor<T extends RoutineListItem>(
  items: readonly T[],
  key: string,
  by: -1 | 1,
): T[] | null {
  const rot = rotationPosition(items, key);
  if (!rot) return null;
  const targetIdx = by === -1 ? rot.prevItemIndex : rot.nextItemIndex;
  if (targetIdx === null) return null;
  const currentIdx = items.findIndex((item) => item.status === "ok" && item.routine.key === key);
  if (currentIdx === -1) return null;
  const next = [...items];
  [next[currentIdx], next[targetIdx]] = [next[targetIdx], next[currentIdx]];
  return next;
}
