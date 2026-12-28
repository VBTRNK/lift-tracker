"use client";

import { useRouter } from "next/navigation";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { editWorkout } from "@/app/actions/workouts";
import { ExerciseIcon } from "@/components/exercise-icon";
import { Icon } from "@/components/icon";
import { trashButton, UndoRow } from "@/components/logger/exercise-card";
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
  buttonPrimary,
  buttonSecondary,
  field,
  iconButton,
  mutedText,
  numberField,
  toggleButton,
} from "@/components/styles";
import { useIsClient } from "@/components/ui";
import { localDate } from "@/domain/attendance";
import { exerciseLabel } from "@/domain/catalogue";
import {
  applyEditAction,
  buildEdit,
  checkedRowProblems,
  editDraft,
  editSetSummary,
  editStateSignature,
  setRowState,
  shouldDeferPartialLoad,
  type DraftAction,
  type LocalExercise,
  type LocalSet,
  type Removal,
} from "@/domain/draft";
import { exerciseIcon } from "@/domain/exercise-icons";
import { LOGGABLE_CATALOGUE, withOpenExercises, type ExerciseDefinition } from "@/domain/exercises";
import { formatDuration, formatMonthHeading, formatWeekday } from "@/domain/format";
import type { Workout } from "@/domain/types";
import { MAX_NOTE_LENGTH, MAX_TITLE_LENGTH } from "@/domain/validate";
import { readDraft } from "@/lib/draft-storage";
import { historyHref, workoutHref } from "@/lib/history-navigation";

// One grid for column labels and set rows, matching `edit` and `fix` drawings
// (36 px set number, flexible middle for error text, 86 px kg, 66 px reps).
const editRowGrid: Record<"load" | "duration", string> = {
  load: "grid grid-cols-[2.25rem_minmax(0,1fr)_5.375rem_4.125rem] items-center gap-x-2",
  duration: "grid grid-cols-[2.25rem_minmax(0,1fr)_4.125rem] items-center gap-x-2",
};

const toolIconButton = `${iconButton} w-[50px]`;
const smallButton = `${buttonSecondary} text-meta`;

interface Props {
  userId: string;
  workout: Workout;
  /** The revision `workout` was read at; the save lands only over it. */
  revision: number;
  /** Current local date in Europe/Amsterdam (`YYYY-MM-DD`), for omitting the current year. */
  today: string;
  /** Exercises outside the catalogue found in finished workouts and templates (ADR-014). */
  customs: ExerciseDefinition[];
}

type Phase =
  | "editing"
  | "saving"
  | "saved"
  /** Another save came first. */
  | "changed"
  | "deleted"
  /** This phone still holds the workout's own finish: its retry must find the row unchanged. */
  | "finish_pending";

/** Whether this phone's draft is this workout. One it can't read counts when it names it. */
function finishPending(userId: string, workoutId: string): boolean {
  const read = readDraft(userId);
  if (read.status === "draft") return read.draft.id === workoutId;
  return read.status === "unreadable" && read.text.includes(workoutId);
}

/** Formats "Wed 23 December, 55m" (with year when not `today`'s year; duration omitted if null). */
function workoutMeta(workout: Workout, today: string): string {
  const day = localDate(workout.started_at);
  const datePart = `${formatWeekday(day)} ${formatMonthHeading(day.slice(0, 7), today)}`;
  const duration = formatDuration(workout.started_at, workout.ended_at, workout.source);
  return duration ? `${datePart}, ${duration}` : datePart;
}

/** Edits a finished workout (#34, #85 S5c, ADR-008). Everything is in memory: the phone's own draft is only read. */
export function EditWorkout(props: Props) {
  if (!useIsClient()) {
    return (
      <div className="flex flex-col">
        <header className="flex min-h-[62px] items-center gap-1.5 border-b-3 border-ink">
          <NavLink
            href={workoutHref(props.workout.id)}
            replace
            ariaLabel="Back"
            pendingLabel="Opening History…"
            className={`${iconButton} -ml-2.5`}
            icon={<Icon name="back" className="size-[26px]" strokeWidth={2.2} />}
          />
          <h1 className="min-w-0 flex-1 truncate text-subtitle font-extrabold tracking-[-0.01em]">
            {props.workout.title}
          </h1>
        </header>
        <p className="py-4 text-meta text-muted">Opening workout…</p>
      </div>
    );
  }
  return <Editor {...props} />;
}

