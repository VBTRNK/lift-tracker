"use client";

import { useRouter } from "next/navigation";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { finishWorkout } from "@/app/actions/workouts";
import { UnreadableDraft } from "@/components/kept-draft";
import { ExerciseCard, UndoRow } from "@/components/logger/exercise-card";
import { BottomBar } from "@/components/logger/bottom-bar";
import { ExercisePicker } from "@/components/logger/exercise-picker";
import { NavLink } from "@/components/nav-link";
import { useGo, useOffline } from "@/components/offline-mode";
import { useSession } from "@/components/session-gate";
import { buttonPrimary, buttonQuiet, buttonSecondary } from "@/components/styles";
import { ConfirmPanel, useIsClient } from "@/components/ui";
import { rowComparisons } from "@/domain/comparisons";
import { LOGGABLE_CATALOGUE, withOpenExercises, type ExerciseDefinition } from "@/domain/exercises";
import {
  applyDraftAction,
  buildSubmission,
  checkedRowProblems,
  clampRest,
  discardedText,
  finishHint,
  isExerciseComplete,
  nextRevision,
  reconcileCollapsed,
  summarizeDraft,
  toggleCollapsed,
  workoutElapsed,
  type DraftAction,
  type LocalDraft,
  type LocalExercise,
  type LocalSet,
} from "@/domain/draft";
import { formatElapsed } from "@/domain/format";
import { progressionCue } from "@/domain/progression";
import {
  createHoldTimer,
  holdDuration,
  holdPhase,
  holdStillValid,
  holdVibration,
  type HoldStageKind,
  type HoldTimer,
} from "@/domain/hold-timer";
import type { ExerciseSummaries } from "@/domain/summaries";
import type { Workout } from "@/domain/types";
import { editDraft, HANDOVER_PATIENCE_MS, whenNobodyEdits } from "@/lib/draft-editor";
import {
  clearDraft,
  draftKey,
  hasUnstoredDraft,
  readDraft,
  readRestDefaults,
  storeUnstoredDraft,
  writeDraft,
  writeRestDefault,
  type WriteResult,
} from "@/lib/draft-storage";
import { savedHref } from "@/lib/history-navigation";

/** How long a send may go unanswered before Try again is offered (ADR-008). */
const SEND_PATIENCE_MS = 10_000;

interface Props {
  userId: string;
  summaries: ExerciseSummaries;
  /** Exercises outside the catalogue found in finished workouts (ADR-014). */
  customs: ExerciseDefinition[];
}

/** The active workout (§4). Opens only this owner's draft on this device. */
export function Logger(props: Props) {
  const isClient = useIsClient();
  return isClient ? <LoggerOpening {...props} /> : <Opening />;
}

function Opening() {
  return (
    <Frame>
      <p className="text-neutral-600 dark:text-neutral-400">Opening the workout on this device…</p>
    </Frame>
  );
}

/** Whether this tab is the one that edits (ADR-013). */
interface Editor {
  held: boolean;
  /** The same, up to date inside an event that comes before the next render. */
  now: () => boolean;
  take: () => void;
  /** Sets what stores the latest version before a newer tab gets the editing. */
  onAsked: (store: () => boolean) => void;
}

