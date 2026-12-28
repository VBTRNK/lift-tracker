"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  deleteRoutineTemplate,
  reorderRoutines,
  saveRoutineTemplate,
} from "@/app/actions/routines";
import { ExerciseIcon } from "@/components/exercise-icon";
import { Icon } from "@/components/icon";
import { trashButton } from "@/components/logger/exercise-card";
import { ExercisePicker } from "@/components/logger/exercise-picker";
import {
  clearLeaveCheck,
  registerLeaveCheck,
  UnsavedChangesDialog,
  useMayMove,
  type LeaveCheck,
  type LeaveTarget,
} from "@/components/move-guard";
import { NavLink } from "@/components/nav-link";
import { selectOnEntry } from "@/components/select-on-entry";
import { useSession } from "@/components/session-gate";
import {
  buttonQuiet,
  errorText,
  field,
  iconButton,
  numberField,
  stepButton,
  switchButton,
  switchGroup,
} from "@/components/styles";
import { ConfirmPanel, useIsClient } from "@/components/ui";
import { exerciseIcon } from "@/domain/exercise-icons";
import {
  catalogueDefinition,
  LOGGABLE_CATALOGUE,
  mergeCustomExercises,
  type ExerciseDefinition,
} from "@/domain/exercises";
import { formatClock } from "@/domain/format";
import {
  buildRoutineFromEditor,
  editorSlotSummary,
  itemKey,
  newEditorState,
  openEditorFor,
  rotationPosition,
  routineErrorSummary,
  slotTargetMode,
  swapRotationNeighbor,
  type EditorSlot,
  type EditorState,
  type RoutineEditorProblem,
} from "@/domain/routine-editor";
import {
  DEFAULT_REST_SEC,
  DEFAULT_ROUTINES,
  editorSlotRest,
  isDefaultRoutineKey,
  MAX_REST_SEC,
  MIN_REST_SEC,
  nextSlotKey,
  REST_STEP_SEC,
  restIdsToClearOnReset,
  restIdsToClearOnSave,
  slotExerciseDefinition,
  type Routine,
  type RoutineSlot,
} from "@/domain/routines";
import { MAX_TITLE_LENGTH } from "@/domain/validate";
import {
  MAX_CHOICE_LABEL_LENGTH,
  MAX_ROUTINE_SLOTS,
  MAX_SLOT_SETS,
  MAX_SLOT_VARIANTS,
} from "@/domain/validate-routine";
import { clearRestDefaults, readRestDefaults } from "@/lib/draft-storage";
import type { RoutineReadItem } from "@/lib/routines";

const SLOT_KINDS: readonly { value: RoutineSlot["kind"]; label: string }[] = [
  { value: "main", label: "Main" },
  { value: "finisher", label: "Finisher" },
  { value: "optional", label: "Optional" },
];

const targetInput = `${numberField} w-16`;
const toolIconButton = `${iconButton} w-[50px]`;

interface Props {
  mode: "new" | "edit";
  routineKey?: string;
  userId: string;
  initialItems: RoutineReadItem[];
  customs: ExerciseDefinition[];
}

type EditorPhase = "editing" | "saving" | "saved" | "changed" | "deleted";

function slotDisplayName(slot: Pick<EditorSlot, "exercise_ids" | "custom_exercises">): string {
  return slot.exercise_ids.map((id) => slotExerciseDefinition(slot, id)?.label ?? id).join(" / ");
}

/** Single-routine editor on `/routines?key=` (#33, #85 S5b, Proposal 5a–5d, E1–E3). */
export function RoutineEditor(props: Props) {
  if (!useIsClient()) {
    return (
      <div className="flex flex-col">
        <header className="flex min-h-[62px] items-center gap-1.5 border-b-3 border-ink">
          <NavLink
            href="/settings"
            ariaLabel="Back"
            pendingLabel="Opening Settings…"
            className={`${iconButton} -ml-2.5`}
            icon={<Icon name="back" className="size-[26px]" strokeWidth={2.2} />}
          />
          <h1 className="min-w-0 flex-1 text-subtitle font-extrabold tracking-[-0.01em]">
            {props.mode === "new" ? "New routine" : "Routine"}
          </h1>
        </header>
        <p className="py-4 text-meta text-muted">Opening routine…</p>
      </div>
    );
  }
  return <EditorShell {...props} />;
}

