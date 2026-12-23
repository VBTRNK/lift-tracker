"use client";

import { useRouter } from "next/navigation";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { editWorkout } from "@/app/actions/workouts";
import { TrashIcon, trashButton, UndoRow } from "@/components/logger/exercise-card";
import { ExercisePicker } from "@/components/logger/exercise-picker";
import { SafeLink, useMayMove } from "@/components/move-guard";
import { NavLink } from "@/components/nav-link";
import { useSession } from "@/components/session-gate";
import { buttonPrimary, buttonQuiet, buttonSecondary, toggleButton } from "@/components/styles";
import { useIsClient } from "@/components/ui";
import { exerciseLabel } from "@/domain/catalogue";
import {
  applyEditAction,
  buildEdit,
  editDraft,
  setRowState,
  type DraftAction,
  type LocalExercise,
  type LocalSet,
  type Removal,
} from "@/domain/draft";
import { LOGGABLE_CATALOGUE, withOpenExercises, type ExerciseDefinition } from "@/domain/exercises";
import { formatDate } from "@/domain/format";
import type { Workout } from "@/domain/types";
import { MAX_NOTE_LENGTH, MAX_TITLE_LENGTH } from "@/domain/validate";
import { readDraft } from "@/lib/draft-storage";
import { historyHref, workoutHref } from "@/lib/history-navigation";

const field =
  "min-h-[44px] rounded-md border border-neutral-400 bg-white px-2 focus-visible:outline-3 focus-visible:outline-emerald-700 disabled:opacity-70 dark:border-neutral-600 dark:bg-neutral-900 dark:focus-visible:outline-emerald-400";
const numberField = `${field} w-full min-w-0 text-right text-lg tabular-nums aria-invalid:border-red-700 aria-invalid:inset-ring-1 aria-invalid:inset-ring-red-700 dark:aria-invalid:border-red-400 dark:aria-invalid:inset-ring-red-400`;
/** Set, assisted (bodyweight lifts only), load, count, warm-up, remove. */
const rowGrid: Record<LocalExercise["metric_type"], string> = {
  weight_reps: "grid grid-cols-[2rem_minmax(0,1fr)_minmax(0,1fr)_3.75rem_2.75rem] items-center gap-x-2",
  bw_plus: "grid grid-cols-[2rem_2.75rem_minmax(0,1fr)_minmax(0,1fr)_3.75rem_2.75rem] items-center gap-x-2",
  duration: "grid grid-cols-[2rem_minmax(0,1fr)_3.75rem_2.75rem] items-center gap-x-2",
};