/** Reads the draft only once no other tab is editing it, so it is their last version. */
function LoggerOpening(props: Props) {
  const { userId } = props;
  const [state, setState] = useState<"opening" | "waiting" | "held" | "lost">("opening");
  const [turn, setTurn] = useState(0);
  const held = useRef(false);
  const mayLetGo = useRef(storeUnstoredDraft);
  const session = useSession();
  useEffect(() => {
    const set = (next: boolean) => {
      held.current = next;
      setState(next ? "held" : "lost");
    };
    const patience = window.setTimeout(() => setState((s) => (s === "opening" ? "waiting" : s)), HANDOVER_PATIENCE_MS);
    const close = editDraft(userId, {
      onHeld: () => set(true),
      onLost: () => set(false),
      // An ended session's page may not write, and nobody can go on in it (ADR-009).
      mayLetGo: () => session.ended() || mayLetGo.current(),
      onResume: () => setTurn((n) => n + 1),
    });
    return () => {
      window.clearTimeout(patience);
      held.current = false;
      close();
    };
  }, [session, turn, userId]);
  const now = useCallback(() => held.current, []);
  const onAsked = useCallback((store: () => boolean) => {
    mayLetGo.current = store;
  }, []);
  if (state === "opening") return <Opening />;
  if (state === "waiting") {
    return (
      <Frame>
        <h1 className="text-2xl font-semibold">Workout</h1>
        <div role="alert" className="flex flex-col gap-1 rounded-lg border-2 border-amber-600 p-3">
          <p className="font-semibold">This workout is open in another tab.</p>
          <p>Go back to that tab.</p>
        </div>
        <NavLink href="/" className={`${buttonQuiet} self-start`} pendingLabel="Opening Home…">
          ← Home
        </NavLink>
      </Frame>
    );
  }
  const editor = { held: state === "held", now, take: () => setTurn((n) => n + 1), onAsked };
  return <LoggerLoaded {...props} editor={editor} />;
}

function Frame({ children }: { children: ReactNode }) {
  return <main className="mx-auto flex w-full max-w-xl flex-col gap-4 px-2 pt-2 pb-48">{children}</main>;
}

