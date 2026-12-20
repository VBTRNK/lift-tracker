"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { checkFinish, finishWorkout } from "@/app/actions/workouts";
import { ExerciseCard, UndoRow } from "@/components/logger/exercise-card";
import { BottomBar } from "@/components/logger/bottom-bar";
import { ExercisePicker } from "@/components/logger/exercise-picker";
import { NavLink } from "@/components/nav-link";
import { buttonPrimary, buttonQuiet, buttonSecondary } from "@/components/styles";
import { ConfirmPanel, useIsClient } from "@/components/ui";
import { CATALOGUE } from "@/domain/catalogue";
import { rowComparisons } from "@/domain/comparisons";
import { catalogueDefinition, type ExerciseDefinition } from "@/domain/exercises";
import {
  applyDraftAction,
  buildSubmission,
  checkedRowProblems,
  clampRest,
  discardedText,
  finishHint,
  isExerciseComplete,
  reconcileCollapsed,
  summarizeDraft,
  toggleCollapsed,
  workoutElapsed,
  type DraftAction,
  type LocalDraft,
  type LocalExercise,
} from "@/domain/draft";
import { formatElapsed } from "@/domain/format";
import type { ExerciseSummaries } from "@/domain/summaries";
import type { Workout } from "@/domain/types";
import {
  clearDraft,
  draftKey,
  readDraft,
  readRestDefaults,
  writeDraft,
  writeRestDefault,
  type WriteResult,
} from "@/lib/draft-storage";

interface Props {
  userId: string;
  summaries: ExerciseSummaries;
  /** Exercises outside the catalogue found in finished workouts (ADR-014). */
  customs: ExerciseDefinition[];
}

/** The active workout (§4). Opens only this owner's draft on this device. */
export function Logger(props: Props) {
  const isClient = useIsClient();
  if (!isClient) {
    return (
      <Frame>
        <p className="text-neutral-600 dark:text-neutral-400">Opening the workout on this device…</p>
      </Frame>
    );
  }
  return <LoggerLoaded {...props} />;
}

function Frame({ children }: { children: ReactNode }) {
  return <main className="mx-auto flex w-full max-w-xl flex-col gap-4 px-2 pt-2 pb-48">{children}</main>;
}

function LoggerLoaded({ userId, summaries, customs }: Props) {
  const [read] = useState(() => readDraft(userId));
  if (read.status !== "draft") {
    return (
      <Frame>
        <h1 className="text-2xl font-semibold">No workout in progress</h1>
        <p>
          {read.status === "unreadable"
            ? "This device holds a workout another version of Lift Tracker saved, and this one can't read it."
            : "There is no workout in progress on this device. Start one from Home."}
        </p>
        <NavLink href="/" className={`${buttonPrimary} self-start`} pendingLabel="Opening Home…">
          Go to Home
        </NavLink>
      </Frame>
    );
  }
  return (
    <Session
      userId={userId}
      summaries={summaries}
      customs={customs}
      initialDraft={read.draft}
      initiallyStored={read.stored}
      initialStoredRev={read.storedRev}
    />
  );
}

/**
 * How the frozen finish is doing (B9). Only `idle` allows edits, and the
 * draft itself records whether a submission is frozen.
 */
type Phase =
  | "idle"
  /** The frozen finish couldn't be stored on the device, so it wasn't sent. */
  | "store_failed"
  | "sending"
  | "checking"
  /** Unknown outcome: Retry sends the same submission. */
  | "failed"
  /** The check by ID couldn't reach the server either. */
  | "check_failed"
  | "conflict"
  | "signed_out"
  | "no_access"
  | "saved";

