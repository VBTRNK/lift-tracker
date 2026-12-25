"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  deleteRoutineTemplate,
  reorderRoutines,
  restoreDefaultRoutine,
  restoreDefaultRoutines,
  saveRoutineTemplate,
} from "@/app/actions/routines";
import { ExerciseIcon } from "@/components/exercise-icon";
import { TrashIcon, trashButton } from "@/components/logger/exercise-card";
import { ExercisePicker } from "@/components/logger/exercise-picker";
import { useMayMove } from "@/components/move-guard";
import { NavLink } from "@/components/nav-link";
import { useSession } from "@/components/session-gate";
import { buttonPrimary, buttonQuiet, buttonSecondary, toggleButton } from "@/components/styles";
import { ConfirmPanel, useIsClient } from "@/components/ui";
import { parseCount } from "@/domain/decimal";
import { exerciseIcon } from "@/domain/exercise-icons";
import {
  catalogueDefinition,
  LOGGABLE_CATALOGUE,
  mergeCustomExercises,
  type ExerciseDefinition,
} from "@/domain/exercises";
import { formatClock } from "@/domain/format";
import {
  DEFAULT_REST_SEC,
  DEFAULT_ROUTINES,
  editorSlotRest,
  isDefaultRoutineKey,
  MAX_REST_SEC,
  MIN_REST_SEC,
  newRoutineKey,
  nextSlotKey,
  REST_STEP_SEC,
  restIdsToClearOnReset,
  restIdsToClearOnSave,
  slotExerciseDefinition,
  type Routine,
  type RoutineSlot,
  type Target,
} from "@/domain/routines";
import { MAX_DURATION_SEC, MAX_REPS, MAX_TITLE_LENGTH } from "@/domain/validate";
import {
  MAX_CHOICE_LABEL_LENGTH,
  MAX_ROUTINE_SLOTS,
  MAX_ROUTINE_TEMPLATES,
  MAX_SLOT_SETS,
  MAX_SLOT_VARIANTS,
  validateRoutine,
} from "@/domain/validate-routine";
import { clearRestDefaults, readRestDefaults } from "@/lib/draft-storage";
import type { RoutineReadItem } from "@/lib/routines";

const field =
  "min-h-[44px] rounded-md border border-neutral-400 bg-white px-2 focus-visible:outline-3 focus-visible:outline-emerald-700 disabled:opacity-60 dark:border-neutral-600 dark:bg-neutral-900 dark:focus-visible:outline-emerald-400";
const numField = `${field} w-20 min-w-[44px] text-right tabular-nums`;
const stepButton =
  "inline-flex size-11 items-center justify-center rounded-lg border border-neutral-400 text-xl font-semibold hover:bg-neutral-100 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:opacity-40 dark:border-neutral-600 dark:hover:bg-neutral-800 dark:focus-visible:outline-emerald-400";
const restButton =
  "inline-flex min-h-[44px] min-w-[52px] items-center justify-center rounded-md border border-neutral-400 px-2 text-sm font-semibold tabular-nums hover:bg-neutral-100 focus-visible:outline-3 focus-visible:outline-emerald-700 disabled:opacity-40 dark:border-neutral-600 dark:hover:bg-neutral-800 dark:focus-visible:outline-emerald-400";

const SLOT_KINDS: readonly { value: RoutineSlot["kind"]; label: string }[] = [
  { value: "main", label: "Main" },
  { value: "finisher", label: "Finisher" },
  { value: "optional", label: "Optional" },
];

interface Props {
  userId: string;
  initialItems: RoutineReadItem[];
  customs: ExerciseDefinition[];
}