function EditorShell({ mode, routineKey, userId, initialItems, customs }: Props) {
  const router = useRouter();
  const session = useSession();
  const mayMove = useMayMove();

  const [items, setItems] = useState<RoutineReadItem[]>(initialItems);
  const [editor, setEditor] = useState<EditorState>(() => {
    if (mode === "new") return newEditorState(initialItems);
    const target = initialItems.find((item) => item.status === "ok" && item.routine.key === routineKey);
    if (target && target.status === "ok") return openEditorFor(target, readRestDefaults(userId));
    return newEditorState(initialItems);
  });
  const [renaming, setRenaming] = useState(mode === "new");
  const [openSlotKey, setOpenSlotKey] = useState<string | null>(null);
  const [addingExercise, setAddingExercise] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [phase, setPhase] = useState<EditorPhase>("editing");
  const [listBusy, setListBusy] = useState(false);
  const [reorderAlert, setReorderAlert] = useState<{ text: string; reload?: boolean } | null>(null);
  const [editorMessage, setEditorMessage] = useState<string | null>(null);
  const [addExerciseError, setAddExerciseError] = useState<string | null>(null);
  const [pendingLeave, setPendingLeave] = useState<{
    target: LeaveTarget;
    trigger: HTMLElement | null;
  } | null>(null);
  const [confirming, setConfirming] = useState<null | "reset" | "delete">(null);

  const mounted = useRef(false);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const dirtyRef = useRef(editor.dirty);
  const phaseRef = useRef(phase);
  const leaveCheckRef = useRef<LeaveCheck>((target) => {
    if (!dirtyRef.current || phaseRef.current !== "editing") return true;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setPendingLeave({ target: target ?? "/settings", trigger });
    return false;
  });

  useEffect(() => {
    dirtyRef.current = editor.dirty;
    phaseRef.current = phase;
  });

  useEffect(() => {
    mounted.current = true;
    const unregister = registerLeaveCheck(leaveCheckRef.current);
    return () => {
      mounted.current = false;
      unregister();
    };
  }, []);

  const editorCustoms = useMemo(() => {
    const fromSlots = editor.slots.flatMap((slot) => Object.values(slot.custom_exercises));
    return mergeCustomExercises(customs, fromSlots);
  }, [customs, editor.slots]);

  const problems = useMemo<readonly RoutineEditorProblem[]>(() => {
    if (!attempted) return [];
    const built = buildRoutineFromEditor(editor);
    return built.ok ? [] : built.problems;
  }, [attempted, editor]);
  const titleProblem = problems.find((p) => p.field === "title") ?? null;
  const problemsBySlot = useMemo(() => {
    const map = new Map<string, RoutineEditorProblem[]>();
    for (const problem of problems) {
      if (problem.slotKey === null) continue;
      const list = map.get(problem.slotKey) ?? [];
      list.push(problem);
      map.set(problem.slotKey, list);
    }
    return map;
  }, [problems]);

  const savedItem = useMemo(
    () =>
      editor.isNew
        ? null
        : (items.find(
            (item): item is Extract<RoutineReadItem, { status: "ok" }> =>
              item.status === "ok" && item.routine.key === editor.key,
          ) ?? null),
    [editor.isNew, editor.key, items],
  );

  const rot = useMemo(
    () =>
      savedItem && savedItem.routine.in_rotation ? rotationPosition(items, editor.key) : null,
    [editor.key, items, savedItem],
  );

  const busy = listBusy || phase === "saving" || phase === "saved";
  const conflict = phase === "changed" || phase === "deleted" || reorderAlert?.reload === true;
  const locked = busy || conflict;

  function mutateEditor(update: (current: EditorState) => EditorState) {
    setEditorMessage(null);
    setReorderAlert(null);
    setAddExerciseError(null);
    setPendingLeave(null);
    setEditor((current) => ({ ...update(current), dirty: true }));
  }

  function leaveWithoutAsking(href: string) {
    dirtyRef.current = false;
    clearLeaveCheck(leaveCheckRef.current);
    setPhase("saved");
    if (mayMove()) router.replace(href);
  }

  async function performReorder(by: -1 | 1) {
    if (locked || !rot) return;
    const reordered = swapRotationNeighbor(items, editor.key, by);
    if (!reordered) return;
    const payload = reordered.map((item, pos) => ({
      key: itemKey(item),
      revision: item.revision,
      position: pos,
    }));

    setListBusy(true);
    setReorderAlert(null);
    setEditorMessage(null);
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
        const matched = updated.find((item) => item.status === "ok" && item.routine.key === editor.key);
        if (matched && matched.status === "ok") {
          setEditor((current) => ({
            ...current,
            position: matched.routine.position,
            revision: matched.revision,
          }));
        }
        return;
      }
      case "changed":
        setReorderAlert({ text: "Routines changed elsewhere. Reload.", reload: true });
        return;
      case "denied":
        session.end();
        return;
      default:
        setReorderAlert({ text: "Order not confirmed." });
        return;
    }
  }

  function requestReorder(by: -1 | 1) {
    if (locked || !rot) return;
    if (by === -1 && rot.prevItemIndex === null) return;
    if (by === 1 && rot.nextItemIndex === null) return;
    if (editor.dirty) {
      const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setPendingLeave({
        trigger,
        target: () => {
          if (savedItem) {
            dirtyRef.current = false;
            setEditor(openEditorFor(savedItem, readRestDefaults(userId)));
            setRenaming(false);
            setAttempted(false);
            setEditorMessage(null);
          }
          void performReorder(by);
        },
      });
      return;
    }
    void performReorder(by);
  }

  async function saveEditor() {
    if (locked) return;
    setAttempted(true);
    const built = buildRoutineFromEditor(editor);
    if (!built.ok) {
      setEditorMessage(routineErrorSummary(built.problems));
      const hasTitleProblem = built.problems.some((p) => p.field === "title");
      const firstSlotProblem = built.problems.find((p) => p.slotKey !== null);
      const hasSlotsProblem = built.problems.some((p) => p.field === "slots");
      if (hasTitleProblem) {
        setRenaming(true);
        window.setTimeout(() => {
          titleInputRef.current?.scrollIntoView({ block: "center" });
          titleInputRef.current?.focus();
        }, 0);
      } else if (firstSlotProblem && firstSlotProblem.slotKey !== null) {
        const targetId = `slot-${firstSlotProblem.slotKey}-${firstSlotProblem.field}`;
        setOpenSlotKey(firstSlotProblem.slotKey);
        window.setTimeout(() => {
          const el = document.getElementById(targetId);
          el?.scrollIntoView({ block: "center" });
          el?.focus();
        }, 0);
      } else if (hasSlotsProblem) {
        setAddingExercise(true);
      }
      return;
    }

    setEditorMessage(null);
    setReorderAlert(null);
    setConfirming(null);
    setPendingLeave(null);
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
        leaveWithoutAsking("/");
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

  async function confirmReset() {
    if (editor.isNew || !isDefaultRoutineKey(editor.key) || locked) return;
    const fallback = DEFAULT_ROUTINES[editor.key];
    const resetRoutine: Routine = {
      ...fallback,
      position: savedItem ? savedItem.routine.position : editor.position,
      in_rotation: savedItem ? savedItem.routine.in_rotation : editor.inRotation,
    };
    setListBusy(true);
    setReorderAlert(null);
    setEditorMessage(null);
    setConfirming(null);

    let result: Awaited<ReturnType<typeof saveRoutineTemplate>> | undefined;
    try {
      result = await saveRoutineTemplate(editor.key, editor.revision, resetRoutine, session.id);
    } catch {
      result = { status: "error" };
    }
    if (!mounted.current) return;
    setListBusy(false);

    switch (result?.status) {
      case "saved":
        clearRestDefaults(userId, restIdsToClearOnReset(resetRoutine));
        leaveWithoutAsking("/");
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
      default:
        setEditorMessage("Reset not confirmed. Try again.");
        return;
    }
  }

  async function confirmDelete() {
    if (editor.isNew || locked) return;
    setListBusy(true);
    setReorderAlert(null);
    setEditorMessage(null);
    setConfirming(null);

    let result: Awaited<ReturnType<typeof deleteRoutineTemplate>> | undefined;
    try {
      result = await deleteRoutineTemplate(editor.key, editor.revision, session.id);
    } catch {
      result = { status: "error" };
    }
    if (!mounted.current) return;
    setListBusy(false);

    switch (result?.status) {
      case "deleted":
        leaveWithoutAsking("/");
        return;
      case "last_routine":
        setEditorMessage("Keep at least one routine.");
        return;
      case "changed":
        setPhase("changed");
        return;
      case "denied":
        session.end();
        return;
      default:
        setEditorMessage("Delete not confirmed. Try again.");
        return;
    }
  }

  function addSlotExercise(exercise: ExerciseDefinition) {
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
    const uiKey = crypto.randomUUID();
    mutateEditor((current) => ({
      ...current,
      slots: [
        ...current.slots,
        {
          uiKey,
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
    setAddingExercise(false);
    setOpenSlotKey(uiKey);
  }

  function handleDiscardPendingLeave() {
    const pending = pendingLeave;
    setPendingLeave(null);
    if (!pending) return;
    if (typeof pending.target === "string") {
      dirtyRef.current = false;
      clearLeaveCheck(leaveCheckRef.current);
      if (mayMove()) router.push(pending.target);
    } else {
      pending.target();
    }
  }

  const topAlert =
    phase === "changed"
      ? "This routine changed elsewhere. Reload."
      : phase === "deleted"
        ? "This routine was deleted elsewhere. Reload."
        : reorderAlert
          ? reorderAlert.text
          : editorMessage;

  const showTitleInput = renaming || editor.isNew || titleProblem !== null;
  const showRotationArrows = rot !== null && editor.inRotation;

  return (
    <div className="flex flex-col">
      {/* Sticky header: ←, editable title with pen, and Save always in view (5b, E1, E2). */}
      <div className="sticky top-0 z-10 -mx-4 bg-paper px-4">
        <header className="flex min-h-[62px] items-center gap-1.5">
          <NavLink
            href="/settings"
            ariaLabel="Back"
            pendingLabel="Opening Settings…"
            className={`${iconButton} -ml-2.5`}
            icon={<Icon name="back" className="size-[26px]" strokeWidth={2.2} />}
          />
          {showTitleInput ? (
            <>
              <h1 className="sr-only">
                {editor.isNew ? "New routine" : editor.title || "Routine"}
              </h1>
              <input
                ref={titleInputRef}
                aria-label="Title"
                className={`${field} min-w-0 flex-1 text-subtitle font-extrabold`}
                value={editor.title}
                maxLength={MAX_TITLE_LENGTH}
                autoComplete="off"
                placeholder={editor.isNew ? "Routine name" : "Title"}
                disabled={locked}
                aria-invalid={titleProblem ? true : undefined}
                onChange={(event) => {
                  const title = event.target.value;
                  mutateEditor((current) => ({ ...current, title }));
                }}
                onKeyDown={(event) => {
                  if ((event.key === "Enter" || event.key === "Escape") && !editor.isNew && editor.title.trim() !== "") {
                    setRenaming(false);
                  }
                }}
                onBlur={() => {
                  if (!editor.isNew && editor.title.trim() !== "") setRenaming(false);
                }}
              />
            </>
          ) : (
            <h1 className="min-w-0 flex-1 text-subtitle font-extrabold tracking-[-0.01em]">
              <button
                type="button"
                disabled={locked}
                onClick={() => {
                  setRenaming(true);
                  window.setTimeout(() => titleInputRef.current?.focus(), 0);
                }}
                className="flex min-h-[44px] max-w-full items-center text-left tracking-inherit disabled:opacity-60"
              >
                <span className="truncate">{editor.title}</span>
                <span
                  role="img"
                  aria-label="Rename"
                  className="flex size-11 shrink-0 items-center justify-center text-muted"
                >
                  <Icon name="pen" className="size-5" />
                </span>
              </button>
            </h1>
          )}
          {conflict ? (
            <button
              type="button"
              className="on-dark inline-flex min-h-[44px] min-w-[84px] shrink-0 items-center justify-center bg-now px-3 text-control font-bold text-on-now"
              onClick={() => window.location.reload()}
            >
              Reload
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => void saveEditor()}
              className={`inline-flex min-h-[44px] min-w-[84px] shrink-0 items-center justify-center px-3 text-control font-bold disabled:opacity-60 ${
                editor.dirty ? "on-dark bg-now text-on-now" : "bg-fill text-ink"
              }`}
            >
              {phase === "saving" ? "Saving…" : phase === "saved" ? "Saved" : "Save"}
            </button>
          )}
        </header>
        {topAlert ? (
          <p role="alert" className="pt-0.5 pb-3.5 pl-10 font-semibold text-now-text">
            {topAlert}
          </p>
        ) : null}
        <div className="h-[3px] bg-ink" />
      </div>

      {/* Rotation row (E3): arrows store order immediately; switch waits for Save. */}
      <div className="flex min-h-[54px] items-center">
        <span className="min-w-0 flex-1">
          {showRotationArrows ? (
            <>
              Rotation, <strong className="font-bold tabular-nums">{rot.index + 1} of {rot.total}</strong>
            </>
          ) : editor.inRotation ? (
            "In rotation"
          ) : (
            "Not in rotation"
          )}
        </span>
        {showRotationArrows ? (
          <>
            <button
              type="button"
              className={iconButton}
              aria-label="Earlier in the rotation"
              aria-disabled={locked || rot.prevItemIndex === null}
              onClick={() => requestReorder(-1)}
            >
              <Icon name="up" />
            </button>
            <button
              type="button"
              className={iconButton}
              aria-label="Later in the rotation"
              aria-disabled={locked || rot.nextItemIndex === null}
              onClick={() => requestReorder(1)}
            >
              <Icon name="down" />
            </button>
          </>
        ) : null}
        <button
          type="button"
          role="switch"
          aria-checked={editor.inRotation}
          aria-label="In the rotation"
          disabled={locked}
          onClick={() => mutateEditor((current) => ({ ...current, inRotation: !current.inRotation }))}
          className="-mr-2 flex h-11 w-[62px] shrink-0 items-center justify-center disabled:opacity-60"
        >
          <span
            aria-hidden="true"
            className={`flex h-7 w-[46px] items-center p-1 ${
              editor.inRotation ? "justify-end bg-ink" : "justify-start bg-fill"
            }`}
          >
            <span className={`size-5 ${editor.inRotation ? "bg-paper" : "bg-muted"}`} />
          </span>
        </button>
      </div>

      {/* Exercises list: one open at a time (5a, 5c, 5d, E2). */}
      {editor.slots.length > 0 ? (
        <ol className="flex flex-col">
          {editor.slots.map((slot, index) => {
            const isOpen = openSlotKey === slot.uiKey;
            const prevWasOpen = index > 0 && openSlotKey === editor.slots[index - 1].uiKey;
            const slotProblems = problemsBySlot.get(slot.uiKey) ?? [];
            const name = slotDisplayName(slot);

            if (!isOpen) {
              return (
                <li key={slot.uiKey}>
                  <button
                    type="button"
                    aria-expanded="false"
                    onClick={() => setOpenSlotKey(slot.uiKey)}
                    className={`grid min-h-[46px] w-full grid-cols-[5rem_minmax(0,1fr)_auto] items-center py-2 text-left ${
                      prevWasOpen ? "" : "border-t border-line"
                    }`}
                  >
                    <span className="pr-2 text-meta font-semibold">{editorSlotSummary(slot)}</span>
                    <span className="min-w-0 wrap-anywhere">{name}</span>
                    <span className="flex items-center gap-2 pl-2 text-meta whitespace-nowrap text-muted tabular-nums">
                      {slotProblems.length > 0 ? (
                        <span
                          role="img"
                          aria-label="Something is missing"
                          className="flex size-[26px] shrink-0 items-center justify-center bg-now font-extrabold text-on-now"
                        >
                          !
                        </span>
                      ) : null}
                      {formatClock(slot.restSec)}
                      <Icon name="open" className="-mr-1 size-5" strokeWidth={2.4} />
                    </span>
                  </button>
                </li>
              );
            }

            return (
              <OpenSlotPanel
                key={slot.uiKey}
                slot={slot}
                first={index === 0}
                last={index === editor.slots.length - 1}
                locked={locked}
                allRoutineIds={new Set(editor.slots.flatMap((s) => s.exercise_ids))}
                customs={editorCustoms}
                userId={userId}
                problems={slotProblems}
                onClose={() => setOpenSlotKey(null)}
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
                onRemove={() => {
                  setOpenSlotKey(null);
                  mutateEditor((current) => ({
                    ...current,
                    slots: current.slots.filter((existing) => existing.uiKey !== slot.uiKey),
                  }));
                }}
              />
            );
          })}
        </ol>
      ) : null}

      {/* + Exercise row */}
      <div className="flex flex-col">
        <button
          type="button"
          disabled={locked}
          aria-expanded={addingExercise}
          onClick={() => {
            setAddingExercise((open) => !open);
            setAddExerciseError(null);
          }}
          className={`grid min-h-[50px] w-full grid-cols-[5rem_minmax(0,1fr)_auto] items-center text-left disabled:opacity-60 ${
            editor.slots.length > 0 && openSlotKey === editor.slots[editor.slots.length - 1].uiKey
              ? ""
              : "border-t border-line"
          }`}
        >
          <span className="font-bold" aria-hidden="true">
            +
          </span>
          <span>Exercise</span>
        </button>
        {addingExercise ? (
          <div className="flex flex-col gap-2 border-t border-line py-3">
            <ExercisePicker
              catalogue={LOGGABLE_CATALOGUE}
              customs={editorCustoms}
              label="Add exercise"
              actionLabel="Add exercise"
              onAdd={addSlotExercise}
            />
            {addExerciseError ? (
              <p role="alert" className={errorText}>
                {addExerciseError}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Reset to default & Delete routine (existing routines only). */}
      {!editor.isNew && !conflict ? (
        <div className={`mt-4 flex flex-col ${confirming ? "pb-3" : "border-t-3 border-ink"}`}>
          {confirming === "reset" ? (
            <ConfirmPanel
              confirmLabel="Reset to default"
              busy={busy}
              onCancel={() => setConfirming(null)}
              onConfirm={() => void confirmReset()}
            >
              <p>Reset {editor.title || editor.key} to default?</p>
              <p>
                Restores the built-in title, exercises, sets, targets and rest. Keeps its order and
                rotation setting.
              </p>
            </ConfirmPanel>
          ) : confirming === "delete" ? (
            <ConfirmPanel
              confirmLabel="Delete routine"
              busy={busy}
              onCancel={() => setConfirming(null)}
              onConfirm={() => void confirmDelete()}
            >
              <p>Delete {editor.title || editor.key}?</p>
              <p>
                {isDefaultRoutineKey(editor.key)
                  ? `Past workouts stay in History. You can restore ${DEFAULT_ROUTINES[editor.key].title} anytime.`
                  : "Past workouts stay in History."}
              </p>
            </ConfirmPanel>
          ) : (
            <>
              {isDefaultRoutineKey(editor.key) ? (
                <button
                  type="button"
                  disabled={locked}
                  onClick={() => {
                    setPendingLeave(null);
                    setConfirming("reset");
                  }}
                  className="min-h-[54px] w-full border-b border-line pl-20 text-left disabled:text-muted disabled:opacity-60"
                >
                  Reset to default…
                </button>
              ) : null}
              <button
                type="button"
                disabled={locked || items.length <= 1}
                onClick={() => {
                  setPendingLeave(null);
                  setConfirming("delete");
                }}
                className="min-h-[54px] w-full border-b border-line pl-20 text-left disabled:text-muted disabled:opacity-60"
              >
                Delete routine…
              </button>
              {items.length <= 1 ? (
                <p className="pt-2 pl-20 text-meta text-muted">Keep at least one routine.</p>
              ) : null}
            </>
          )}
        </div>
      ) : null}

      {pendingLeave ? (
        <UnsavedChangesDialog
          onKeep={() => {
            const trigger = pendingLeave.trigger;
            setPendingLeave(null);
            if (trigger?.isConnected) trigger.focus({ preventScroll: true });
          }}
          onDiscard={handleDiscardPendingLeave}
        />
      ) : null}
    </div>
  );
}

function OpenSlotPanel({
  slot,
  first,
  last,
  locked,
  allRoutineIds,
  customs,
  userId,
  problems,
  onClose,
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
  problems: readonly RoutineEditorProblem[];
  onClose: () => void;
  onChange: (next: EditorSlot) => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
}) {
  const [pickingVariant, setPickingVariant] = useState(false);
  const [variantError, setVariantError] = useState<string | null>(null);
  const headingId = useId();
  const upRef = useRef<HTMLButtonElement>(null);
  const downRef = useRef<HTMLButtonElement>(null);
  const pressedMove = useRef<{ button: HTMLButtonElement; top: number } | null>(null);

  useLayoutEffect(() => {
    if (!pressedMove.current) return;
    const { button, top } = pressedMove.current;
    pressedMove.current = null;
    window.scrollBy({ top: button.getBoundingClientRect().top - top, behavior: "instant" });
    const inactive = button.getAttribute("aria-disabled") === "true" || button.disabled;
    const target = !inactive ? button : button === upRef.current ? downRef.current : upRef.current;
    target?.focus({ preventScroll: true });
  });

  const primaryId = slot.exercise_ids[0];
  const primaryDef = slotExerciseDefinition(slot, primaryId);
  const primaryMetric = primaryDef?.metric_type ?? "weight_reps";
  const displayName = slotDisplayName(slot);
  const mode = slotTargetMode(slot);

  const choiceProblem = problems.find((p) => p.field === "choice") ?? null;
  const targetMinProblem = problems.find((p) => p.field === "targetMin") ?? null;
  const targetMaxProblem = problems.find((p) => p.field === "targetMax") ?? null;
  const targetProblem = targetMinProblem ?? targetMaxProblem;

  function move(button: HTMLButtonElement | null, by: -1 | 1) {
    if (locked || (by === -1 && first) || (by === 1 && last)) return;
    if (button) pressedMove.current = { button, top: button.getBoundingClientRect().top };
    onMove(by);
  }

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
    const nextSlotDraft: EditorSlot = {
      ...slot,
      exercise_ids: nextIds,
      custom_exercises: nextCustoms,
    };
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
      ...nextSlotDraft,
      choiceLabel: remainingSingle ? "" : slot.choiceLabel,
      askFirst: remainingSingle ? false : slot.askFirst,
      restSec: nextRest.restSec,
      hasDifferingPhoneRests: nextRest.hasDifferingPhoneRests,
      phoneNotes: nextRest.phoneNotes,
    });
  }

  return (
    <li aria-labelledby={headingId} className="flex flex-col border-t-3 border-b-3 border-ink">
      {/* Header: tapping anywhere on it closes this exercise. */}
      <div className="relative flex items-start gap-3 pt-3 pb-0.5">
        <div className="min-w-0 flex-1">
          <h2 id={headingId} className="text-subtitle font-extrabold tracking-[-0.01em] wrap-anywhere">
            {displayName}
          </h2>
        </div>
        <span className="flex shrink-0 items-center gap-2">
          <ExerciseIcon name={exerciseIcon(primaryId, primaryMetric)} />
          <Icon name="open" className="-mr-1 size-5 rotate-180 text-muted" strokeWidth={2.4} />
        </span>
        <button
          type="button"
          aria-label={`Close ${displayName}`}
          aria-expanded="true"
          onClick={onClose}
          className="absolute inset-0"
        />
      </div>

      {/* Sets */}
      <div className="grid min-h-[50px] grid-cols-[5rem_auto] items-center justify-start">
        <span className="text-meta">
          Sets <strong className="font-bold tabular-nums">{slot.sets}</strong>
        </span>
        <span className="flex gap-2">
          <button
            type="button"
            className={stepButton}
            aria-label="Fewer sets"
            aria-disabled={locked || slot.sets <= 1}
            onClick={() => {
              if (locked || slot.sets <= 1) return;
              onChange({ ...slot, sets: Math.max(1, slot.sets - 1) });
            }}
          >
            <Icon name="minus" className="size-5" />
          </button>
          <button
            type="button"
            className={stepButton}
            aria-label="More sets"
            aria-disabled={locked || slot.sets >= MAX_SLOT_SETS}
            onClick={() => {
              if (locked || slot.sets >= MAX_SLOT_SETS) return;
              onChange({ ...slot, sets: Math.min(MAX_SLOT_SETS, slot.sets + 1) });
            }}
          >
            <Icon name="plus" className="size-5" />
          </button>
        </span>
      </div>

      {/* Rest */}
      <div className="grid min-h-[50px] grid-cols-[5rem_auto] items-center justify-start">
        <span className="text-meta">
          Rest <strong className="font-bold tabular-nums">{formatClock(slot.restSec)}</strong>
        </span>
        <span className="flex gap-2">
          <button
            type="button"
            className={stepButton}
            aria-label={`Rest for ${displayName}: ${REST_STEP_SEC} seconds less`}
            aria-disabled={locked || slot.restSec <= MIN_REST_SEC}
            onClick={() => {
              if (locked || slot.restSec <= MIN_REST_SEC) return;
              onChange({
                ...slot,
                restSec: Math.max(MIN_REST_SEC, slot.restSec - REST_STEP_SEC),
                restEdited: true,
              });
            }}
          >
            −{REST_STEP_SEC} s
          </button>
          <button
            type="button"
            className={stepButton}
            aria-label={`Rest for ${displayName}: ${REST_STEP_SEC} seconds more`}
            aria-disabled={locked || slot.restSec >= MAX_REST_SEC}
            onClick={() => {
              if (locked || slot.restSec >= MAX_REST_SEC) return;
              onChange({
                ...slot,
                restSec: Math.min(MAX_REST_SEC, slot.restSec + REST_STEP_SEC),
                restEdited: true,
              });
            }}
          >
            +{REST_STEP_SEC} s
          </button>
        </span>
      </div>

      {slot.hasDifferingPhoneRests && !slot.restEdited && slot.phoneNotes.length > 0 ? (
        <p className="pb-1.5 text-meta text-muted">
          Phone rest:{" "}
          {slot.phoneNotes.map((note) => `${note.label} ${formatClock(note.restSec)}`).join(", ")}
        </p>
      ) : null}

      {/* Reps / Sec target */}
      {mode === "mixed" ? (
        <p className="py-2 text-meta text-muted">
          Target unavailable when variants use different units.
        </p>
      ) : (
        <div className="flex flex-col">
          <div className="grid min-h-[50px] grid-cols-[5rem_auto] items-center justify-start">
            <span className="text-meta">{mode === "seconds" ? "Sec" : "Reps"}</span>
            <span className="flex gap-2">
              <input
                id={`slot-${slot.uiKey}-targetMin`}
                className={targetInput}
                inputMode="numeric"
                autoComplete="off"
                disabled={locked}
                aria-label={mode === "seconds" ? "Fewest seconds" : "Fewest reps"}
                aria-invalid={targetMinProblem ? true : undefined}
                value={slot.targetMin}
                {...selectOnEntry}
                onChange={(event) => onChange({ ...slot, targetMin: event.target.value })}
              />
              <input
                id={`slot-${slot.uiKey}-targetMax`}
                className={targetInput}
                inputMode="numeric"
                autoComplete="off"
                disabled={locked}
                aria-label={mode === "seconds" ? "Most seconds" : "Most reps"}
                aria-invalid={targetMaxProblem ? true : undefined}
                value={slot.targetMax}
                {...selectOnEntry}
                onChange={(event) => onChange({ ...slot, targetMax: event.target.value })}
              />
            </span>
          </div>
          {targetProblem ? (
            <p role="alert" className={`pb-1.5 pl-20 text-meta ${errorText}`}>
              {targetProblem.message}
            </p>
          ) : null}
        </div>
      )}

      {/* Main | Finisher | Optional */}
      <div className="pt-1 pb-0.5">
        <div role="group" aria-label="Type" className={`${switchGroup} grid grid-cols-3`}>
          {SLOT_KINDS.map((option) => (
            <button
              key={option.value}
              type="button"
              className={switchButton}
              aria-pressed={slot.kind === option.value}
              disabled={locked}
              onClick={() => onChange({ ...slot, kind: option.value })}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      {/* Variants list & choice settings (shown when slot has variants or picker is open) */}
      {slot.exercise_ids.length > 1 || pickingVariant ? (
        <div className="mt-2 flex flex-col gap-2 border-t border-line pt-2">
          {slot.exercise_ids.length > 1 ? (
            <>
              <ul className="flex flex-col">
                {slot.exercise_ids.map((id) => {
                  const label = slotExerciseDefinition(slot, id)?.label ?? id;
                  return (
                    <li key={id} className="flex min-h-[44px] items-center justify-between gap-2">
                      <span className="min-w-0 text-meta wrap-anywhere">{label}</span>
                      <button
                        type="button"
                        className={`${iconButton} -mr-2 text-muted`}
                        aria-label={`Remove variant ${label}`}
                        disabled={locked}
                        onClick={() => removeVariant(id)}
                      >
                        <Icon name="close" className="size-5" />
                      </button>
                    </li>
                  );
                })}
              </ul>
              <label className="flex flex-col gap-1">
                <span className="text-meta font-semibold">Choice label</span>
                <input
                  id={`slot-${slot.uiKey}-choice`}
                  className={field}
                  value={slot.choiceLabel}
                  maxLength={MAX_CHOICE_LABEL_LENGTH}
                  autoComplete="off"
                  disabled={locked}
                  placeholder="e.g. Dip"
                  aria-label={`Choice label for ${displayName}`}
                  aria-invalid={choiceProblem ? true : undefined}
                  onChange={(event) => onChange({ ...slot, choiceLabel: event.target.value })}
                />
              </label>
              {choiceProblem ? (
                <p role="alert" className={`text-meta ${errorText}`}>
                  {choiceProblem.message}
                </p>
              ) : null}
              <label className="flex min-h-[44px] cursor-pointer items-center gap-3 self-start">
                <input
                  type="checkbox"
                  className="size-5 accent-ink"
                  disabled={locked}
                  checked={slot.askFirst}
                  onChange={(event) => onChange({ ...slot, askFirst: event.target.checked })}
                />
                <span className="text-meta font-semibold">Ask before first session</span>
              </label>
            </>
          ) : null}

          {pickingVariant ? (
            <div className="flex flex-col gap-2 pb-1">
              <ExercisePicker
                catalogue={LOGGABLE_CATALOGUE}
                customs={customs}
                label="Add a variant"
                actionLabel="Add variant"
                onAdd={addVariant}
              />
              {variantError ? (
                <p role="alert" className={`text-meta ${errorText}`}>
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
          ) : null}
        </div>
      ) : null}

      {/* Bottom toolbar: ↑, ↓, ⇄ Variant, and trash on the right (5c, 5d). */}
      <div className="-mx-2.5 flex min-h-[50px] items-center py-0.5">
        <button
          ref={upRef}
          type="button"
          className={toolIconButton}
          aria-label="Move up"
          aria-disabled={locked || first}
          onClick={() => move(upRef.current, -1)}
        >
          <Icon name="up" />
        </button>
        <button
          ref={downRef}
          type="button"
          className={toolIconButton}
          aria-label="Move down"
          aria-disabled={locked || last}
          onClick={() => move(downRef.current, 1)}
        >
          <Icon name="down" />
        </button>
        {slot.exercise_ids.length < MAX_SLOT_VARIANTS ? (
          <button
            type="button"
            disabled={locked}
            aria-label="Add a variant"
            aria-expanded={pickingVariant}
            onClick={() => {
              setVariantError(null);
              setPickingVariant((open) => !open);
            }}
            className="inline-flex min-h-[44px] items-center gap-2 px-2 text-meta font-semibold disabled:opacity-60"
          >
            <Icon name="swap" />
            Variant
          </button>
        ) : null}
        <span className="flex-1" />
        <button
          type="button"
          className={`${trashButton} w-12`}
          aria-label={`Remove ${displayName}`}
          disabled={locked}
          onClick={onRemove}
        >
          <Icon name="trash" />
        </button>
      </div>
    </li>
  );
}