interface Props {
  userId: string;
  workout: Workout;
  /** The revision `workout` was read at; the save lands only over it. */
  revision: number;
  /** Exercises outside the catalogue found in finished workouts (ADR-014). */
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

/** Edits a finished workout (#34, ADR-008). Everything is in memory: the phone's own draft is only read. */
export function EditWorkout(props: Props) {
  if (!useIsClient()) return <p className="text-neutral-600 dark:text-neutral-400">Opening workout…</p>;
  return <Editor {...props} />;
}

function Editor({ userId, customs, ...opened }: Props) {
  // What was opened stays what is edited: a refreshed page must not lend its newer revision to older rows.
  const [{ workout, revision }] = useState(opened);
  const router = useRouter();
  const session = useSession();
  const mayMove = useMayMove();
  const [draft, setDraft] = useState(() => editDraft(workout));
  const [phase, setPhase] = useState<Phase>(() => (finishPending(userId, workout.id) ? "finish_pending" : "editing"));
  /** Problems show from the first Save on, so a new row isn't an error yet. */
  const [attempted, setAttempted] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const pickable = useMemo(() => withOpenExercises(customs, draft.exercises), [customs, draft.exercises]);
  const { undo } = draft;
  const locked = phase !== "editing";

  function dispatch(action: DraftAction) {
    setMessage(null);
    const context = { now: Date.now(), newKey: () => crypto.randomUUID() };
    setDraft((current) => applyEditAction(current, action, context));
  }

  async function save() {
    if (locked) return;
    if (finishPending(userId, workout.id)) return setPhase("finish_pending");
    setAttempted(true);
    const built = buildEdit(draft);
    if (!built.ok) {
      const row = built.problems.find((problem) => problem.set_key);
      setMessage(row ? "Fix the marked sets." : built.problems.map((problem) => problem.message).join(" "));
      if (row) document.getElementById(`set-${row.set_key}`)?.scrollIntoView({ block: "center" });
      return;
    }
    setMessage(null);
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

  const heading = (
    <div className="flex flex-col">
      <h2 className="text-lg font-semibold">Edit workout</h2>
      <p className="text-sm text-neutral-600 tabular-nums dark:text-neutral-400">{formatDate(workout.started_at)}</p>
    </div>
  );

  if (phase === "finish_pending") {
    return (
      <div className="flex flex-col gap-3">
        {heading}
        <p role="alert" className="font-semibold">
          Save not confirmed.
        </p>
        <NavLink href="/workout" className={`${buttonPrimary} self-start`} pendingLabel="Opening workout…">
          Resume workout
        </NavLink>
      </div>
    );
  }
  if (phase === "deleted") {
    return (
      <div className="flex flex-col gap-3">
        {heading}
        <p role="alert">This workout was deleted.</p>
        <NavLink href={historyHref()} className={`${buttonSecondary} self-start`} pendingLabel="Opening History…">
          Back to History
        </NavLink>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {heading}
      <fieldset disabled={locked} className="flex min-w-0 flex-col gap-4">
        <legend className="sr-only">Workout</legend>
        <label className="flex flex-col gap-1">
          <span className="font-medium">Title</span>
          <input
            className={field}
            value={draft.title}
            maxLength={MAX_TITLE_LENGTH}
            autoComplete="off"
            onChange={(event) => {
              const title = event.target.value;
              setMessage(null);
              setDraft((current) => ({ ...current, title }));
            }}
          />
        </label>
        {draft.exercises.map((entry, i) => (
          <Fragment key={entry.key}>
            {undo?.kind === "exercise" && undo.index === i ? <RemovedExercise undo={undo} dispatch={dispatch} /> : null}
            <ExerciseRows entry={entry} undo={undo} attempted={attempted} dispatch={dispatch} />
          </Fragment>
        ))}
        {undo?.kind === "exercise" && undo.index >= draft.exercises.length ? (
          <RemovedExercise undo={undo} dispatch={dispatch} />
        ) : null}
        <ExercisePicker
          catalogue={LOGGABLE_CATALOGUE}
          customs={pickable}
          onAdd={(exercise) => dispatch({ type: "add_exercise", exercise, previous: null })}
        />
        <label className="flex flex-col gap-1">
          <span className="font-medium">Note</span>
          <textarea
            className={`${field} min-h-20 py-2`}
            value={draft.note}
            maxLength={MAX_NOTE_LENGTH}
            onChange={(event) => dispatch({ type: "set_note", text: event.target.value })}
          />
        </label>
      </fieldset>

      {phase === "changed" ? (
        <p role="alert" className="font-medium text-red-700 dark:text-red-400">
          This workout changed. Reload.
        </p>
      ) : message ? (
        <p role="alert" className="font-medium text-red-700 dark:text-red-400">
          {message}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        {phase === "changed" ? (
          <button type="button" className={buttonPrimary} onClick={() => window.location.reload()}>
            Reload
          </button>
        ) : (
          <button type="button" className={buttonPrimary} disabled={locked} onClick={() => void save()}>
            {phase === "saving" ? "Saving…" : phase === "saved" ? "✓ Saved" : "Save"}
          </button>
        )}
        {phase === "saving" ? null : (
          <SafeLink href={workoutHref(workout.id)} replace className={buttonQuiet}>
            {phase === "saved" ? "Back to History" : "Cancel"}
          </SafeLink>
        )}
      </div>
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

function ExerciseRows({
  entry,
  undo,
  attempted,
  dispatch,
}: {
  entry: LocalExercise;
  undo: Removal | null;
  attempted: boolean;
  dispatch: (action: DraftAction) => void;
}) {
  const label = exerciseLabel(entry.exercise_id, entry.label);
  const headingId = `${entry.key}-heading`;
  const timed = entry.metric_type === "duration";
  const removed = undo?.kind === "set" && undo.exercise_key === entry.key ? undo : null;
  const undoRow = removed ? (
    <li>
      <UndoRow text={removed.set.is_warmup ? "Warm-up set removed" : "Set removed"} dispatch={dispatch} />
    </li>
  ) : null;
  const column = "text-xs font-medium text-neutral-600 dark:text-neutral-400";

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-1.5 rounded-xl border border-neutral-300 p-2 dark:border-neutral-700"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 id={headingId} className="min-w-0 text-lg leading-tight font-semibold wrap-anywhere">
          {label}
        </h3>
        <button
          type="button"
          className={trashButton}
          aria-label={`Remove ${label}`}
          onClick={() => dispatch({ type: "remove_exercise", exercise: entry.key })}
        >
          <TrashIcon />
        </button>
      </div>
      <div aria-hidden="true" className={rowGrid[entry.metric_type]}>
        <span className={`${column} text-center`}>Set</span>
        {entry.metric_type === "bw_plus" ? <span className={`${column} text-center`}>Assist</span> : null}
        {timed ? null : <span className={`${column} text-right`}>kg</span>}
        <span className={`${column} text-right`}>{!timed ? "Reps" : entry.timing === "per_side" ? "s/side" : "Sec"}</span>
        <span className={`${column} text-center`}>Warm-up</span>
      </div>
      <ol className="flex flex-col gap-1">
        {entry.sets.map((set, i) => (
          <Fragment key={set.key}>
            {removed?.index === i ? undoRow : null}
            <Row
              entry={entry}
              set={set}
              number={set.is_warmup ? null : entry.sets.slice(0, i + 1).filter((s) => !s.is_warmup).length}
              attempted={attempted}
              dispatch={dispatch}
            />
          </Fragment>
        ))}
        {removed && removed.index >= entry.sets.length ? undoRow : null}
      </ol>
      <button
        type="button"
        className={`${buttonSecondary} self-start`}
        aria-label={`Add a set to ${label}`}
        onClick={() => dispatch({ type: "add_set", exercise: entry.key })}
      >
        + Set
      </button>
    </section>
  );
}

function Row({
  entry,
  set,
  number,
  attempted,
  dispatch,
}: {
  entry: LocalExercise;
  set: LocalSet;
  /** Its place among the working sets; null for a warm-up. */
  number: number | null;
  attempted: boolean;
  dispatch: (action: DraftAction) => void;
}) {
  const [loadFocused, setLoadFocused] = useState(false);
  const timed = entry.metric_type === "duration";
  const name = number === null ? "Warm-up set" : `Set ${number}`;
  const state = attempted ? setRowState(entry, set, { deferPartialLoad: loadFocused }) : null;
  const problemId = `${set.key}-problem`;
  const described = state?.problem ? problemId : undefined;
  const assisted = set.weight.trim().startsWith("-");
  const change = (name: "weight" | "reps" | "duration", text: string) =>
    dispatch({ type: "set_value", exercise: entry.key, set: set.key, field: name, text });

  return (
    <li id={`set-${set.key}`} className="flex flex-col gap-1">
      <div role="group" aria-label={name} className={rowGrid[entry.metric_type]}>
        <span className="text-center font-semibold tabular-nums">{number ?? "W"}</span>
        {entry.metric_type === "bw_plus" ? (
          <button
            type="button"
            className={toggleButton}
            aria-pressed={assisted}
            aria-label={`${name} assisted`}
            onClick={() => change("weight", assisted ? set.weight.trim().slice(1) : `-${set.weight.trim()}`)}
          >
            −
          </button>
        ) : null}
        {timed ? null : (
          <input
            className={numberField}
            inputMode="decimal"
            autoComplete="off"
            aria-label={`${name} load, ${entry.unit_label}`}
            aria-invalid={state?.loadInvalid}
            aria-describedby={described}
            value={set.weight}
            onFocus={() => setLoadFocused(true)}
            onBlur={() => setLoadFocused(false)}
            onChange={(event) => change("weight", event.target.value)}
          />
        )}
        <input
          className={numberField}
          inputMode="numeric"
          autoComplete="off"
          aria-label={`${name} ${timed ? `seconds, ${entry.unit_label}` : "reps"}`}
          aria-invalid={state?.countInvalid}
          aria-describedby={described}
          value={timed ? set.duration : set.reps}
          onChange={(event) => change(timed ? "duration" : "reps", event.target.value)}
        />
        <button
          type="button"
          className={toggleButton}
          aria-pressed={set.is_warmup}
          aria-label={`${name} warm-up`}
          onClick={() => dispatch({ type: "toggle_warmup", exercise: entry.key, set: set.key })}
        >
          W
        </button>
        <button
          type="button"
          className="inline-flex min-h-[44px] items-center justify-center rounded-lg text-xl text-red-700 hover:bg-red-50 focus-visible:outline-3 focus-visible:outline-red-500 disabled:opacity-30 dark:text-red-400 dark:hover:bg-red-950"
          aria-label={`Remove ${name.toLowerCase()}`}
          disabled={entry.sets.length === 1}
          onClick={() => dispatch({ type: "remove_set", exercise: entry.key, set: set.key })}
        >
          ×
        </button>
      </div>
      {state?.problem ? (
        <p id={problemId} className="pl-1 text-sm font-medium text-red-700 dark:text-red-400">
          {state.problem}
        </p>
      ) : null}
    </li>
  );
}