function Session({
  userId,
  summaries,
  customs,
  initialDraft,
  initiallyStored,
  initialStoredRev,
}: Props & { initialDraft: LocalDraft; initiallyStored: boolean; initialStoredRev: number | null }) {
  const router = useRouter();
  const [draft, setDraft] = useState<LocalDraft>(initialDraft);
  const draftRef = useRef(draft);
  const [stored, setStored] = useState(initiallyStored);
  // A frozen finish held only in memory (storage refused it) is never sent
  // by itself: it waits for Try again to store it first (B9).
  const [phase, setPhase] = useState<Phase>(
    initialDraft.submission ? (initiallyStored ? "sending" : "store_failed") : "idle",
  );
  const [storeRefusals, setStoreRefusals] = useState(0);
  const [finishRowErrorsActive, setFinishRowErrorsActive] = useState(false);
  const [finishAttempt, setFinishAttempt] = useState(0);
  const [generalProblems, setGeneralProblems] = useState<string[]>([]);
  const [serverProblems, setServerProblems] = useState<string[]>([]);
  const [discarding, setDiscarding] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [openSet, setOpenSet] = useState<string | null>(null);
  // View-local manual collapse for completed exercise cards (#28); never persisted.
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  /** The revision storage holds of this draft, as this tab last wrote or read it. */
  const storedRev = useRef(initialStoredRev);
  /** Another tab changed, finished or discarded this workout: this one stops. */
  const [stale, setStale] = useState<"changed" | "gone" | null>(null);
  const staleRef = useRef(false);

  const markStale = useCallback(() => {
    staleRef.current = true;
    setStale(readDraft(userId).status === "none" ? "gone" : "changed");
  }, [userId]);

  /** Writes over the revision this tab last stored, never over another tab's. */
  const store = useCallback(
    (nextDraft: LocalDraft): WriteResult => {
      const result = writeDraft(userId, nextDraft, storedRev.current);
      if (result === "stale") {
        markStale();
        return result;
      }
      if (result === "stored") storedRev.current = nextDraft.rev;
      setStored(result === "stored");
      return result;
    },
    [markStale, userId],
  );

  /** Applies a change and stores it; null when nothing changed. */
  const dispatch = useCallback(
    (action: DraftAction): WriteResult | null => {
      if (staleRef.current) return "stale";
      const previous = draftRef.current;
      const now = Date.now();
      let next = applyDraftAction(previous, action, { now, newKey: () => crypto.randomUUID() });
      if (next === previous) return null;
      next = { ...next, rev: previous.rev + 1 };
      const result = store(next);
      // The other tab's copy is newer: this change is dropped, not written over it.
      if (result === "stale") return result;
      const reopenKey = action.type === "undo" && previous.undo?.kind === "set" ? previous.undo.exercise_key : null;
      draftRef.current = next;
      setDraft(next);
      setCollapsed((current) => reconcileCollapsed(current, next, reopenKey));
      setNow(now);
      return result;
    },
    [store],
  );

  // Another tab wrote or removed this workout.
  useEffect(() => {
    const key = draftKey(userId);
    const onStorage = (event: StorageEvent) => {
      // Every event re-reads, so "changed" becomes "gone" once the other tab finishes.
      if (event.key === key || event.key === null) markStale();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [markStale, userId]);

  const settle = useCallback(
    (result: Awaited<ReturnType<typeof finishWorkout>> | Awaited<ReturnType<typeof checkFinish>>, checking: boolean) => {
      switch (result.status) {
        case "saved":
          clearDraft(userId, draftRef.current.id, storedRev.current);
          setPhase("saved");
          router.replace("/?saved=1");
          return;
        case "absent":
        case "invalid":
          // Nothing was stored under this ID: back to editing, unchanged.
          dispatch({ type: "unlock" });
          setServerProblems("problems" in result ? result.problems : []);
          setPhase("idle");
          return;
        case "conflict":
          setPhase("conflict");
          return;
        case "denied":
          setPhase(result.signedOut ? "signed_out" : "no_access");
          return;
        case "error":
          setPhase(checking ? "check_failed" : "failed");
          return;
      }
    },
    [dispatch, router, userId],
  );

  const send = useCallback(
    async (workout: Workout) => {
      let result: Awaited<ReturnType<typeof finishWorkout>>;
      try {
        result = await finishWorkout(workout);
      } catch {
        result = { status: "error" };
      }
      settle(result, false);
    },
    [settle],
  );

  // A finish frozen and stored before a reload is retried once by itself (ADR-013).
  useEffect(() => {
    const submission = initialDraft.submission;
    if (!submission || !initiallyStored) return;
    finishWorkout(submission)
      .catch(() => ({ status: "error" }) as const)
      .then((result) => settle(result, false));
  }, [initialDraft, initiallyStored, settle]);

  const timer = draft.timer;
  const hasTimer = timer !== null;
  const hasSubmission = draft.submission !== null;
  const startedAt = draft.started_at;
  // Keep the clock ticking between rests and across visibility changes (#25);
  // stop only when a frozen submission fixes the elapsed duration.
  useEffect(() => {
    if (hasSubmission) return;
    const startedMs = Date.parse(startedAt);
    const tick = () => {
      const current = Date.now();
      if (hasTimer || Number.isNaN(startedMs)) {
        setNow(current);
        return;
      }
      setNow((previous) => {
        const nextSec = Math.max(0, Math.floor((current - startedMs) / 1000));
        const prevSec = Math.max(0, Math.floor((previous - startedMs) / 1000));
        return nextSec === prevSec ? previous : current;
      });
    };
    const onVisibility = () => setNow(Date.now());
    const id = window.setInterval(tick, 500);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [hasSubmission, hasTimer, startedAt]);

  const undo = draft.undo;
  const locked = draft.submission !== null || stale !== null;
  const elapsedText = formatElapsed(workoutElapsed(draft, now));
  const rows = useMemo(() => rowComparisons(draft, summaries), [draft, summaries]);
  const summary = summarizeDraft(draft);

  function finish() {
    setServerProblems([]);
    const built = buildSubmission(draftRef.current, Date.now());
    if (!built.ok) {
      const hasRowProblems = built.problems.some((problem) => problem.set_key !== null);
      setFinishRowErrorsActive(hasRowProblems);
      setGeneralProblems(built.problems.filter((problem) => problem.set_key === null).map((problem) => problem.message));
      setFinishAttempt((n) => n + 1);
      const first = built.problems.find((problem) => problem.set_key);
      if (first) document.getElementById(`set-${first.set_key}`)?.scrollIntoView({ block: "center" });
      return;
    }
    setFinishRowErrorsActive(false);
    setGeneralProblems([]);
    // Frozen and stored before it is sent (B9): a copy that is only in memory
    // can't be retried after a reload, so it isn't sent without a yes.
    const result = dispatch({ type: "submit", workout: built.workout });
    if (result === "stale") return;
    if (result !== "stored") {
      setPhase("store_failed");
      return;
    }
    setPhase("sending");
    void send(built.workout);
  }

  function storeAgain() {
    const submission = draftRef.current.submission;
    if (!submission) return;
    const result = store(draftRef.current);
    if (result !== "stored") {
      setStoreRefusals((n) => n + 1);
      return;
    }
    setPhase("sending");
    void send(submission);
  }

  function keepEditing() {
    dispatch({ type: "unlock" });
    setPhase("idle");
  }

  function retry() {
    const submission = draftRef.current.submission;
    if (!submission) return;
    setPhase("sending");
    void send(submission);
  }

  async function backToEditing() {
    const submission = draftRef.current.submission;
    if (!submission) return;
    setPhase("checking");
    let result: Awaited<ReturnType<typeof checkFinish>>;
    try {
      result = await checkFinish(submission);
    } catch {
      result = { status: "error" };
    }
    settle(result, true);
  }

  function discard() {
    setDiscarding(false);
    if (!clearDraft(userId, draftRef.current.id, storedRev.current)) {
      markStale();
      return;
    }
    router.replace("/");
  }

  function setRest(entry: LocalExercise, seconds: number) {
    const rest = clampRest(seconds);
    const result = dispatch({ type: "set_rest", exercise: entry.key, rest_sec: rest });
    if (result !== null && result !== "stale") writeRestDefault(userId, entry.exercise_id, rest);
  }

  function toggleCardCollapsed(entry: LocalExercise) {
    const collapsing = !collapsed.has(entry.key) && isExerciseComplete(entry);
    setCollapsed((current) => toggleCollapsed(current, entry));
    if (collapsing && openSet && entry.sets.some((set) => set.key === openSet)) {
      setOpenSet(null);
    }
  }

  const rowProblems = useMemo(
    () => (finishRowErrorsActive ? checkedRowProblems(draft).length : 0),
    [draft, finishRowErrorsActive],
  );
  const discarded = discardedText(summary.done_sets);
  const catalogue = useMemo(
    () =>
      [...CATALOGUE.values()].flatMap((entry) => {
        const definition = entry.historical ? undefined : catalogueDefinition(entry.id);
        return definition ? [definition] : [];
      }),
    [],
  );
  // New custom exercises in this draft join the ones from finished workouts.
  const pickable = useMemo(() => {
    const byId = new Map(customs.map((entry) => [entry.id, entry]));
    for (const entry of draft.exercises) {
      if (CATALOGUE.has(entry.exercise_id) || byId.has(entry.exercise_id)) continue;
      const base = { id: entry.exercise_id, label: entry.label, unit_label: entry.unit_label };
      byId.set(
        entry.exercise_id,
        entry.metric_type === "duration"
          ? { ...base, metric_type: "duration", timing: entry.timing }
          : { ...base, metric_type: entry.metric_type },
      );
    }
    return [...byId.values()].sort((a, b) => a.label.localeCompare(b.label, "en"));
  }, [customs, draft.exercises]);

  return (
    <Frame>
      <header className="grid grid-cols-[6rem_minmax(0,1fr)_6rem] items-center gap-x-2 gap-y-1">
        <NavLink
          href="/"
          className={`${buttonQuiet} max-w-full justify-self-start text-left leading-5`}
          pendingLabel="Opening Home…"
        >
          ← Home
        </NavLink>
        <h1 className="min-w-0 text-center text-lg leading-tight font-semibold wrap-anywhere">{draft.title}</h1>
        <p className="justify-self-end text-right text-base font-medium tabular-nums text-neutral-600 dark:text-neutral-400">
          <span className="sr-only">Elapsed </span>
          {elapsedText}
        </p>
        {stale ? null : (
          <SaveStatus
            phase={phase}
            locked={locked}
            stored={stored}
            onRetryDevice={() => store(draftRef.current)}
          />
        )}
      </header>

      {stale ? (
        <div role="alert" className="flex flex-col gap-3 rounded-lg border-2 border-amber-600 p-3">
          <p className="font-semibold">
            {stale === "gone"
              ? "This workout was finished or discarded in another tab."
              : "This workout changed in another tab."}
          </p>
          <p>This tab stopped so it can&apos;t overwrite the other one. Reload to see the latest.</p>
          <button type="button" className={`${buttonPrimary} self-start`} onClick={() => window.location.reload()}>
            Reload
          </button>
        </div>
      ) : !stored ? (
        <p role="alert" className="rounded-lg border-2 border-amber-600 p-3">
          This device didn&apos;t store the workout, so a reload or a closed tab loses it. Keep this page open until
          you finish.
        </p>
      ) : null}

      <fieldset disabled={locked} className="flex min-w-0 flex-col gap-4">
        <legend className="sr-only">Exercises</legend>
        {draft.exercises.map((entry, i) => (
          <Fragment key={entry.key}>
            {undo?.kind === "exercise" && undo.index === i ? (
              <UndoRow text={`${undo.exercise.label} removed`} dispatch={dispatch} />
            ) : null}
            <ExerciseCard
              entry={entry}
              rows={rows[i] ?? []}
              summary={summaries[entry.exercise_id]}
              undo={undo}
              openSet={openSet}
              collapsed={collapsed.has(entry.key)}
              locked={locked}
              finishAttempt={finishAttempt}
              dispatch={dispatch}
              onRest={(seconds) => setRest(entry, seconds)}
              onToggleActions={(key) => setOpenSet((open) => (open === key ? null : key))}
              onToggleCollapsed={() => toggleCardCollapsed(entry)}
            />
          </Fragment>
        ))}
        {undo?.kind === "exercise" && undo.index >= draft.exercises.length ? (
          <UndoRow text={`${undo.exercise.label} removed`} dispatch={dispatch} />
        ) : null}

        {draft.exercises.length === 0 ? (
          <p className="text-neutral-700 dark:text-neutral-300">No exercises yet. Add the first one below.</p>
        ) : null}
        <ExercisePicker
          catalogue={catalogue}
          customs={pickable}
          onAdd={(exercise) =>
            dispatch({
              type: "add_exercise",
              exercise,
              previous: summaries[exercise.id]?.previous ?? null,
              rest_sec: readRestDefaults(userId)[exercise.id],
            })
          }
        />

        <label className="flex flex-col gap-1">
          <span className="font-medium">Note</span>
          <textarea
            className="min-h-20 rounded-md border border-neutral-400 bg-white p-2 dark:border-neutral-600 dark:bg-neutral-900"
            value={draft.note}
            onChange={(event) => dispatch({ type: "set_note", text: event.target.value })}
          />
        </label>
      </fieldset>

      <section aria-label="Finish" className="flex flex-col gap-3 border-t border-neutral-300 pt-4 dark:border-neutral-700">
        {stale ? null : locked ? (
          <FinishStatus
            phase={phase}
            onRetry={retry}
            onBackToEditing={backToEditing}
            onStoreAgain={storeAgain}
            storeRefusals={storeRefusals}
            onKeepEditing={keepEditing}
          />
        ) : (
          <>
            {rowProblems > 0 || generalProblems.length > 0 || serverProblems.length > 0 ? (
              <div role="alert" className="flex flex-col gap-1 font-medium text-red-700 dark:text-red-400">
                {rowProblems > 0 ? (
                  <p>
                    {rowProblems === 1
                      ? "One checked set needs a valid value. It's marked above; fix it or uncheck it."
                      : `${rowProblems} checked sets need valid values. They're marked above; fix or uncheck them.`}
                  </p>
                ) : null}
                {generalProblems.map((message) => (
                  <p key={message}>{message}</p>
                ))}
                {serverProblems.length > 0 ? (
                  <p>The server didn&apos;t accept this workout, so nothing was saved: {serverProblems.join("; ")}</p>
                ) : null}
              </div>
            ) : null}
            <button type="button" className={buttonPrimary} onClick={finish}>
              Finish workout
            </button>
            <p className="text-sm text-neutral-600 dark:text-neutral-400">
              {finishHint(summary.done_sets)}
            </p>
          </>
        )}
        {stale ? null : discarding ? (
          <ConfirmPanel confirmLabel="Discard workout" onConfirm={discard} onCancel={() => setDiscarding(false)}>
            <p className="font-semibold">Discard this workout?</p>
            <p>
              {locked
                ? `Its save isn't confirmed, so it may not be in your history. ${discarded}`
                : `${discarded} Nothing is saved to your history.`}
            </p>
          </ConfirmPanel>
        ) : phase === "sending" || phase === "checking" || phase === "saved" ? null : (
          <button type="button" className={`${buttonQuiet} self-start`} onClick={() => setDiscarding(true)}>
            Discard workout…
          </button>
        )}
      </section>

      <BottomBar timer={locked ? null : timer} now={now} dispatch={dispatch} />
    </Frame>
  );
}

function SaveStatus({
  phase,
  locked,
  stored,
  onRetryDevice,
}: {
  phase: Phase;
  locked: boolean;
  stored: boolean;
  onRetryDevice: () => void;
}) {
  let text: ReactNode;
  if (phase === "saved") text = "✓ Saved to history";
  else if (phase === "sending" || phase === "checking") text = "Saving…";
  else if (locked) text = "⚠ Not saved yet";
  else if (stored) return null;
  else {
    return (
      <button
        type="button"
        className={`${buttonQuiet} col-span-full justify-self-end text-sm text-amber-800 dark:text-amber-300`}
        onClick={onRetryDevice}
      >
        ⚠ Couldn&apos;t save — Retry
      </button>
    );
  }
  return (
    <p role="status" className="col-span-full text-right text-sm font-medium">
      {text}
    </p>
  );
}

function FinishStatus({
  phase,
  onRetry,
  onBackToEditing,
  onStoreAgain,
  onKeepEditing,
  storeRefusals,
}: {
  phase: Phase;
  onRetry: () => void;
  onBackToEditing: () => void;
  onStoreAgain: () => void;
  onKeepEditing: () => void;
  storeRefusals: number;
}) {
  switch (phase) {
    case "store_failed":
      return (
        <div role="alert" className="flex flex-col gap-3">
          <p className="font-semibold">Not sent: this device couldn&apos;t store the finished workout first.</p>
          <p>
            It&apos;s sent only once it&apos;s stored, so a lost connection can never leave it half saved. Keep this
            tab open: it holds the latest workout. Free some space on the phone, then try again.
          </p>
          {storeRefusals > 0 ? (
            <p className="font-medium">
              Still not stored ({storeRefusals} {storeRefusals === 1 ? "try" : "tries"}).
            </p>
          ) : null}
          <div className="flex flex-wrap gap-3">
            <button type="button" className={buttonPrimary} onClick={onStoreAgain}>
              Try again
            </button>
            <button type="button" className={buttonSecondary} onClick={onKeepEditing}>
              Back to editing
            </button>
          </div>
        </div>
      );
    case "saved":
      return <p role="status">✓ Saved to your history. Opening Home…</p>;
    case "sending":
    case "idle":
      return <p role="status">Saving to your history…</p>;
    case "checking":
      return <p role="status">Checking whether it was saved…</p>;
    case "conflict":
      return (
        <div role="alert" className="flex flex-col gap-1">
          <p className="font-semibold">A different workout with this ID is already in your history.</p>
          <p>Nothing was overwritten, and this device keeps its copy until you discard it.</p>
        </div>
      );
    case "signed_out":
      return (
        <div role="alert" className="flex flex-col gap-3">
          <p>
            You&apos;re signed out. Sign in again: this workout stays on this device, and the save is retried when you
            open it.
          </p>
          <Link href="/login" className={`${buttonPrimary} self-start`}>
            Sign in
          </Link>
        </div>
      );
    case "no_access":
      return <p role="alert">This account can&apos;t save workouts. The workout stays on this device.</p>;
    case "failed":
    case "check_failed":
      return (
        <div role="alert" className="flex flex-col gap-3">
          <p className="font-semibold">Couldn&apos;t save — the workout is kept on this device.</p>
          {phase === "check_failed" ? (
            <p>The server couldn&apos;t be reached to check either, so editing stays locked. Try again with signal.</p>
          ) : (
            <p>Retry sends the same workout, so it can&apos;t be saved twice.</p>
          )}
          <div className="flex flex-wrap gap-3">
            <button type="button" className={buttonPrimary} onClick={onRetry}>
              Retry
            </button>
            <button type="button" className={buttonSecondary} onClick={onBackToEditing}>
              Back to editing
            </button>
          </div>
        </div>
      );
  }
}