interface EditorSlot {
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

interface EditorState {
  isNew: boolean;
  key: string;
  revision: number;
  position: number;
  title: string;
  inRotation: boolean;
  slots: EditorSlot[];
  dirty: boolean;
}

type PendingGuardAction =
  | { kind: "open"; key: string }
  | { kind: "new" }
  | { kind: "close" }
  | { kind: "reorder"; index: number; by: -1 | 1 }
  | { kind: "restoreDefault"; key: "A" | "B" };

type EditorPhase = "editing" | "saving" | "saved" | "changed" | "deleted";

function itemKey(item: RoutineReadItem): string {
  return item.status === "ok" ? item.routine.key : item.key;
}

function itemPosition(item: RoutineReadItem): number {
  return item.status === "ok" ? item.routine.position : item.position;
}

function slotDefinition(slot: EditorSlot, id: string): ExerciseDefinition | undefined {
  return slotExerciseDefinition(slot, id);
}

function slotTargetMode(slot: EditorSlot): "reps" | "seconds" | "mixed" {
  const metrics = slot.exercise_ids.map((id) => slotDefinition(slot, id)?.metric_type);
  if (metrics.every((metric) => metric === "duration")) return "seconds";
  if (metrics.every((metric) => metric === "weight_reps" || metric === "bw_plus")) return "reps";
  return "mixed";
}

function openEditorFor(
  item: Extract<RoutineReadItem, { status: "ok" }>,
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

function newEditorState(items: readonly RoutineReadItem[]): EditorState {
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

function buildRoutineFromEditor(
  editor: EditorState,
): { ok: true; routine: Routine } | { ok: false; message: string } {
  const title = editor.title.trim();
  if (title === "") return { ok: false, message: "Give the routine a title." };
  if ([...title].length > MAX_TITLE_LENGTH) {
    return { ok: false, message: `Title can be at most ${MAX_TITLE_LENGTH} characters.` };
  }
  if (editor.slots.length === 0) return { ok: false, message: "Add at least one exercise." };

  const builtSlots: RoutineSlot[] = [];
  for (let i = 0; i < editor.slots.length; i++) {
    const slot = editor.slots[i];
    const mode = slotTargetMode(slot);
    const labelName = slot.exercise_ids
      .map((id) => slotDefinition(slot, id)?.label ?? id)
      .join(" / ");

    if (slot.exercise_ids.length > 1) {
      const choiceText = slot.choiceLabel.trim();
      if (choiceText === "") {
        return { ok: false, message: `${labelName}: enter a choice label for these variants.` };
      }
      if ([...choiceText].length > MAX_CHOICE_LABEL_LENGTH) {
        return {
          ok: false,
          message: `${labelName}: choice label can be at most ${MAX_CHOICE_LABEL_LENGTH} characters.`,
        };
      }
    }

    let target: Target | null = null;
    if (mode !== "mixed") {
      const minText = slot.targetMin.trim();
      const maxText = slot.targetMax.trim();
      if (minText !== "" || maxText !== "") {
        if (minText === "" || maxText === "") {
          return { ok: false, message: `${labelName}: enter both min and max target, or leave both blank.` };
        }
        const parsedMin = parseCount(minText);
        const parsedMax = parseCount(maxText);
        const cap = mode === "seconds" ? MAX_DURATION_SEC : MAX_REPS;
        if (!parsedMin.ok || parsedMin.value === null || parsedMin.value < 1) {
          return { ok: false, message: `${labelName}: target min must be a whole number at least 1.` };
        }
        if (!parsedMax.ok || parsedMax.value === null || parsedMax.value < parsedMin.value) {
          return { ok: false, message: `${labelName}: target max must be at least min.` };
        }
        if (parsedMax.value > cap) {
          return { ok: false, message: `${labelName}: target max can be at most ${cap}.` };
        }
        target = { min: parsedMin.value, max: parsedMax.value, unit: mode };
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

  const routine: Routine = {
    key: editor.key,
    title,
    position: editor.position,
    in_rotation: editor.inRotation,
    slots: builtSlots,
  };
  const problems = validateRoutine(routine);
  if (problems.length > 0) return { ok: false, message: problems.join("; ") };
  return { ok: true, routine };
}

/** Routine template list and editor on `/routines` (#33, W4-8). */
export function RoutineEditor(props: Props) {
  if (!useIsClient()) {
    return <p className="text-neutral-600 dark:text-neutral-400">Opening routines…</p>;
  }
  return <EditorShell {...props} />;
}

function EditorShell({ userId, initialItems, customs }: Props) {
  const router = useRouter();
  const session = useSession();
  const mayMove = useMayMove();
  const [items, setItems] = useState<RoutineReadItem[]>(initialItems);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [phase, setPhase] = useState<EditorPhase>("editing");
  const [listBusy, setListBusy] = useState(false);
  const [listAlert, setListAlert] = useState<{ text: string; reload?: boolean } | null>(null);
  const [editorMessage, setEditorMessage] = useState<string | null>(null);
  const [addExerciseError, setAddExerciseError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<PendingGuardAction | null>(null);
  const [confirming, setConfirming] = useState<
    | null
    | { kind: "reset"; key: string; revision: number; title: string }
    | { kind: "delete"; key: string; revision: number; title: string }
    | { kind: "restore"; key: string; revision: number; title: string }
  >(null);
  const mounted = useRef(false);
  const editorHeadingRef = useRef<HTMLHeadingElement>(null);
  const pendingGuardRef = useRef<HTMLDivElement>(null);
  const listAlertRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!pendingAction) return;
    const guard = pendingGuardRef.current;
    if (!guard) return;
    guard.scrollIntoView({ block: "nearest", behavior: "instant" });
    guard.focus({ preventScroll: true });
  }, [pendingAction]);

  useEffect(() => {
    if (!listAlert) return;
    const alertEl = listAlertRef.current;
    if (!alertEl) return;
    alertEl.scrollIntoView({ block: "nearest", behavior: "instant" });
    alertEl.focus({ preventScroll: true });
  }, [listAlert]);

  const editorCustoms = useMemo(() => {
    if (!editor) return customs;
    const fromSlots = editor.slots.flatMap((slot) => Object.values(slot.custom_exercises));
    return mergeCustomExercises(customs, fromSlots);
  }, [customs, editor]);

  const busy = listBusy || phase === "saving" || phase === "saved";

  function applyPending(action: PendingGuardAction) {
    setPendingAction(null);
    setConfirming(null);
    setEditorMessage(null);
    setAddExerciseError(null);
    setPhase("editing");

    if (action.kind === "close") {
      setEditor(null);
      return;
    }
    if (action.kind === "new") {
      setEditor(newEditorState(items));
      window.setTimeout(() => editorHeadingRef.current?.focus(), 0);
      return;
    }
    if (action.kind === "open") {
      const target = items.find((item) => item.status === "ok" && item.routine.key === action.key);
      if (target && target.status === "ok") {
        setEditor(openEditorFor(target, readRestDefaults(userId)));
        window.setTimeout(() => editorHeadingRef.current?.focus(), 0);
      }
      return;
    }
    if (action.kind === "reorder") {
      setEditor(null);
      void performReorder(action.index, action.by);
      return;
    }
    if (action.kind === "restoreDefault") {
      setEditor(null);
      void performRestoreDefault(action.key);
    }
  }

  function requestAction(action: PendingGuardAction) {
    if (busy) return;
    if (editor?.dirty) {
      setPendingAction(action);
      return;
    }
    applyPending(action);
  }

  async function performReorder(index: number, by: -1 | 1) {
    const nextIndex = index + by;
    if (nextIndex < 0 || nextIndex >= items.length || busy) return;
    const reordered = [...items];
    [reordered[index], reordered[nextIndex]] = [reordered[nextIndex], reordered[index]];
    const payload = reordered.map((item, pos) => ({
      key: itemKey(item),
      revision: item.revision,
      position: pos,
    }));

    setListBusy(true);
    setListAlert(null);
    let result: Awaited<ReturnType<typeof reorderRoutines>> | undefined;
    try {
      result = await reorderRoutines(payload, session.id);
    } catch {
      result = { status: "error" };
    }
    if (!mounted.current) return;
    setListBusy(false);

    switch (result?.status) {
      case "saved": {
        const revisions = result.revisions;
        const updated = reordered.map((item, pos): RoutineReadItem => {
          const key = itemKey(item);
          const rev = revisions[key] ?? item.revision;
          return item.status === "ok"
            ? { status: "ok", routine: { ...item.routine, position: pos }, revision: rev }
            : { ...item, position: pos, revision: rev };
        });
        setItems(updated);
        if (editor && !editor.isNew) {
          const matched = updated.find((item) => item.status === "ok" && item.routine.key === editor.key);
          if (matched && matched.status === "ok") {
            setEditor((current) =>
              current
                ? { ...current, position: matched.routine.position, revision: matched.revision }
                : null,
            );
          }
        }
        return;
      }
      case "changed":
        setListAlert({ text: "Routines changed elsewhere. Reload.", reload: true });
        return;
      case "denied":
        session.end();
        return;
      default:
        setListAlert({ text: "Order not confirmed." });
        return;
    }
  }

  async function performRestoreDefault(key: "A" | "B") {
    if (busy) return;
    setListBusy(true);
    setListAlert(null);
    setEditorMessage(null);
    setConfirming(null);

    let result: Awaited<ReturnType<typeof restoreDefaultRoutine>> | undefined;
    try {
      result = await restoreDefaultRoutine(key, session.id);
    } catch {
      result = { status: "error" };
    }
    if (!mounted.current) return;
    setListBusy(false);

    switch (result?.status) {
      case "saved":
        setPhase("saved");
        if (mayMove()) router.replace("/");
        return;
      case "changed":
        setListAlert({ text: "Routines changed elsewhere. Reload.", reload: true });
        return;
      case "denied":
        session.end();
        return;
      case "invalid":
        setListAlert({ text: result.problems.join("; ") });
        return;
      default:
        setListAlert({ text: "Restore not confirmed." });
        return;
    }
  }

  async function saveEditor() {
    if (!editor || busy || phase === "changed" || phase === "deleted") return;
    const built = buildRoutineFromEditor(editor);
    if (!built.ok) {
      setEditorMessage(built.message);
      return;
    }

    setEditorMessage(null);
    setConfirming(null);
    setPendingAction(null);
    setPhase("saving");

    let result: Awaited<ReturnType<typeof saveRoutineTemplate>> | undefined;
    try {
      result = await saveRoutineTemplate(editor.key, editor.revision, built.routine, session.id);
    } catch {
      result = { status: "error" };
    }
    if (!mounted.current) return;

    switch (result?.status) {
      case "saved":
        clearRestDefaults(userId, restIdsToClearOnSave(editor.slots));
        setPhase("saved");
        if (mayMove()) router.replace("/");
        return;
      case "changed":
        setPhase("changed");
        return;
      case "deleted":
        setPhase("deleted");
        return;
      case "denied":
        session.end();
        return;
      case "invalid":
        setEditorMessage(`Not saved: ${result.problems.join("; ")}`);
        setPhase("editing");
        return;
      default:
        setEditorMessage("Save not confirmed.");
        setPhase("editing");
        return;
    }
  }

  async function confirmReset(key: string, revision: number) {
    if (!isDefaultRoutineKey(key) || busy) return;
    const fallback = DEFAULT_ROUTINES[key];
    const stored = items.find((item) => itemKey(item) === key);
    const position =
      stored?.status === "ok"
        ? stored.routine.position
        : stored?.status === "invalid"
          ? stored.position
          : fallback.position;
    const inRotation =
      stored?.status === "ok"
        ? stored.routine.in_rotation
        : stored?.status === "invalid"
          ? stored.inRotation
          : fallback.in_rotation;
    const resetRoutine: Routine = {
      ...fallback,
      position,
      in_rotation: inRotation,
    };
    setListBusy(true);
    setListAlert(null);
    setEditorMessage(null);
    setConfirming(null);

    let result: Awaited<ReturnType<typeof saveRoutineTemplate>> | undefined;
    try {
      result = await saveRoutineTemplate(key, revision, resetRoutine, session.id);
    } catch {
      result = { status: "error" };
    }
    if (!mounted.current) return;
    setListBusy(false);

    switch (result?.status) {
      case "saved":
        clearRestDefaults(userId, restIdsToClearOnReset(resetRoutine));
        setPhase("saved");
        if (mayMove()) router.replace("/");
        return;
      case "changed":
        if (editor?.key === key) setPhase("changed");
        else setListAlert({ text: "This routine changed elsewhere. Reload.", reload: true });
        return;
      case "deleted":
        if (editor?.key === key) setPhase("deleted");
        else setListAlert({ text: "This routine was deleted elsewhere. Reload.", reload: true });
        return;
      case "denied":
        session.end();
        return;
      default:
        if (editor?.key === key) setEditorMessage("Reset not confirmed. Try again.");
        else setListAlert({ text: "Reset not confirmed. Try again." });
        return;
    }
  }

  async function confirmDelete(key: string, revision: number) {
    if (busy) return;
    setListBusy(true);
    setListAlert(null);
    setEditorMessage(null);
    setConfirming(null);

    let result: Awaited<ReturnType<typeof deleteRoutineTemplate>> | undefined;
    try {
      result = await deleteRoutineTemplate(key, revision, session.id);
    } catch {
      result = { status: "error" };
    }
    if (!mounted.current) return;
    setListBusy(false);

    switch (result?.status) {
      case "deleted":
        setPhase("saved");
        if (mayMove()) router.replace("/");
        return;
      case "last_routine":
        setEditorMessage("Keep at least one routine.");
        return;
      case "changed":
        if (editor?.key === key) setPhase("changed");
        else setListAlert({ text: "This routine changed elsewhere. Reload.", reload: true });
        return;
      case "denied":
        session.end();
        return;
      default:
        if (editor?.key === key) setEditorMessage("Delete not confirmed. Try again.");
        else setListAlert({ text: "Delete not confirmed. Try again." });
        return;
    }
  }

  async function confirmRestoreDefaults(key: string, revision: number) {
    if (busy) return;
    setListBusy(true);
    setListAlert(null);
    setConfirming(null);

    let result: Awaited<ReturnType<typeof restoreDefaultRoutines>> | undefined;
    try {
      result = await restoreDefaultRoutines(key, revision, session.id);
    } catch {
      result = { status: "error" };
    }
    if (!mounted.current) return;
    setListBusy(false);

    switch (result?.status) {
      case "restored":
        setPhase("saved");
        if (mayMove()) router.replace("/");
        return;
      case "changed":
        setListAlert({ text: "Routines changed elsewhere. Reload.", reload: true });
        return;
      case "denied":
        session.end();
        return;
      default:
        setListAlert({ text: "Restore not confirmed. Try again." });
        return;
    }
  }

  function mutateEditor(update: (current: EditorState) => EditorState) {
    setEditorMessage(null);
    setAddExerciseError(null);
    setPendingAction(null);
    setEditor((current) => (current ? { ...update(current), dirty: true } : null));
  }

  function addSlotExercise(exercise: ExerciseDefinition) {
    if (!editor) return;
    const alreadyInRoutine = editor.slots.some((slot) => slot.exercise_ids.includes(exercise.id));
    if (alreadyInRoutine) {
      setAddExerciseError(`${exercise.label} is already in this routine.`);
      return;
    }
    if (editor.slots.length >= MAX_ROUTINE_SLOTS) {
      setAddExerciseError(`At most ${MAX_ROUTINE_SLOTS} exercises per routine.`);
      return;
    }
    const phoneRests = readRestDefaults(userId);
    const restSec = phoneRests[exercise.id] ?? DEFAULT_REST_SEC;
    mutateEditor((current) => ({
      ...current,
      slots: [
        ...current.slots,
        {
          uiKey: crypto.randomUUID(),
          slot: nextSlotKey(current.slots),
          kind: "main",
          exercise_ids: [exercise.id],
          custom_exercises: catalogueDefinition(exercise.id) ? {} : { [exercise.id]: exercise },
          choiceLabel: "",
          askFirst: false,
          sets: exercise.metric_type === "duration" ? 1 : 3,
          targetMin: "",
          targetMax: "",
          baseRestSec: restSec,
          restSec,
          hasDifferingPhoneRests: false,
          phoneNotes: [],
          restEdited: false,
        },
      ],
    }));
  }

  const missingDefaults = (["A", "B"] as const).filter(
    (defaultKey) => !items.some((item) => itemKey(item) === defaultKey),
  );

  const pendingGuard = pendingAction ? (
    <div
      ref={pendingGuardRef}
      tabIndex={-1}
      role="alert"
      className="flex flex-col gap-3 rounded-lg border-2 border-amber-600 p-3 focus:outline-none"
    >
      <p className="font-medium">Unsaved changes — Save or Discard changes first.</p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={buttonSecondary}
          onClick={() => applyPending(pendingAction)}
        >
          Discard changes
        </button>
        <button
          type="button"
          className={buttonQuiet}
          onClick={() => setPendingAction(null)}
        >
          Keep editing
        </button>
      </div>
    </div>
  ) : null;

  return (
    <div className="flex flex-col gap-5">
      <section aria-labelledby="routines-heading" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="routines-heading" className="text-lg font-semibold">
            Routines
          </h2>
          <button
            type="button"
            className={buttonSecondary}
            disabled={busy || items.length >= MAX_ROUTINE_TEMPLATES}
            onClick={() => requestAction({ kind: "new" })}
          >
            + New routine
          </button>
        </div>

        {listAlert ? (
          <div
            ref={listAlertRef}
            tabIndex={-1}
            role="alert"
            className="flex flex-col gap-2 rounded-lg border-2 border-amber-600 p-3 focus:outline-none"
          >
            <p className="font-medium">{listAlert.text}</p>
            {listAlert.reload ? (
              <button
                type="button"
                className={`${buttonPrimary} self-start`}
                onClick={() => window.location.reload()}
              >
                Reload
              </button>
            ) : null}
          </div>
        ) : null}

        {pendingAction && pendingAction.kind !== "close" ? pendingGuard : null}

        <ul className="flex flex-col gap-2">
          {items.map((item, i) => {
            const key = itemKey(item);
            if (item.status === "invalid") {
              const canResetDefault = isDefaultRoutineKey(item.key);
              const canDelete = !canResetDefault && items.length >= 2;
              const isConfirmingThis = confirming !== null && confirming.key === item.key;
              return (
                <li key={key} className="flex flex-col gap-3 rounded-xl border-2 border-amber-600 p-3">
                  <div className="flex flex-col gap-1">
                    <p className="font-semibold wrap-anywhere">{item.title}</p>
                    <p role="alert" className="text-sm font-medium text-red-700 dark:text-red-400">
                      This routine couldn&apos;t be read.
                    </p>
                  </div>
                  {isConfirmingThis && confirming.kind === "reset" ? (
                    <ConfirmPanel
                      confirmLabel="Reset to default"
                      busy={busy}
                      onCancel={() => setConfirming(null)}
                      onConfirm={() => void confirmReset(item.key, item.revision)}
                    >
                      <p className="font-semibold">Reset {item.title} to default?</p>
                      <p>
                        Restores the built-in title, exercises, sets, targets and rest. Keeps its order and
                        rotation setting.
                      </p>
                    </ConfirmPanel>
                  ) : isConfirmingThis && confirming.kind === "delete" ? (
                    <ConfirmPanel
                      confirmLabel="Delete routine"
                      busy={busy}
                      onCancel={() => setConfirming(null)}
                      onConfirm={() => void confirmDelete(item.key, item.revision)}
                    >
                      <p className="font-semibold">Delete {item.title}?</p>
                      <p>Past workouts stay in History.</p>
                    </ConfirmPanel>
                  ) : isConfirmingThis && confirming.kind === "restore" ? (
                    <ConfirmPanel
                      confirmLabel="Restore defaults"
                      busy={busy}
                      onCancel={() => setConfirming(null)}
                      onConfirm={() => void confirmRestoreDefaults(item.key, item.revision)}
                    >
                      <p className="font-semibold">Restore Workout A &amp; B defaults?</p>
                      <p>Removes this unreadable routine and restores built-in defaults. Past workouts stay in History.</p>
                    </ConfirmPanel>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {canResetDefault ? (
                        <button
                          type="button"
                          className={buttonSecondary}
                          disabled={busy}
                          onClick={() =>
                            setConfirming({ kind: "reset", key: item.key, revision: item.revision, title: item.title })
                          }
                        >
                          Reset to default…
                        </button>
                      ) : canDelete ? (
                        <button
                          type="button"
                          className={buttonSecondary}
                          disabled={busy}
                          onClick={() =>
                            setConfirming({ kind: "delete", key: item.key, revision: item.revision, title: item.title })
                          }
                        >
                          Delete routine…
                        </button>
                      ) : (
                        <button
                          type="button"
                          className={buttonSecondary}
                          disabled={busy}
                          onClick={() =>
                            setConfirming({ kind: "restore", key: item.key, revision: item.revision, title: item.title })
                          }
                        >
                          Restore defaults…
                        </button>
                      )}
                    </div>
                  )}
                </li>
              );
            }

            const { routine } = item;
            const isOpen = editor !== null && !editor.isNew && editor.key === routine.key;
            const slotCount = routine.slots.length;
            return (
              <li
                key={key}
                className={
                  isOpen
                    ? "flex flex-col gap-2 rounded-xl border-2 border-emerald-700 p-3 dark:border-emerald-400"
                    : "flex flex-col gap-2 rounded-xl border border-neutral-300 p-3 dark:border-neutral-700"
                }
              >
                <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                  <span className="font-semibold wrap-anywhere">{routine.title}</span>
                  <span className="text-sm text-neutral-600 dark:text-neutral-400">
                    {routine.in_rotation ? "In rotation" : "Not in rotation"} · {slotCount}{" "}
                    {slotCount === 1 ? "exercise" : "exercises"}
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex gap-2">
                    <button
                      type="button"
                      className={stepButton}
                      aria-label={`Move ${routine.title} up`}
                      disabled={busy || i === 0}
                      onClick={() => requestAction({ kind: "reorder", index: i, by: -1 })}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className={stepButton}
                      aria-label={`Move ${routine.title} down`}
                      disabled={busy || i === items.length - 1}
                      onClick={() => requestAction({ kind: "reorder", index: i, by: 1 })}
                    >
                      ↓
                    </button>
                  </span>
                  <button
                    type="button"
                    className={buttonSecondary}
                    aria-label={`Edit ${routine.title}`}
                    aria-pressed={isOpen}
                    disabled={busy}
                    onClick={() => {
                      if (!isOpen) requestAction({ kind: "open", key: routine.key });
                    }}
                  >
                    {isOpen ? "Editing" : "Edit"}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>

        {missingDefaults.length > 0 ? (
          <div className="flex flex-wrap gap-3">
            {missingDefaults.map((defaultKey) => (
              <button
                key={defaultKey}
                type="button"
                className={buttonQuiet}
                disabled={busy || items.length >= MAX_ROUTINE_TEMPLATES}
                onClick={() => requestAction({ kind: "restoreDefault", key: defaultKey })}
              >
                Restore {DEFAULT_ROUTINES[defaultKey].title}
              </button>
            ))}
          </div>
        ) : null}
      </section>

      {editor ? (
        <section
          aria-labelledby="editor-heading"
          className="flex flex-col gap-4 border-t border-neutral-300 pt-4 dark:border-neutral-700"
        >
          <h2 id="editor-heading" ref={editorHeadingRef} tabIndex={-1} className="text-lg font-semibold focus:outline-none">
            {editor.isNew ? "New routine" : `Edit ${editor.title || editor.key}`}
          </h2>

          <fieldset
            disabled={busy || phase === "changed" || phase === "deleted"}
            className="flex min-w-0 flex-col gap-4"
          >
            <legend className="sr-only">Routine details</legend>

            <label className="flex flex-col gap-1">
              <span className="font-medium">Title</span>
              <input
                className={field}
                value={editor.title}
                maxLength={MAX_TITLE_LENGTH}
                autoComplete="off"
                placeholder="e.g. Workout C"
                onChange={(event) => {
                  const title = event.target.value;
                  mutateEditor((current) => ({ ...current, title }));
                }}
              />
            </label>

            <label className="flex min-h-[44px] cursor-pointer items-center gap-3 self-start">
              <input
                type="checkbox"
                className="size-5 accent-emerald-700"
                checked={editor.inRotation}
                onChange={(event) => {
                  const inRotation = event.target.checked;
                  mutateEditor((current) => ({ ...current, inRotation }));
                }}
              />
              <span className="font-medium">Include in rotation</span>
            </label>

            {editor.slots.length === 0 ? (
              <p className="text-sm text-neutral-600 dark:text-neutral-400">
                No exercises yet. Add the first one below.
              </p>
            ) : (
              <ol className="flex flex-col gap-3">
                {editor.slots.map((slot, index) => (
                  <SlotCard
                    key={slot.uiKey}
                    slot={slot}
                    first={index === 0}
                    last={index === editor.slots.length - 1}
                    locked={busy || phase === "changed" || phase === "deleted"}
                    allRoutineIds={new Set(editor.slots.flatMap((s) => s.exercise_ids))}
                    customs={editorCustoms}
                    userId={userId}
                    onChange={(nextSlot) =>
                      mutateEditor((current) => ({
                        ...current,
                        slots: current.slots.map((existing) =>
                          existing.uiKey === slot.uiKey ? nextSlot : existing,
                        ),
                      }))
                    }
                    onMove={(by) =>
                      mutateEditor((current) => {
                        const target = index + by;
                        if (target < 0 || target >= current.slots.length) return current;
                        const nextSlots = [...current.slots];
                        [nextSlots[index], nextSlots[target]] = [nextSlots[target], nextSlots[index]];
                        return { ...current, slots: nextSlots };
                      })
                    }
                    onRemove={() =>
                      mutateEditor((current) => ({
                        ...current,
                        slots: current.slots.filter((existing) => existing.uiKey !== slot.uiKey),
                      }))
                    }
                  />
                ))}
              </ol>
            )}

            <div className="flex flex-col gap-2">
              <ExercisePicker
                catalogue={LOGGABLE_CATALOGUE}
                customs={editorCustoms}
                label="Add exercise"
                actionLabel="Add exercise"
                onAdd={addSlotExercise}
              />
              {addExerciseError ? (
                <p role="alert" className="font-medium text-red-700 dark:text-red-400">
                  {addExerciseError}
                </p>
              ) : null}
            </div>
          </fieldset>

          {phase === "changed" ? (
            <p role="alert" className="font-medium text-red-700 dark:text-red-400">
              This routine changed elsewhere. Reload.
            </p>
          ) : phase === "deleted" ? (
            <p role="alert" className="font-medium text-red-700 dark:text-red-400">
              This routine was deleted elsewhere. Reload.
            </p>
          ) : editorMessage ? (
            <p role="alert" className="font-medium text-red-700 dark:text-red-400">
              {editorMessage}
            </p>
          ) : null}

          {pendingAction?.kind === "close" ? pendingGuard : null}

          <div className="flex flex-wrap items-center gap-3">
            {phase === "changed" || phase === "deleted" ? (
              <button type="button" className={buttonPrimary} onClick={() => window.location.reload()}>
                Reload
              </button>
            ) : (
              <button type="button" className={buttonPrimary} disabled={busy} onClick={() => void saveEditor()}>
                {phase === "saving" ? "Saving…" : phase === "saved" ? "✓ Saved" : "Save"}
              </button>
            )}
            <button
              type="button"
              className={buttonSecondary}
              disabled={busy}
              onClick={() => requestAction({ kind: "close" })}
            >
              Cancel
            </button>
          </div>

          {!editor.isNew && phase !== "changed" && phase !== "deleted" ? (
            <div className="flex flex-col gap-3 border-t border-neutral-300 pt-3 dark:border-neutral-700">
              {confirming?.kind === "reset" && confirming.key === editor.key ? (
                <ConfirmPanel
                  confirmLabel="Reset to default"
                  busy={busy}
                  onCancel={() => setConfirming(null)}
                  onConfirm={() => void confirmReset(editor.key, editor.revision)}
                >
                  <p className="font-semibold">Reset {editor.title || editor.key} to default?</p>
                  <p>
                    Restores the built-in title, exercises, sets, targets and rest. Keeps its order and rotation
                    setting.
                  </p>
                </ConfirmPanel>
              ) : confirming?.kind === "delete" && confirming.key === editor.key ? (
                <ConfirmPanel
                  confirmLabel="Delete routine"
                  busy={busy}
                  onCancel={() => setConfirming(null)}
                  onConfirm={() => void confirmDelete(editor.key, editor.revision)}
                >
                  <p className="font-semibold">Delete {editor.title || editor.key}?</p>
                  <p>
                    {isDefaultRoutineKey(editor.key)
                      ? `Past workouts stay in History. You can restore ${DEFAULT_ROUTINES[editor.key].title} anytime.`
                      : "Past workouts stay in History."}
                  </p>
                </ConfirmPanel>
              ) : (
                <div className="flex flex-wrap items-center gap-3">
                  {isDefaultRoutineKey(editor.key) ? (
                    <button
                      type="button"
                      className={buttonQuiet}
                      disabled={busy}
                      onClick={() => {
                        setPendingAction(null);
                        setConfirming({
                          kind: "reset",
                          key: editor.key,
                          revision: editor.revision,
                          title: editor.title || editor.key,
                        });
                      }}
                    >
                      Reset to default…
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className={buttonQuiet}
                    disabled={busy || items.length <= 1}
                    onClick={() => {
                      setPendingAction(null);
                      setConfirming({
                        kind: "delete",
                        key: editor.key,
                        revision: editor.revision,
                        title: editor.title || editor.key,
                      });
                    }}
                  >
                    Delete routine…
                  </button>
                  {items.length <= 1 ? (
                    <span className="text-sm text-neutral-600 dark:text-neutral-400">
                      Keep at least one routine.
                    </span>
                  ) : null}
                </div>
              )}
            </div>
          ) : null}
        </section>
      ) : (
        <NavLink href="/" className={`${buttonQuiet} self-start`} pendingLabel="Opening Home…">
          ← Home
        </NavLink>
      )}
    </div>
  );
}

function SlotCard({
  slot,
  first,
  last,
  locked,
  allRoutineIds,
  customs,
  userId,
  onChange,
  onMove,
  onRemove,
}: {
  slot: EditorSlot;
  first: boolean;
  last: boolean;
  locked: boolean;
  allRoutineIds: ReadonlySet<string>;
  customs: readonly ExerciseDefinition[];
  userId: string;
  onChange: (next: EditorSlot) => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
}) {
  const [pickingVariant, setPickingVariant] = useState(false);
  const [variantError, setVariantError] = useState<string | null>(null);
  const cardId = useId();

  const primaryId = slot.exercise_ids[0];
  const primaryDef = slotDefinition(slot, primaryId);
  const primaryMetric = primaryDef?.metric_type ?? "weight_reps";
  const displayName = slot.exercise_ids
    .map((id) => slotDefinition(slot, id)?.label ?? id)
    .join(" / ");
  const mode = slotTargetMode(slot);

  function addVariant(exercise: ExerciseDefinition) {
    if (allRoutineIds.has(exercise.id)) {
      setVariantError(`${exercise.label} is already in this routine.`);
      return;
    }
    if (slot.exercise_ids.length >= MAX_SLOT_VARIANTS) {
      setVariantError(`At most ${MAX_SLOT_VARIANTS} variants per slot.`);
      return;
    }
    setVariantError(null);
    setPickingVariant(false);
    const nextIds = [...slot.exercise_ids, exercise.id] as [string, ...string[]];
    const nextCustoms = catalogueDefinition(exercise.id)
      ? slot.custom_exercises
      : { ...slot.custom_exercises, [exercise.id]: exercise };
    const nextSlotDraft: EditorSlot = {
      ...slot,
      exercise_ids: nextIds,
      custom_exercises: nextCustoms,
    };
    const nextMode = slotTargetMode(nextSlotDraft);
    const nextRest = slot.restEdited
      ? {
          restSec: slot.restSec,
          hasDifferingPhoneRests: slot.hasDifferingPhoneRests,
          phoneNotes: slot.phoneNotes,
        }
      : editorSlotRest(
          {
            slot: slot.slot,
            kind: slot.kind,
            exercise_ids: nextIds,
            custom_exercises: nextCustoms,
            sets: slot.sets,
            target: null,
            rest_sec: slot.baseRestSec,
          },
          readRestDefaults(userId),
        );
    onChange({
      ...nextSlotDraft,
      targetMin: nextMode === "mixed" ? "" : slot.targetMin,
      targetMax: nextMode === "mixed" ? "" : slot.targetMax,
      restSec: nextRest.restSec,
      hasDifferingPhoneRests: nextRest.hasDifferingPhoneRests,
      phoneNotes: nextRest.phoneNotes,
    });
  }

  function removeVariant(id: string) {
    if (slot.exercise_ids.length <= 1) return;
    const nextIds = slot.exercise_ids.filter((existing) => existing !== id) as [string, ...string[]];
    const nextCustoms = { ...slot.custom_exercises };
    delete nextCustoms[id];
    const remainingSingle = nextIds.length === 1;
    const nextRest = slot.restEdited
      ? {
          restSec: slot.restSec,
          hasDifferingPhoneRests: remainingSingle ? false : slot.hasDifferingPhoneRests,
          phoneNotes: remainingSingle ? [] : slot.phoneNotes.filter((note) => note.id !== id),
        }
      : editorSlotRest(
          {
            slot: slot.slot,
            kind: slot.kind,
            exercise_ids: nextIds,
            custom_exercises: nextCustoms,
            sets: slot.sets,
            target: null,
            rest_sec: slot.baseRestSec,
          },
          readRestDefaults(userId),
        );
    onChange({
      ...slot,
      exercise_ids: nextIds,
      custom_exercises: nextCustoms,
      choiceLabel: remainingSingle ? "" : slot.choiceLabel,
      askFirst: remainingSingle ? false : slot.askFirst,
      restSec: nextRest.restSec,
      hasDifferingPhoneRests: nextRest.hasDifferingPhoneRests,
      phoneNotes: nextRest.phoneNotes,
    });
  }

  return (
    <li
      aria-labelledby={`${cardId}-title`}
      className="flex flex-col gap-3 rounded-xl border border-neutral-300 p-3 dark:border-neutral-700"
    >
      <div className="flex items-start justify-between gap-2">
        <h3 id={`${cardId}-title`} className="min-w-0 text-base font-semibold leading-tight wrap-anywhere">
          {displayName}
        </h3>
        <ExerciseIcon name={exerciseIcon(primaryId, primaryMetric)} />
      </div>

      {/* Sets & Rest */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div role="group" aria-label={`Sets for ${displayName}`} className="flex items-center gap-2">
          <span className="text-sm font-medium">Sets</span>
          <button
            type="button"
            className={stepButton}
            aria-label={`Fewer sets for ${displayName}`}
            disabled={locked || slot.sets <= 1}
            onClick={() => onChange({ ...slot, sets: Math.max(1, slot.sets - 1) })}
          >
            −
          </button>
          <span className="min-w-6 text-center font-semibold tabular-nums">{slot.sets}</span>
          <button
            type="button"
            className={stepButton}
            aria-label={`More sets for ${displayName}`}
            disabled={locked || slot.sets >= MAX_SLOT_SETS}
            onClick={() => onChange({ ...slot, sets: Math.min(MAX_SLOT_SETS, slot.sets + 1) })}
          >
            +
          </button>
        </div>

        <div role="group" aria-label={`Rest for ${displayName}`} className="flex items-center gap-2">
          <span className="text-sm font-medium">
            Rest <span className="font-semibold tabular-nums">{formatClock(slot.restSec)}</span>
          </span>
          <button
            type="button"
            className={restButton}
            aria-label={`Rest for ${displayName}: ${REST_STEP_SEC} seconds less`}
            disabled={locked || slot.restSec <= MIN_REST_SEC}
            onClick={() =>
              onChange({
                ...slot,
                restSec: Math.max(MIN_REST_SEC, slot.restSec - REST_STEP_SEC),
                restEdited: true,
              })
            }
          >
            −{REST_STEP_SEC} s
          </button>
          <button
            type="button"
            className={restButton}
            aria-label={`Rest for ${displayName}: ${REST_STEP_SEC} seconds more`}
            disabled={locked || slot.restSec >= MAX_REST_SEC}
            onClick={() =>
              onChange({
                ...slot,
                restSec: Math.min(MAX_REST_SEC, slot.restSec + REST_STEP_SEC),
                restEdited: true,
              })
            }
          >
            +{REST_STEP_SEC} s
          </button>
        </div>
      </div>

      {slot.hasDifferingPhoneRests && !slot.restEdited && slot.phoneNotes.length > 0 ? (
        <p className="text-sm text-neutral-600 dark:text-neutral-400">
          Phone rest:{" "}
          {slot.phoneNotes.map((note) => `${note.label} ${formatClock(note.restSec)}`).join(", ")}
        </p>
      ) : null}

      {/* Target */}
      {mode === "mixed" ? (
        <p className="text-sm text-neutral-600 dark:text-neutral-400">
          Target unavailable when variants use different units.
        </p>
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium">Target min</span>
            <input
              className={numField}
              inputMode="numeric"
              autoComplete="off"
              aria-label={`Target min ${mode} for ${displayName}`}
              placeholder="–"
              value={slot.targetMin}
              onChange={(event) => onChange({ ...slot, targetMin: event.target.value })}
            />
          </label>
          <span aria-hidden="true" className="pb-2.5 text-neutral-600 dark:text-neutral-400">
            –
          </span>
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium">Target max</span>
            <input
              className={numField}
              inputMode="numeric"
              autoComplete="off"
              aria-label={`Target max ${mode} for ${displayName}`}
              placeholder="–"
              value={slot.targetMax}
              onChange={(event) => onChange({ ...slot, targetMax: event.target.value })}
            />
          </label>
          <span className="pb-2.5 text-sm text-neutral-600 dark:text-neutral-400">
            {mode === "seconds" ? "s" : "reps"}
          </span>
        </div>
      )}

      {/* Kind */}
      <div role="group" aria-label={`Slot type for ${displayName}`} className="flex flex-wrap gap-2">
        {SLOT_KINDS.map((option) => (
          <button
            key={option.value}
            type="button"
            className={toggleButton}
            aria-pressed={slot.kind === option.value}
            disabled={locked}
            onClick={() => onChange({ ...slot, kind: option.value })}
          >
            {option.label}
          </button>
        ))}
      </div>

      {/* Variants & Choice settings */}
      <div className="flex flex-col gap-2 border-t border-neutral-200 pt-2 dark:border-neutral-800">
        {slot.exercise_ids.length > 1 ? (
          <>
            <ul className="flex flex-col gap-1">
              {slot.exercise_ids.map((id) => {
                const label = slotDefinition(slot, id)?.label ?? id;
                return (
                  <li key={id} className="flex items-center justify-between gap-2">
                    <span className="min-w-0 text-sm wrap-anywhere">{label}</span>
                    <button
                      type="button"
                      className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-lg text-red-700 hover:bg-red-50 focus-visible:outline-3 focus-visible:outline-red-500 disabled:opacity-40 dark:text-red-400 dark:hover:bg-red-950"
                      aria-label={`Remove variant ${label}`}
                      disabled={locked}
                      onClick={() => removeVariant(id)}
                    >
                      ×
                    </button>
                  </li>
                );
              })}
            </ul>
            <label className="flex flex-col gap-1">
              <span className="text-sm font-medium">Choice label</span>
              <input
                className={field}
                value={slot.choiceLabel}
                maxLength={MAX_CHOICE_LABEL_LENGTH}
                autoComplete="off"
                placeholder="e.g. Dip"
                aria-label={`Choice label for ${displayName}`}
                onChange={(event) => onChange({ ...slot, choiceLabel: event.target.value })}
              />
            </label>
            <label className="flex min-h-[44px] cursor-pointer items-center gap-3 self-start">
              <input
                type="checkbox"
                className="size-5 accent-emerald-700"
                checked={slot.askFirst}
                onChange={(event) => onChange({ ...slot, askFirst: event.target.checked })}
              />
              <span className="text-sm font-medium">Ask before first session</span>
            </label>
          </>
        ) : null}

        {slot.exercise_ids.length < MAX_SLOT_VARIANTS ? (
          pickingVariant ? (
            <div className="flex flex-col gap-2">
              <ExercisePicker
                catalogue={LOGGABLE_CATALOGUE}
                customs={customs}
                label="Add a variant"
                actionLabel="Add variant"
                onAdd={addVariant}
              />
              {variantError ? (
                <p role="alert" className="text-sm font-medium text-red-700 dark:text-red-400">
                  {variantError}
                </p>
              ) : null}
              <button
                type="button"
                className={`${buttonQuiet} self-start`}
                onClick={() => {
                  setPickingVariant(false);
                  setVariantError(null);
                }}
              >
                Close variant picker
              </button>
            </div>
          ) : (
            <button
              type="button"
              className={`${buttonQuiet} self-start`}
              disabled={locked}
              onClick={() => {
                setVariantError(null);
                setPickingVariant(true);
              }}
            >
              + Add variant
            </button>
          )
        ) : null}
      </div>

      {/* Move & remove slot (matching ExerciseCard's bottom control bar) */}
      <div className="flex items-center justify-between gap-2 border-t border-neutral-200 pt-2 dark:border-neutral-800">
        <span className="flex gap-2">
          <button
            type="button"
            className={stepButton}
            aria-label={`Move ${displayName} up`}
            disabled={locked || first}
            onClick={() => onMove(-1)}
          >
            ↑
          </button>
          <button
            type="button"
            className={stepButton}
            aria-label={`Move ${displayName} down`}
            disabled={locked || last}
            onClick={() => onMove(1)}
          >
            ↓
          </button>
        </span>
        <button
          type="button"
          className={trashButton}
          aria-label={`Remove ${displayName}`}
          disabled={locked}
          onClick={onRemove}
        >
          <TrashIcon />
        </button>
      </div>
    </li>
  );
}