function Editor({ userId, customs, today, ...opened }: Props) {
  // What was opened stays what is edited: a refreshed page must not lend its newer revision to older rows.
  const [{ workout, revision }] = useState(opened);
  const router = useRouter();
  const session = useSession();
  const mayMove = useMayMove();

  const [initialDraft] = useState(() => editDraft(workout));
  const [initialSignature] = useState(() => editStateSignature(initialDraft));
  const [draft, setDraft] = useState(initialDraft);
  const [phase, setPhase] = useState<Phase>(() => (finishPending(userId, workout.id) ? "finish_pending" : "editing"));
  const [renaming, setRenaming] = useState(false);
  const [openExerciseKey, setOpenExerciseKey] = useState<string | null>(null);
  const [openSetKey, setOpenSetKey] = useState<string | null>(null);
  const [addingExercise, setAddingExercise] = useState(false);
  const [noteOpen, setNoteOpen] = useState(() => Boolean(workout.note));
  /** Problems show from the first Save on, so a new row isn't an error yet. */
  const [attempted, setAttempted] = useState(false);
  const [saveAttempt, setSaveAttempt] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const [pendingLeave, setPendingLeave] = useState<{
    target: LeaveTarget;
    trigger: HTMLElement | null;
  } | null>(null);
  const [focusTarget, setFocusTarget] = useState<{ id: string; scroll: boolean; seq: number } | null>(null);

  const mounted = useRef(false);

  const dirty = useMemo(() => editStateSignature(draft) !== initialSignature, [draft, initialSignature]);
  const dirtyRef = useRef(dirty);
  const phaseRef = useRef(phase);
  const leaveCheckRef = useRef<LeaveCheck>((target) => {
    // Only block while actively editing with unsaved changes; changed, deleted,
    // finish_pending, saving (S5b N2 Decision 1 Option A) and saved never ask.
    if (!dirtyRef.current || phaseRef.current !== "editing") return true;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setPendingLeave({ target: target ?? workoutHref(workout.id), trigger });
    return false;
  });

  useEffect(() => {
    dirtyRef.current = dirty;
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

  useEffect(() => {
    if (!focusTarget) return;
    const el = document.getElementById(focusTarget.id);
    if (focusTarget.scroll) el?.scrollIntoView({ block: "center" });
    if (el instanceof HTMLElement) el.focus();
  }, [focusTarget]);

  function focusElement(id: string, scroll: boolean) {
    setFocusTarget((prev) => ({ id, scroll, seq: (prev?.seq ?? 0) + 1 }));
  }

  const pickable = useMemo(() => withOpenExercises(customs, draft.exercises), [customs, draft.exercises]);
  const { undo } = draft;
  const locked = phase !== "editing";

  const titleProblem = attempted && draft.title.trim() === "";
  const problemsByExercise = useMemo(() => {
    const map = new Map<string, number>();
    if (!attempted) return map;
    for (const problem of checkedRowProblems(draft)) {
      if (problem.exercise_key) map.set(problem.exercise_key, (map.get(problem.exercise_key) ?? 0) + 1);
    }
    return map;
  }, [attempted, draft]);

  function dispatch(action: DraftAction) {
    setMessage(null);
    setPendingLeave(null);
    if (action.type === "remove_exercise" && action.exercise === openExerciseKey) {
      setOpenExerciseKey(null);
      setOpenSetKey(null);
    }
    if (action.type === "remove_set" && action.set === openSetKey) {
      setOpenSetKey(null);
    }
    if (action.type === "undo" && draft.undo?.kind === "exercise") {
      setOpenExerciseKey(draft.undo.exercise.key);
      setOpenSetKey(null);
      focusElement(`exercise-${draft.undo.exercise.key}-close`, false);
    }
    const context = { now: Date.now(), newKey: () => crypto.randomUUID() };
    setDraft((current) => applyEditAction(current, action, context));
  }

  function addExercise(exercise: ExerciseDefinition) {
    setMessage(null);
    setPendingLeave(null);
    const exerciseKey = crypto.randomUUID();
    let usedExerciseKey = false;
    const context = {
      now: Date.now(),
      newKey: () => {
        if (!usedExerciseKey) {
          usedExerciseKey = true;
          return exerciseKey;
        }
        return crypto.randomUUID();
      },
    };
    setDraft((current) => applyEditAction(current, { type: "add_exercise", exercise, previous: null }, context));
    setAddingExercise(false);
    setOpenSetKey(null);
    setOpenExerciseKey(exerciseKey);
    focusElement(`exercise-${exerciseKey}-close`, true);
  }

  async function save() {
    if (locked) return;
    if (finishPending(userId, workout.id)) {
      setPendingLeave(null);
      return setPhase("finish_pending");
    }
    setAttempted(true);
    setSaveAttempt((n) => n + 1);
    const built = buildEdit(draft);
    if (!built.ok) {
      const row = built.problems.find((problem) => problem.set_key && problem.exercise_key);
      setMessage(row ? "Fix the marked sets." : built.problems.map((problem) => problem.message).join(" "));
      if (draft.title.trim() === "") {
        setRenaming(true);
        focusElement("edit-title-input", true);
      } else if (draft.exercises.length === 0) {
        setAddingExercise(true);
      } else if (row && row.exercise_key && row.set_key) {
        const entry = draft.exercises.find((e) => e.key === row.exercise_key);
        const set = entry?.sets.find((s) => s.key === row.set_key);
        const rowState = entry && set ? setRowState(entry, set) : null;
        const fieldSuffix =
          entry && entry.metric_type !== "duration" && rowState?.loadInvalid ? "load" : "count";
        const targetId = `set-${row.set_key}-${fieldSuffix}`;
        setOpenExerciseKey(row.exercise_key);
        setOpenSetKey(null);
        focusElement(targetId, true);
      } else if ([...draft.note.trim()].length > MAX_NOTE_LENGTH) {
        setNoteOpen(true);
        focusElement("edit-note-input", true);
      }
      return;
    }

    setMessage(null);
    setPendingLeave(null);
    setPhase("saving");
    /** Undefined when the answer couldn't be read, whatever the action's type says. */
    let result: Awaited<ReturnType<typeof editWorkout>> | undefined;
    try {
      result = await editWorkout(workout.id, revision, built.edit, session.id);
    } catch {
      result = { status: "error" };
    }
    if (!mounted.current) return;
    switch (result?.status) {
      case "saved":
        dirtyRef.current = false;
        clearLeaveCheck(leaveCheckRef.current);
        setPhase("saved");
        if (mayMove()) router.replace(workoutHref(workout.id));
        return;
      case "changed":
      case "deleted":
        setPhase(result.status);
        return;
      case "denied":
        session.end();
        return;
      case "invalid":
        setMessage(`Not saved: ${result.problems.join("; ")}`);
        setPhase("editing");
        return;
      // An outage, or an answer this page doesn't know: it may be stored, and the same Save is safe again.
      default:
        setMessage("Save not confirmed.");
        setPhase("editing");
        return;
    }
  }

  const backHref = phase === "deleted" ? historyHref() : workoutHref(workout.id);

  function handleDiscardPendingLeave() {
    const pending = pendingLeave;
    setPendingLeave(null);
    if (!pending) return;
    if (typeof pending.target === "string") {
      dirtyRef.current = false;
      clearLeaveCheck(leaveCheckRef.current);
      if (mayMove()) {
        if (pending.target === backHref) router.replace(pending.target);
        else router.push(pending.target);
      }
    } else {
      pending.target();
    }
  }

  const metaLine = (
    <div className="flex min-h-[46px] items-center">
      <p className={mutedText}>{workoutMeta(workout, today)}</p>
    </div>
  );

  if (phase === "finish_pending" || phase === "deleted") {
    return (
      <div className="flex flex-col">
        <div className="sticky top-0 z-10 -mx-4 bg-paper px-4">
          <header className="flex min-h-[62px] items-center gap-1.5">
            <NavLink
              href={backHref}
              replace
              ariaLabel="Back"
              pendingLabel="Opening History…"
              className={`${iconButton} -ml-2.5`}
              icon={<Icon name="back" className="size-[26px]" strokeWidth={2.2} />}
            />
            <h1 className="min-w-0 flex-1 truncate text-subtitle font-extrabold tracking-[-0.01em]">
              {workout.title}
            </h1>
          </header>
          <div className="h-[3px] bg-ink" />
        </div>
        {metaLine}
        <div className="flex flex-col gap-3 border-t border-line pt-4">
          {phase === "finish_pending" ? (
            <>
              <p role="alert" className="font-semibold">
                Save not confirmed.
              </p>
              <NavLink href="/workout" className={`${buttonPrimary} self-start`} pendingLabel="Opening workout…">
                Resume workout
              </NavLink>
            </>
          ) : (
            <>
              <p role="alert">This workout was deleted.</p>
              <NavLink href={historyHref()} className={`${buttonSecondary} self-start`} pendingLabel="Opening History…">
                Back to History
              </NavLink>
            </>
          )}
        </div>
      </div>
    );
  }

  const topAlert = phase === "changed" ? "This workout changed. Reload." : message;
  const showTitleInput = renaming || titleProblem;
  const lastExerciseOpen =
    draft.exercises.length > 0 && openExerciseKey === draft.exercises[draft.exercises.length - 1].key;

  return (
    <div className="flex flex-col">
      {/* Sticky header: ←, editable title with pen, and Save always in view (2g, E1, E2). */}
      <div className="sticky top-0 z-10 -mx-4 bg-paper px-4">
        <header className="flex min-h-[62px] items-center gap-1.5">
          <NavLink
            href={backHref}
            replace
            ariaLabel="Back"
            pendingLabel="Opening History…"
            className={`${iconButton} -ml-2.5`}
            icon={<Icon name="back" className="size-[26px]" strokeWidth={2.2} />}
          />
          {showTitleInput ? (
            <>
              <h1 className="sr-only">{draft.title || "Edit workout"}</h1>
              <input
                id="edit-title-input"
                aria-label="Title"
                className={`${field} min-w-0 flex-1 text-subtitle font-extrabold`}
                value={draft.title}
                maxLength={MAX_TITLE_LENGTH}
                autoComplete="off"
                placeholder="Title"
                disabled={locked}
                aria-invalid={titleProblem ? true : undefined}
                onChange={(event) => {
                  const title = event.target.value;
                  setMessage(null);
                  setPendingLeave(null);
                  setDraft((current) => ({ ...current, title }));
                }}
                onKeyDown={(event) => {
                  if ((event.key === "Enter" || event.key === "Escape") && draft.title.trim() !== "") {
                    event.preventDefault();
                    setRenaming(false);
                    focusElement("edit-title-button", false);
                  }
                }}
                onBlur={() => {
                  if (draft.title.trim() !== "") setRenaming(false);
                }}
              />
            </>
          ) : (
            <h1 className="min-w-0 flex-1 text-subtitle font-extrabold tracking-[-0.01em]">
              <button
                id="edit-title-button"
                type="button"
                disabled={locked}
                onClick={() => {
                  setRenaming(true);
                  focusElement("edit-title-input", false);
                }}
                className="flex min-h-[44px] max-w-full items-center text-left tracking-inherit disabled:opacity-60"
              >
                <span className="truncate">{draft.title}</span>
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
          {phase === "changed" ? (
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
              disabled={locked}
              onClick={() => void save()}
              className={`inline-flex min-h-[44px] min-w-[84px] shrink-0 items-center justify-center px-3 text-control font-bold disabled:opacity-60 ${
                dirty ? "on-dark bg-now text-on-now" : "bg-fill text-ink"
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

      {metaLine}

      {/* Exercises list: one open at a time (2g, E2). */}
      {draft.exercises.length > 0 || undo?.kind === "exercise" ? (
        <ol className="flex flex-col">
          {draft.exercises.map((entry, index) => {
            const isOpen = openExerciseKey === entry.key;
            const prevWasOpen = index > 0 && openExerciseKey === draft.exercises[index - 1].key;
            const hasUndoBefore = undo?.kind === "exercise" && undo.index === index;
            const problemCount = problemsByExercise.get(entry.key) ?? 0;
            const label = exerciseLabel(entry.exercise_id, entry.label);

            return (
              <Fragment key={entry.key}>
                {hasUndoBefore ? (
                  <li>
                    <RemovedExercise undo={undo} dispatch={dispatch} />
                  </li>
                ) : null}
                {!isOpen ? (
                  <li>
                    <button
                      id={`exercise-${entry.key}-open`}
                      type="button"
                      aria-expanded="false"
                      onClick={() => {
                        setOpenExerciseKey(entry.key);
                        setOpenSetKey(null);
                        focusElement(`exercise-${entry.key}-close`, false);
                      }}
                      className={`grid min-h-[60px] w-full grid-cols-[5rem_minmax(0,1fr)_auto] items-center py-2 text-left ${
                        prevWasOpen && !hasUndoBefore ? "" : "border-t border-line"
                      }`}
                    >
                      <span className="pr-2 text-meta font-semibold tabular-nums">
                        {entry.sets.length} {entry.sets.length === 1 ? "set" : "sets"}
                      </span>
                      <span className="min-w-0">
                        <span className="block wrap-anywhere">{label}</span>
                        <span className="mt-0.5 block text-meta text-muted">{editSetSummary(entry)}</span>
                      </span>
                      <span className="flex items-center gap-2.5 pl-2 text-muted">
                        {problemCount > 0 ? (
                          <span
                            role="img"
                            aria-label="Something is missing"
                            className="flex size-[26px] shrink-0 items-center justify-center bg-now font-extrabold text-on-now"
                          >
                            !
                          </span>
                        ) : null}
                        <Icon name="open" className="-mr-1 size-5" strokeWidth={2.4} />
                      </span>
                    </button>
                  </li>
                ) : (
                  <OpenExercisePanel
                    entry={entry}
                    undo={undo}
                    openSetKey={openSetKey}
                    attempted={attempted}
                    saveAttempt={saveAttempt}
                    locked={locked}
                    onClose={() => {
                      setOpenExerciseKey(null);
                      setOpenSetKey(null);
                      focusElement(`exercise-${entry.key}-open`, false);
                    }}
                    onToggleSetActions={(setKey) => setOpenSetKey((current) => (current === setKey ? null : setKey))}
                    dispatch={dispatch}
                  />
                )}
              </Fragment>
            );
          })}
          {undo?.kind === "exercise" && undo.index >= draft.exercises.length ? (
            <li>
              <RemovedExercise undo={undo} dispatch={dispatch} />
            </li>
          ) : null}
        </ol>
      ) : null}

      {/* + Exercise row */}
      <div className="flex flex-col">
        <button
          type="button"
          disabled={locked}
          aria-expanded={addingExercise}
          onClick={() => setAddingExercise((open) => !open)}
          className={`grid min-h-[50px] w-full grid-cols-[5rem_minmax(0,1fr)_auto] items-center text-left disabled:opacity-60 ${
            lastExerciseOpen && !(undo?.kind === "exercise" && undo.index >= draft.exercises.length)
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
          <div className="border-t border-line py-3">
            <ExercisePicker catalogue={LOGGABLE_CATALOGUE} customs={pickable} onAdd={addExercise} />
          </div>
        ) : null}
      </div>

      {/* + Note row / Note field */}
      {noteOpen || draft.note !== "" ? (
        <label className="flex flex-col gap-1 border-t border-line py-3">
          <span className="font-semibold">Note</span>
          <textarea
            id="edit-note-input"
            className={`${field} h-20 py-2`}
            value={draft.note}
            maxLength={MAX_NOTE_LENGTH}
            disabled={locked}
            onChange={(event) => dispatch({ type: "set_note", text: event.target.value })}
          />
        </label>
      ) : (
        <button
          type="button"
          disabled={locked}
          onClick={() => {
            setNoteOpen(true);
            focusElement("edit-note-input", false);
          }}
          className="grid min-h-[50px] w-full grid-cols-[5rem_minmax(0,1fr)_auto] items-center border-t border-line text-left disabled:opacity-60"
        >
          <span className="font-bold" aria-hidden="true">
            +
          </span>
          <span>Note</span>
        </button>
      )}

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

function RemovedExercise({
  undo,
  dispatch,
}: {
  undo: Extract<Removal, { kind: "exercise" }>;
  dispatch: (action: DraftAction) => void;
}) {
  const { exercise_id, label } = undo.exercise;
  return <UndoRow text={`${exerciseLabel(exercise_id, label)} removed`} dispatch={dispatch} />;
}

function OpenExercisePanel({
  entry,
  undo,
  openSetKey,
  attempted,
  saveAttempt,
  locked,
  onClose,
  onToggleSetActions,
  dispatch,
}: {
  entry: LocalExercise;
  undo: Removal | null;
  openSetKey: string | null;
  attempted: boolean;
  saveAttempt: number;
  locked: boolean;
  onClose: () => void;
  onToggleSetActions: (setKey: string) => void;
  dispatch: (action: DraftAction) => void;
}) {
  const label = exerciseLabel(entry.exercise_id, entry.label);
  const headingId = `${entry.key}-heading`;
  const timed = entry.metric_type === "duration";
  const grid = editRowGrid[timed ? "duration" : "load"];
  const lastSet = entry.sets.at(-1);
  const removed = undo?.kind === "set" && undo.exercise_key === entry.key ? undo : null;
  const undoRow = removed ? (
    <li>
      <UndoRow text={removed.set.is_warmup ? "Warm-up set removed" : "Set removed"} dispatch={dispatch} />
    </li>
  ) : null;
  const column = "text-small font-semibold text-muted";

  return (
    <li aria-labelledby={headingId} className="flex flex-col border-t-3 border-b-3 border-ink">
      {/* Header: tapping anywhere on it closes this exercise. */}
      <div className="relative flex items-start gap-3 pt-3 pb-0.5">
        <div className="min-w-0 flex-1">
          <h2 id={headingId} className="text-subtitle leading-[1.15] font-extrabold tracking-[-0.01em] wrap-anywhere">
            {label}
          </h2>
        </div>
        <span className="flex shrink-0 items-center gap-2">
          <ExerciseIcon name={exerciseIcon(entry.exercise_id, entry.metric_type)} />
          <Icon name="open" className="-mr-1 size-5 rotate-180 text-muted" strokeWidth={2.4} />
        </span>
        <button
          id={`exercise-${entry.key}-close`}
          type="button"
          aria-label={`Close ${label}`}
          aria-expanded="true"
          onClick={onClose}
          className="absolute inset-0"
        />
      </div>

      {/* Column labels */}
      <div aria-hidden="true" className={`${grid} min-h-[26px]`}>
        <span className={`${column} text-center`}>Set</span>
        <span />
        {timed ? null : <span className={`${column} pr-2.5 text-right`}>kg</span>}
        <span className={`${column} pr-2.5 text-right`}>
          {!timed ? "Reps" : entry.timing === "per_side" ? "s/side" : "Sec"}
        </span>
      </div>

      {/* Set rows */}
      <ol className="flex flex-col">
        {entry.sets.map((set, i) => (
          <Fragment key={set.key}>
            {removed?.index === i ? undoRow : null}
            <EditSetRow
              entry={entry}
              set={set}
              number={set.is_warmup ? null : entry.sets.slice(0, i + 1).filter((s) => !s.is_warmup).length}
              open={openSetKey === set.key}
              attempted={attempted}
              saveAttempt={saveAttempt}
              locked={locked}
              onToggleActions={() => onToggleSetActions(set.key)}
              dispatch={dispatch}
            />
          </Fragment>
        ))}
        {removed && removed.index >= entry.sets.length ? undoRow : null}
      </ol>

      {/* Bottom toolbar: −, +, and trash on the right (`edit` drawing). */}
      <div className="-mx-2.5 flex min-h-[50px] items-center py-0.5">
        <button
          type="button"
          className={toolIconButton}
          aria-label={`Remove the last set of ${label}`}
          aria-disabled={locked || entry.sets.length <= 1}
          onClick={() => {
            if (locked || entry.sets.length <= 1 || !lastSet) return;
            dispatch({ type: "remove_set", exercise: entry.key, set: lastSet.key });
          }}
        >
          <Icon name="minus" />
        </button>
        <button
          type="button"
          className={toolIconButton}
          aria-label={`Add a set to ${label}`}
          disabled={locked}
          onClick={() => dispatch({ type: "add_set", exercise: entry.key })}
        >
          <Icon name="plus" />
        </button>
        <span className="flex-1" />
        <button
          type="button"
          className={`${trashButton} w-12`}
          aria-label={`Remove ${label}`}
          disabled={locked}
          onClick={() => dispatch({ type: "remove_exercise", exercise: entry.key })}
        >
          <Icon name="trash" />
        </button>
      </div>
    </li>
  );
}

function EditSetRow({
  entry,
  set,
  number,
  open,
  attempted,
  saveAttempt,
  locked,
  onToggleActions,
  dispatch,
}: {
  entry: LocalExercise;
  set: LocalSet;
  /** Its place among the working sets; null for a warm-up. */
  number: number | null;
  open: boolean;
  attempted: boolean;
  saveAttempt: number;
  locked: boolean;
  onToggleActions: () => void;
  dispatch: (action: DraftAction) => void;
}) {
  const [loadFocused, setLoadFocused] = useState(false);
  // Start below `saveAttempt` so a closed exercise opened by Save reveals a
  // partial load ("-", "+", "12,") immediately even while focused (B1).
  const [revealedAtSave, setRevealedAtSave] = useState(saveAttempt - 1);
  const timed = entry.metric_type === "duration";
  const grid = editRowGrid[timed ? "duration" : "load"];
  const name = number === null ? "Warm-up set" : `Set ${number}`;
  const deferPartialLoad = shouldDeferPartialLoad({
    locked,
    focused: loadFocused,
    revealedByDone: false,
    revealedAtFinish: revealedAtSave,
    finishAttempt: saveAttempt,
  });
  const state = attempted ? setRowState(entry, set, { deferPartialLoad }) : null;
  const problemId = `${set.key}-problem`;
  const described = state?.problem ? problemId : undefined;
  const assisted = set.weight.trim().startsWith("-");
  const change = (fieldName: "weight" | "reps" | "duration", text: string) => {
    if (fieldName === "weight") setRevealedAtSave(saveAttempt);
    dispatch({ type: "set_value", exercise: entry.key, set: set.key, field: fieldName, text });
  };

  return (
    <li id={`set-${set.key}`} className="flex flex-col gap-1 border-t border-line py-[5px]">
      <div role="group" aria-label={name} className={grid}>
        <button
          type="button"
          className={`-mr-2 flex min-h-[44px] w-11 items-stretch text-control font-bold tabular-nums disabled:opacity-60 ${
            state?.problem ? "text-now-text" : ""
          }`}
          aria-label={`${name}: more actions`}
          aria-expanded={open}
          onClick={onToggleActions}
          disabled={locked}
        >
          <span className="flex w-9 items-center justify-center bg-fill">{number ?? "W"}</span>
        </button>
        {state?.problem ? (
          <span id={problemId} className="min-w-0 font-semibold text-now-text wrap-anywhere">
            {state.problem}
          </span>
        ) : set.is_warmup ? (
          <span className="min-w-0 text-meta text-muted">Warm-up</span>
        ) : (
          <span />
        )}
        {timed ? null : (
          <input
            id={`set-${set.key}-load`}
            className={`${numberField} w-full`}
            inputMode="decimal"
            autoComplete="off"
            aria-label={`${name} load, ${entry.unit_label}`}
            aria-invalid={state?.loadInvalid}
            aria-describedby={described}
            value={set.weight}
            disabled={locked}
            {...selectOnEntry}
            onFocus={(event) => {
              selectOnEntry.onFocus(event);
              setLoadFocused(true);
            }}
            onBlur={() => setLoadFocused(false)}
            onChange={(event) => change("weight", event.target.value)}
          />
        )}
        <input
          id={`set-${set.key}-count`}
          className={`${numberField} w-full`}
          inputMode="numeric"
          autoComplete="off"
          aria-label={`${name} ${timed ? `seconds, ${entry.unit_label}` : "reps"}`}
          aria-invalid={state?.countInvalid}
          aria-describedby={described}
          value={timed ? set.duration : set.reps}
          disabled={locked}
          {...selectOnEntry}
          onChange={(event) => change(timed ? "duration" : "reps", event.target.value)}
        />
      </div>
      {open && !locked ? (
        <div role="group" aria-label={`${name} actions`} className="flex flex-wrap gap-2 py-1">
          <button
            type="button"
            className={smallButton}
            onClick={() => dispatch({ type: "toggle_warmup", exercise: entry.key, set: set.key })}
          >
            {set.is_warmup ? "Make it a working set" : "Mark as warm-up"}
          </button>
          {entry.metric_type === "bw_plus" ? (
            <button
              type="button"
              className={`${toggleButton} text-meta`}
              aria-pressed={assisted}
              onClick={() =>
                change("weight", assisted ? set.weight.trim().slice(1) : `-${set.weight.trim()}`)
              }
            >
              Assisted (load counts as −)
            </button>
          ) : null}
          <button
            type="button"
            className={`${smallButton} aria-disabled:text-open aria-disabled:opacity-55`}
            aria-disabled={entry.sets.length <= 1}
            onClick={() => {
              if (entry.sets.length <= 1) return;
              dispatch({ type: "remove_set", exercise: entry.key, set: set.key });
            }}
          >
            Remove {name.toLowerCase()}
          </button>
        </div>
      ) : null}
    </li>
  );
}