function LoggerLoaded({ userId, summaries, customs, editor }: Props & { editor: Editor }) {
  const [read, setRead] = useState(() => readDraft(userId));
  if (read.status === "unreadable") {
    return (
      <Frame>
        <h1 className="text-2xl font-semibold">Workout</h1>
        <UnreadableDraft userId={userId} text={read.text} onChange={() => setRead(readDraft(userId))} />
        <NavLink href="/" className={`${buttonQuiet} self-start`} pendingLabel="Opening Home…">
          ← Home
        </NavLink>
      </Frame>
    );
  }
  if (read.status !== "draft") {
    return (
      <Frame>
        <h1 className="text-2xl font-semibold">No workout in progress</h1>
        <p>There is no workout in progress on this device. Start one from Home.</p>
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
      editor={editor}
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
  /** Failed or unanswered, so it may be stored. A late answer still counts. */
  | "unconfirmed"
  | "conflict"
  | "saved";

function Session({
  userId,
  summaries,
  customs,
  editor,
  initialDraft,
  initiallyStored,
  initialStoredRev,
}: Props & { editor: Editor; initialDraft: LocalDraft; initiallyStored: boolean; initialStoredRev: number | null }) {
  const router = useRouter();
  const go = useGo();
  /** On `/offline` nothing is sent: the live page sends a stored finish when it loads. */
  const offline = useOffline();
  const session = useSession();
  const [draft, setDraft] = useState<LocalDraft>(initialDraft);
  const draftRef = useRef(draft);
  const [stored, setStored] = useState(initiallyStored);
  // A frozen finish held only in memory (storage refused it) is never sent
  // by itself: it waits for Try again to store it first (B9).
  const [phase, setPhase] = useState<Phase>(
    !initialDraft.submission ? "idle" : !initiallyStored ? "store_failed" : offline ? "unconfirmed" : "sending",
  );
  const [storeRefusals, setStoreRefusals] = useState(0);
  const [finishRowErrorsActive, setFinishRowErrorsActive] = useState(false);
  const [finishAttempt, setFinishAttempt] = useState(0);
  const [generalProblems, setGeneralProblems] = useState<string[]>([]);
  const [serverProblems, setServerProblems] = useState<string[]>([]);
  const [discarding, setDiscarding] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  // Timed-hold countdown (#48): screen-only, never written to localStorage.
  const [hold, setHold] = useState<HoldTimer | null>(null);
  const [openSet, setOpenSet] = useState<string | null>(null);
  // View-local manual collapse for completed exercise cards (#28); never persisted.
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  /** The revision storage holds of this draft, as this tab last wrote or read it. */
  const storedRev = useRef(initialStoredRev);
  /** Another tab changed, finished or discarded this workout: this one stops. */
  const [stale, setStale] = useState<"changed" | "gone" | null>(null);
  const staleRef = useRef(false);
  /** One send at a time per page; a retry is a new page. */
  const inFlight = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const markStale = useCallback(() => {
    staleRef.current = true;
    setHold(null);
    setStale(readDraft(userId).status === "none" ? "gone" : "changed");
  }, [userId]);

  /** Writes over the revision this tab last stored, never over another tab's. */
  const store = useCallback(
    (nextDraft: LocalDraft): WriteResult => {
      if (session.ended()) return "stale";
      const result = writeDraft(userId, nextDraft, storedRev.current);
      if (result === "stale") {
        markStale();
        return result;
      }
      if (result === "stored") storedRev.current = nextDraft.rev;
      setStored(result === "stored");
      return result;
    },
    [markStale, session, userId],
  );

  const { now: editing, onAsked } = editor;
  // Nothing is written when the phone has it all, as after a finish or discard.
  // "stale" lets go as well: the phone then holds a version this tab may not write over.
  useEffect(() => {
    onAsked(() => !hasUnstoredDraft() || store(draftRef.current) !== "memory");
    return () => onAsked(storeUnstoredDraft);
  }, [onAsked, store]);

  /** Applies a change and stores it; null when nothing changed. */
  const dispatch = useCallback(
    (action: DraftAction): WriteResult | null => {
      if (staleRef.current || !editing()) return "stale";
      const previous = draftRef.current;
      const now = Date.now();
      let next = applyDraftAction(previous, action, { now, newKey: () => crypto.randomUUID() });
      if (next === previous) return null;
      next = nextRevision(previous, next);
      const result = store(next);
      // The other tab's copy is newer: this change is dropped, not written over it.
      if (result === "stale") return result;
      const reopenKey = action.type === "undo" && previous.undo?.kind === "set" ? previous.undo.exercise_key : null;
      draftRef.current = next;
      setDraft(next);
      setCollapsed((current) => reconcileCollapsed(current, next, reopenKey));
      setHold((current) => (current && holdStillValid(current, next, false) ? current : null));
      setNow(now);
      return result;
    },
    [editing, store],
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

  /** Removes the draft of a finish the server confirmed, while that waits for its turn. */
  const cleanUp = useRef<(() => void) | null>(null);
  const saved = useCallback(() => {
    const { id, source, template_revision } = draftRef.current;
    const rev = storedRev.current;
    const run = () => {
      if (cleanUp.current !== run) return;
      cleanUp.current = null;
      if (session.ended()) return;
      const gone = clearDraft(userId, id, rev);
      if (mounted.current) {
        setPhase("saved");
        router.replace(savedHref(id, source === "preset" ? template_revision : undefined));
      } else if (gone) {
        // Another screen is open: it stays, and one that shows the draft reads it again.
        window.dispatchEvent(new StorageEvent("storage", { key: draftKey(userId) }));
      }
    };
    cleanUp.current = run;
    // Only under the lock: another tab may be discarding this draft and starting the next (ADR-013).
    if (editing()) run();
    else whenNobodyEdits(userId, run);
  }, [editing, router, session, userId]);
  useEffect(() => {
    // `Use this tab` got the lock before the clean-up had its turn.
    if (editor.held) cleanUp.current?.();
  }, [editor.held]);

  const settle = useCallback(
    (result: Awaited<ReturnType<typeof finishWorkout>>) => {
      // This session ended meanwhile: its draft waits for the next sign-in.
      if (session.ended()) return;
      switch (result.status) {
        case "saved":
          saved();
          return;
        case "invalid":
          // Refused for good, so nothing is stored under this ID: back to editing, unchanged.
          // Without the lock it stays frozen, and the next send gets this answer again.
          if (dispatch({ type: "unlock" }) === "stale") {
            setPhase("unconfirmed");
            return;
          }
          setServerProblems(result.problems);
          setPhase("idle");
          return;
        case "conflict":
          setPhase("conflict");
          return;
        case "denied":
          session.end();
          return;
        case "error":
          setPhase("unconfirmed");
          return;
      }
    },
    [dispatch, saved, session],
  );

  const send = useCallback(
    async (workout: Workout) => {
      if (offline) {
        window.location.replace("/workout");
        return;
      }
      if (inFlight.current) return;
      inFlight.current = true;
      let result: Awaited<ReturnType<typeof finishWorkout>>;
      try {
        result = await finishWorkout(workout, session.id);
      } catch {
        result = { status: "error" };
      }
      inFlight.current = false;
      settle(result);
    },
    [offline, session, settle],
  );

  // A finish frozen and stored before this page loaded is sent once by itself
  // (ADR-013), but `/offline` never leaves by itself, so it can't loop.
  const sentOnLoad = useRef(false);
  useEffect(() => {
    if (offline || !initialDraft.submission || !initiallyStored || sentOnLoad.current) return;
    sentOnLoad.current = true;
    void send(initialDraft.submission);
  }, [initialDraft, initiallyStored, offline, send]);

  useEffect(() => {
    if (phase !== "sending") return;
    const id = window.setTimeout(() => setPhase("unconfirmed"), SEND_PATIENCE_MS);
    return () => window.clearTimeout(id);
  }, [phase]);

  const { undo, replaced } = draft;
  /** Why this tab doesn't edit: the draft moved on, or a newer tab has it. */
  const stopped = stale ?? (editor.held || phase === "saved" ? null : "elsewhere");
  const locked = draft.submission !== null || stopped !== null;
  const activeHold = hold && holdStillValid(hold, draft, locked) ? hold : null;
  const holdRunning = activeHold !== null && !activeHold.interrupted;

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

  // Run the hold timer against fixed stage end instants (#48, W3-15, W3-16).
  useEffect(() => {
    if (!activeHold || activeHold.interrupted) return;
    let settled = false;
    let boundaryId: number | null = null;
    let scheduledFor: number | null = null;
    const initial = holdPhase(activeHold, Date.now());
    let lastStage: HoldStageKind = initial.status === "running" ? initial.stage.kind : "prep";

    const interrupt = () => {
      if (settled) return;
      settled = true;
      setHold((current) => (current === activeHold ? { ...current, interrupted: true } : current));
    };

    const complete = () => {
      if (settled) return;
      settled = true;
      const cue = holdVibration("done");
      if (cue !== null) navigator.vibrate?.(cue);
      const entry = draftRef.current.exercises.find((e) => e.key === activeHold.exercise_key);
      const set = entry?.sets.find((s) => s.key === activeHold.set_key);
      if (entry && set && !set.done && set.duration.trim() === "") {
        dispatch({
          type: "set_value",
          exercise: activeHold.exercise_key,
          set: activeHold.set_key,
          field: "duration",
          text: String(activeHold.duration_sec),
        });
      }
      setHold((current) => (current === activeHold ? null : current));
    };

    const check = () => {
      if (settled) return;
      if (document.visibilityState !== "visible") {
        interrupt();
        return;
      }
      const current = Date.now();
      setNow(current);
      const currentPhase = holdPhase(activeHold, current);
      if (currentPhase.status === "done") {
        complete();
        return;
      }
      if (currentPhase.status === "running") {
        if (currentPhase.stage.kind !== lastStage) {
          lastStage = currentPhase.stage.kind;
          const cue = holdVibration(currentPhase.stage.kind);
          if (cue !== null) navigator.vibrate?.(cue);
        }
        if (scheduledFor !== currentPhase.stage.ends_at) {
          scheduledFor = currentPhase.stage.ends_at;
          if (boundaryId !== null) window.clearTimeout(boundaryId);
          boundaryId = window.setTimeout(check, Math.max(0, currentPhase.stage.ends_at - current) + 5);
        }
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === "hidden") interrupt();
    };

    if (document.visibilityState === "hidden") {
      boundaryId = window.setTimeout(interrupt, 0);
    } else if (initial.status === "running") {
      scheduledFor = initial.stage.ends_at;
      boundaryId = window.setTimeout(check, Math.max(0, initial.stage.ends_at - Date.now()) + 5);
    } else if (initial.status === "done") {
      boundaryId = window.setTimeout(check, 0);
    }
    const tickId = window.setInterval(check, 200);
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      settled = true;
      if (boundaryId !== null) window.clearTimeout(boundaryId);
      window.clearInterval(tickId);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [activeHold, dispatch]);

  // Keep the screen awake during an active hold where the browser allows it (W3-15).
  useEffect(() => {
    if (!holdRunning || typeof navigator === "undefined" || !("wakeLock" in navigator)) return;
    let active = true;
    let sentinel: WakeLockSentinel | null = null;
    navigator.wakeLock
      .request("screen")
      .then((lock) => {
        if (!active) {
          void lock.release().catch(() => {});
          return;
        }
        sentinel = lock;
      })
      .catch(() => {});
    return () => {
      active = false;
      if (sentinel) void sentinel.release().catch(() => {});
    };
  }, [holdRunning]);

  const elapsedText = formatElapsed(workoutElapsed(draft, now));
  const rows = useMemo(() => rowComparisons(draft, summaries), [draft, summaries]);
  const summary = summarizeDraft(draft);

  const startHold = useCallback(
    (entry: LocalExercise, set: LocalSet) => {
      if (locked || draftRef.current.timer !== null || holdRunning || set.done || entry.metric_type !== "duration") {
        return;
      }
      const duration = holdDuration(entry, set);
      if (duration === null) return;
      const current = Date.now();
      setNow(current);
      setHold(
        createHoldTimer(
          {
            exercise_key: entry.key,
            set_key: set.key,
            exercise_label: entry.label,
            timing: entry.timing,
            duration_sec: duration,
          },
          current,
        ),
      );
    },
    [holdRunning, locked],
  );

  function finish() {
    setHold(null);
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

  /**
   * A new page, not a second send from this one: that ends a hung request,
   * which Next.js would queue the next one behind. The page sends the same
   * stored finish once.
   */
  function tryAgain() {
    if (offline) window.location.replace("/workout");
    else window.location.reload();
  }

  /**
   * The move may become a full page load, which loses a copy that is only in
   * memory: it goes ahead once the phone has the latest version (ADR-013).
   */
  function leave(event: { preventDefault: () => void }) {
    if (stored || staleRef.current) return;
    if (store(draftRef.current) !== "stored") event.preventDefault();
  }

  function discard() {
    setDiscarding(false);
    if (session.ended() || !editing()) return;
    if (!clearDraft(userId, draftRef.current.id, storedRev.current)) {
      markStale();
      return;
    }
    go.replace("/");
  }

  function setRest(entry: LocalExercise, seconds: number) {
    const rest = clampRest(seconds);
    const result = dispatch({ type: "set_rest", exercise: entry.key, rest_sec: rest });
    if (result !== null && result !== "stale") writeRestDefault(userId, entry.exercise_id, rest);
  }

  /** The bar's ±15 s: this rest, and the exercise's own rest like its card's buttons (#76). */
  function adjustTimer(seconds: number) {
    const result = dispatch({ type: "timer_adjust", delta_sec: seconds });
    if (result === null || result === "stale") return;
    const { exercises, timer: adjusted } = draftRef.current;
    const entry = exercises.find((one) => one.key === adjusted?.exercise_key);
    if (entry) writeRestDefault(userId, entry.exercise_id, entry.rest_sec);
  }

  /** What an exercise brings from earlier workouts: its Previous, and its rest on this device. */
  const remembered = (exercise: ExerciseDefinition) => ({
    previous: summaries[exercise.id]?.previous ?? null,
    rest_sec: readRestDefaults(userId)[exercise.id],
  });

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
  // New custom exercises in this draft join the ones from finished workouts.
  const pickable = useMemo(() => withOpenExercises(customs, draft.exercises), [customs, draft.exercises]);

  return (
    <Frame>
      <header className="grid grid-cols-[6rem_minmax(0,1fr)_6rem] items-center gap-x-2 gap-y-1">
        <NavLink
          href="/"
          className={`${buttonQuiet} max-w-full justify-self-start text-left leading-5`}
          pendingLabel="Opening Home…"
          onNavigate={leave}
          offline={{ to: "/", className: "order-last col-span-full" }}
        >
          ← Home
        </NavLink>
        <h1 className="min-w-0 text-center text-lg leading-tight font-semibold wrap-anywhere">{draft.title}</h1>
        <p className="justify-self-end text-right text-base font-medium tabular-nums text-neutral-600 dark:text-neutral-400">
          <span className="sr-only">Elapsed </span>
          {elapsedText}
        </p>
        {stopped ? null : (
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
      ) : stopped ? (
        <div role="alert" className="flex flex-col gap-3 rounded-lg border-2 border-amber-600 p-3">
          <p className="font-semibold">This workout is open in another tab.</p>
          <button
            type="button"
            className={`${buttonPrimary} self-start`}
            onClick={() => {
              setHold(null);
              editor.take();
            }}
          >
            Use this tab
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
            {replaced?.key === entry.key ? (
              <UndoRow text={`${replaced.original.label} replaced`} dispatch={dispatch} />
            ) : null}
            <ExerciseCard
              entry={entry}
              cue={progressionCue(draft.prefill, entry, summaries[entry.exercise_id]?.previous ?? null)}
              rows={rows[i] ?? []}
              summary={summaries[entry.exercise_id]}
              undo={undo}
              openSet={openSet}
              collapsed={collapsed.has(entry.key)}
              first={i === 0}
              last={i === draft.exercises.length - 1}
              customs={pickable}
              locked={locked}
              restShowing={hasTimer}
              holdRunning={holdRunning}
              activeHoldSet={holdRunning && activeHold?.exercise_key === entry.key ? activeHold.set_key : null}
              finishAttempt={finishAttempt}
              dispatch={dispatch}
              onStartHold={(set) => startHold(entry, set)}
              onReplace={(substitute) =>
                dispatch({ type: "replace_exercise", exercise: entry.key, substitute, ...remembered(substitute) })
              }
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
          catalogue={LOGGABLE_CATALOGUE}
          customs={pickable}
          onAdd={(exercise) => dispatch({ type: "add_exercise", exercise, ...remembered(exercise) })}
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
        {stopped ? null : locked ? (
          <FinishStatus
            phase={phase}
            onTryAgain={tryAgain}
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
        {stopped ? null : discarding ? (
          <ConfirmPanel confirmLabel="Discard workout" onConfirm={discard} onCancel={() => setDiscarding(false)}>
            <p className="font-semibold">Discard this workout?</p>
            <p>
              {locked
                ? `Its save isn't confirmed, so it may not be in your history. ${discarded}`
                : `${discarded} Nothing is saved to your history.`}
            </p>
          </ConfirmPanel>
        ) : phase === "sending" || phase === "saved" ? null : (
          <button type="button" className={`${buttonQuiet} self-start`} onClick={() => setDiscarding(true)}>
            Discard workout…
          </button>
        )}
      </section>

      <BottomBar
        timer={locked ? null : timer}
        hold={locked ? null : activeHold}
        now={now}
        onAdjust={adjustTimer}
        onSkip={() => dispatch({ type: "timer_skip" })}
        onStopHold={() => setHold(null)}
      />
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
  else if (phase === "sending") text = "Saving…";
  else if (phase === "unconfirmed") text = "⚠ Save not confirmed";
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
  onTryAgain,
  onStoreAgain,
  onKeepEditing,
  storeRefusals,
}: {
  phase: Phase;
  onTryAgain: () => void;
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
    case "conflict":
      return (
        <div role="alert" className="flex flex-col gap-1">
          <p className="font-semibold">A different workout with this ID is already in your history.</p>
          <p>Nothing was overwritten, and this device keeps its copy until you discard it.</p>
        </div>
      );
    case "unconfirmed":
      return (
        <div role="alert" className="flex flex-col gap-3">
          <p className="font-semibold">Save not confirmed.</p>
          <button type="button" className={`${buttonPrimary} self-start`} onClick={onTryAgain}>
            Try again
          </button>
        </div>
      );
  }
}
