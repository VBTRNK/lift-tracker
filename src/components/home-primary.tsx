"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition, type Ref } from "react";
import { localDate } from "@/domain/attendance";
import {
  applyRestDefaults,
  chosenVariants,
  createDraft,
  customTemplate,
  discardedText,
  missingChoices,
  summarizeDraft,
  templateFromPlan,
  type DraftSummary,
  type DraftTemplate,
  type PresetPlan,
} from "@/domain/draft";
import { exerciseIcon } from "@/domain/exercise-icons";
import { withSecondsPerSet } from "@/domain/finish-estimate";
import { formatDay, formatDayIn, formatTarget, formatTime } from "@/domain/format";
import {
  homeRail,
  MAX_DRAFT_SQUARES,
  MAX_LOAD_STRIP_SETS,
  MAX_SLOT_SQUARES,
  routineTotalSets,
  slotText,
  variantControl,
  workoutLetter,
  type LastDone,
  type Place,
  type RailRoutine,
  type WeekWorkout,
} from "@/domain/home";
import { setsText, type SavedRecap } from "@/domain/recap";
import { slotExerciseDefinition, type Routine } from "@/domain/routines";
import type { RoutineKey } from "@/domain/types";
import { MAX_TITLE_LENGTH } from "@/domain/validate";
import { ExerciseIcon } from "@/components/exercise-icon";
import { HomeWeek, useToday } from "@/components/home-week";
import { Icon } from "@/components/icon";
import { UnreadableDraft, UnstoredDraft } from "@/components/kept-draft";
import { NavLink } from "@/components/nav-link";
import { OpenOffline, useGo, useOffline } from "@/components/offline-mode";
import { RetryButton } from "@/components/retry-button";
import { SavedBanner } from "@/components/saved-banner";
import { useSession } from "@/components/session-gate";
import { SignOutButton } from "@/components/sign-out-button";
import { buttonBar, buttonSecondary, errorText, field, noticeRule } from "@/components/styles";
import { TemplateUpdatePrompt } from "@/components/template-update-prompt";
import { ConfirmPanel, useIsClient } from "@/components/ui";
import { WorkoutOwner } from "@/components/workout-notification";
import { editDraft, HANDOVER_PATIENCE_MS } from "@/lib/draft-editor";
import {
  clearDraft,
  draftKey,
  readDraft,
  readRestDefaults,
  storeUnstoredDraft,
  writeDraft,
  type DraftRead,
} from "@/lib/draft-storage";
import { hasSavedParam, stripSavedParam } from "@/lib/history-navigation";
import type { TemplateUpdatePromptData } from "@/lib/routines";

interface Props {
  userId: string;
  routines: readonly Routine[];
  revisions: Readonly<Record<string, number>>;
  plans: Readonly<Record<string, PresetPlan>>;
  /** The next rotating routine; null before the first or when none rotate. */
  suggested: RoutineKey | null;
  /** Stored routines that failed read validation on live `/` (R2-N3). */
  invalidRoutines?: readonly { key: string; title: string }[];
  /** True when `loadRoutines` failed on live `/`, keeping Resume & Custom usable (R1-1). */
  routinesError?: boolean;
  /** The workout `?saved=` names; absent when it wasn't found, and on `/offline`. */
  recap?: SavedRecap | null;
  /** Post-workout template update prompt for live `/` only; absent on `/offline` (#33 W4-10). */
  templatePrompt?: TemplateUpdatePromptData | null;
  /** This week on live `/`; absent on `/offline`. */
  week?: {
    /** The day it was rendered on, YYYY-MM-DD. */
    today: string;
    workouts: readonly WeekWorkout[];
    /** The routines that exist, null when they couldn't be read. */
    routineKeys: readonly string[] | null;
  };
  /** When each routine was last done; absent on `/offline`. */
  last?: Readonly<Record<string, LastDone>>;
}

/**
 * Home below its title: this week, then its main action (§4 "Primary
 * action"). Resume this device's draft first, never replace it silently;
 * otherwise show the rotation rail and start the previewed preset or custom
 * workout (ADR-014).
 */
export function HomePrimary(props: Props) {
  const isClient = useIsClient();
  if (!isClient) {
    return (
      <section aria-labelledby="primary-heading" className="flex flex-1 flex-col">
        {props.week ? <HomeWeek workouts={props.week.workouts} rendered={props.week.today} /> : null}
        <h2 id="primary-heading" className="sr-only">
          Workout
        </h2>
        <p className="py-4 text-muted">Checking this device for a workout in progress…</p>
      </section>
    );
  }
  return (
    <>
      <WorkoutOwner userId={props.userId} />
      <Primary {...props} />
    </>
  );
}

function startedText({ started_at, done_sets }: DraftSummary, today: string): string {
  const date = localDate(started_at);
  const day = date === today ? "" : `${formatDayIn(date, today)}, `;
  return `Started ${day}${formatTime(started_at)}, ${setsText(done_sets)} done`;
}

function Primary({
  userId,
  routines,
  revisions,
  plans,
  suggested,
  invalidRoutines = [],
  routinesError = false,
  recap = null,
  templatePrompt = null,
  week,
  last = {},
}: Props) {
  const router = useRouter();
  const today = useToday(week?.today ?? "");
  const go = useGo();
  const offline = useOffline();
  const session = useSession();
  const searchParams = useSearchParams();
  // Latch one-shot save confirmation only when arriving with ?saved=<id> in the
  // actual URL, then strip `saved` and `rev` via replaceState so reload and
  // Back/Forward do not replay the banner or prompt (F14, #33 W4-10). On `/offline`
  // it is in the hash: the save was confirmed, and then Home didn't load.
  const [saved] = useState(() =>
    hasSavedParam(offline ? (window.location.hash.split("?")[1] ?? "") : searchParams.toString())
      ? { recap, templatePrompt: offline ? null : templatePrompt }
      : null,
  );
  const [read, setRead] = useState<DraftRead>(() => readDraft(userId));
  /** From the first tap on Discard until it is confirmed or cancelled. */
  const [discarding, setDiscarding] = useState(false);
  /** The draft and stored revision the open discard confirmation is about. */
  const [confirming, setConfirming] = useState<{ id: string; rev: number | null } | null>(null);
  /** The same inside an event, and only while this tab has the editing. */
  const target = useRef<{ id: string; rev: number | null } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [starting, startNavigation] = useTransition();

  useEffect(() => {
    if (offline) {
      if (window.location.hash.includes("?")) go.replace("/");
      return;
    }
    const nextUrl = stripSavedParam(
      window.location.pathname,
      window.location.search,
      window.location.hash,
    );
    if (nextUrl !== null) {
      // Pass `null`, not `window.history.state`: Next.js skips syncing its
      // router `canonicalUrl` when `state.__NA` is already set, which would
      // restore `?saved=&rev=` after a Server Action revalidates `/`.
      window.history.replaceState(null, "", nextUrl);
    }
  }, [go, offline]);

  // Prefetch /workout's static loading boundary even when no draft link is on
  // screen so warm Starts can show the destination skeleton immediately (#30).
  useEffect(() => {
    if (!offline) router.prefetch("/workout");
  }, [offline, router]);

  // Another tab started, changed, finished or discarded a workout: an open
  // discard confirmation was about what this tab showed, so it closes.
  useEffect(() => {
    const key = draftKey(userId);
    const onStorage = (event: StorageEvent) => {
      if (event.key !== key && event.key !== null) return;
      const next = readDraft(userId);
      setRead(next);
      const about = target.current;
      if (!about) {
        // Whatever it said was about a workout that is gone.
        if (next.status === "none") setNotice(null);
        return;
      }
      // The other tab's last write, which this question already includes.
      if (next.status === "draft" && next.draft.id === about.id && next.storedRev === about.rev) return;
      target.current = null;
      setConfirming(null);
      setDiscarding(false);
      setNotice("This workout changed in another tab, so Discard was cancelled. Check it first.");
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [userId]);

  // Another tab may have a version the phone refused to store. Like the logger,
  // Discard first gets the editing, which such a tab keeps, and then reads what
  // the question is about.
  useEffect(() => {
    if (!discarding) return;
    const stop = (text: string | null) => {
      target.current = null;
      setConfirming(null);
      setDiscarding(false);
      setNotice(text);
    };
    const elsewhere = "This workout is open in another tab. Go back to that tab.";
    const patience = window.setTimeout(() => stop(elsewhere), HANDOVER_PATIENCE_MS);
    const close = editDraft(userId, {
      onHeld: () => {
        window.clearTimeout(patience);
        const next = readDraft(userId);
        setRead(next);
        if (next.status !== "draft") return stop(null);
        target.current = { id: next.draft.id, rev: next.storedRev };
        setConfirming(target.current);
      },
      onLost: (asked) => stop(asked ? elsewhere : null),
      mayLetGo: () => session.ended() || storeUnstoredDraft(),
      onResume: () => {},
    });
    return () => {
      target.current = null;
      window.clearTimeout(patience);
      close();
    };
  }, [discarding, session, userId]);

  /** Only once the phone has the latest version: a move may become a full page load (ADR-013). */
  function open() {
    startNavigation(() => {
      go.push("/workout");
    });
  }

  function start(template: DraftTemplate) {
    if (starting || session.ended()) return;
    const withRests = applyRestDefaults(template, readRestDefaults(userId));
    const recent = plans[withRests.routine_key ?? ""]?.recent;
    const draft = createDraft(withSecondsPerSet(withRests, recent), crypto.randomUUID(), new Date().toISOString());
    // Never over a draft that exists, such as one another tab just started.
    // A refused write keeps the draft in memory, and this page offers Retry.
    const result = writeDraft(userId, draft, null);
    if (result !== "stored") {
      showStored(result === "stale");
      return;
    }
    open();
  }

  /** Shows what this device holds after a write that didn't land. */
  function showStored(stale: boolean) {
    const next = readDraft(userId);
    setRead(next);
    setNotice(
      stale && next.status === "draft"
        ? "A workout is already in progress on this device, started in another tab. Resume it, or discard it first."
        : null,
    );
  }

  function storeAgain() {
    if (read.status !== "draft" || session.ended()) return;
    const result = writeDraft(userId, read.draft, read.storedRev);
    if (result === "stored") open();
    else showStored(result === "stale");
  }

  function discard() {
    const about = target.current;
    cancel();
    if (!about || session.ended()) return;
    // Only the revision shown when the confirmation opened.
    if (!clearDraft(userId, about.id, about.rev)) {
      setRead(readDraft(userId));
      setNotice("This workout changed in another tab. Check it before you discard it.");
      return;
    }
    setNotice(null);
    setRead({ status: "none" });
  }

  function cancel() {
    setConfirming(null);
    setDiscarding(false);
  }

  const draftLetter =
    read.status === "draft" && localDate(read.draft.started_at) === today
      ? workoutLetter(read.draft, week?.routineKeys ?? null)
      : null;
  const top = (
    <>
      {week ? <HomeWeek workouts={week.workouts} rendered={week.today} draft={draftLetter} /> : null}
      {notice ? (
        <p role="alert" className={`my-3 ${noticeRule}`}>
          {notice}
        </p>
      ) : null}
    </>
  );

  if (read.status === "draft") {
    const summary = summarizeDraft(read.draft);
    const discarded = discardedText(summary.done_sets);
    return (
      <section aria-labelledby="primary-heading" className="flex flex-1 flex-col">
        {top}
        <div className="mt-3 flex flex-col gap-2 border-2 border-now p-4">
          <div className="flex items-center gap-1.5 text-small font-bold text-now-text">
            <span aria-hidden="true" className="size-2 bg-now" />
            Now
          </div>
          <h2 id="primary-heading" className="text-title font-extrabold tracking-[-0.02em] wrap-anywhere">
            {summary.title}
          </h2>
          <p className="text-meta text-muted">
            {summary.pending ? "Finished on this device." : startedText(summary, today)}
          </p>
          {summary.done_sets > 0 ? (
            <div aria-hidden="true" className="flex flex-wrap items-center gap-1 pt-1">
              {summary.done_sets <= MAX_DRAFT_SQUARES ? (
                Array.from({ length: summary.done_sets }, (_, i) => (
                  <span key={i} className="size-2.5 bg-ink" />
                ))
              ) : (
                <span className="inline-flex items-center gap-1.5 text-small font-bold text-muted tabular-nums">
                  <span className="size-2.5 bg-ink" />×{summary.done_sets}
                </span>
              )}
            </div>
          ) : null}
          {summary.pending ? (
            <p className={`pt-0.5 ${errorText}`}>
              {read.stored ? "Save not confirmed" : "Not saved yet"}
            </p>
          ) : null}
        </div>
        <div className="mt-3 flex flex-col gap-3">
          {read.stored ? (
            <NavLink
              href="/workout"
              className={`${buttonBar} flex-row-reverse`}
              pendingLabel="Opening workout…"
              offline={{ to: "/workout" }}
              icon={<Icon name="forward" className="size-6" strokeWidth={2.4} />}
            >
              {summary.pending ? "Open to retry the save" : `Resume ${summary.title}`}
            </NavLink>
          ) : (
            <UnstoredDraft opening={starting} onRetry={storeAgain} />
          )}
          {confirming && confirming.id === read.draft.id && confirming.rev === read.storedRev ? (
            <ConfirmPanel confirmLabel="Discard workout" onConfirm={discard} onCancel={cancel}>
              <p>Discard this workout?</p>
              <p>
                {summary.pending
                  ? `Its save wasn't confirmed, so it may not be in your history. ${discarded}`
                  : `${discarded} Nothing was saved to your history.`}
              </p>
            </ConfirmPanel>
          ) : (
            <button
              type="button"
              className="min-h-[48px] border-b border-line text-left font-medium disabled:opacity-60"
              disabled={discarding}
              onClick={() => {
                setNotice(null);
                setDiscarding(true);
              }}
            >
              Discard…
            </button>
          )}
          {/* Settings is out of reach until this is stored (move-guard.tsx), and its Sign out with it. */}
          {!read.stored && !offline && session.id ? (
            <div className="pt-1">
              <SignOutButton sessionId={session.id} />
            </div>
          ) : null}
        </div>
      </section>
    );
  }

  if (read.status === "unreadable") {
    return (
      <section aria-labelledby="primary-heading" className="flex flex-1 flex-col">
        {top}
        <h2 id="primary-heading" className="pt-4 pb-3 text-title font-extrabold tracking-[-0.02em]">
          In progress
        </h2>
        <UnreadableDraft userId={userId} text={read.text} onChange={() => setRead(readDraft(userId))} />
      </section>
    );
  }

  return (
    <section aria-labelledby="primary-heading" className="flex flex-1 flex-col">
      {top}
      {saved ? (
        <div className="flex shrink-0 flex-col divide-y divide-line border-b-3 border-ink">
          <SavedBanner recap={saved.recap} />
          {!offline && saved.templatePrompt ? (
            <TemplateUpdatePrompt prompt={saved.templatePrompt} />
          ) : null}
        </div>
      ) : null}
      <StartScreen
        routines={routinesError ? [] : routines}
        revisions={revisions}
        plans={plans}
        suggested={routinesError ? null : suggested}
        invalidRoutines={invalidRoutines}
        routinesError={routinesError}
        last={last}
        today={today}
        starting={starting}
        onStart={start}
      />
    </section>
  );
}

/**
 * Pictogram Signal v3 start screen: canonical `(position, key)` rotation rail
 * above the previewed workout (with `[+]` Custom pinned right), live exercise
 * pictograms and set-blocks on consistent 2-line rows, inline 2-variant
 * switches or collapsed pickers on the right, and a bottom-pinned Start bar.
 */
function StartScreen({
  routines,
  revisions,
  plans,
  suggested,
  invalidRoutines,
  routinesError,
  last,
  today,
  starting,
  onStart,
}: {
  routines: readonly Routine[];
  revisions: Readonly<Record<string, number>>;
  plans: Readonly<Record<string, PresetPlan>>;
  suggested: RoutineKey | null;
  invalidRoutines: readonly { key: string; title: string }[];
  routinesError: boolean;
  last: Readonly<Record<string, LastDone>>;
  today: string;
  starting: boolean;
  onStart: (template: DraftTemplate) => void;
}) {
  const offline = useOffline();
  const [picked, setPicked] = useState<Place | null>(null);
  /** The variants picked so far, per routine: switching routines in between keeps them. */
  const [variants, setVariants] = useState<Record<string, Record<string, string>>>({});
  const [title, setTitle] = useState("");
  /** What Start needs first; gone with the next change. */
  const [problem, setProblem] = useState<string | null>(null);
  const titleId = useId();
  const customHeading = useRef<HTMLHeadingElement>(null);
  const selectedTile = useRef<HTMLButtonElement>(null);

  const { shown, isNext, rotating, other } = homeRail(routines, suggested, picked);
  const routine = shown === "custom" ? null : shown;
  const own = (routine && variants[routine.key]) ?? {};

  // Bring the initially suggested tile into view when the rail overflows (R3-N1).
  useEffect(() => {
    selectedTile.current?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, []);

  function pick(place: Place, element?: HTMLElement | null) {
    setPicked(place);
    setProblem(null);
    element?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }

  function start() {
    if (routine) {
      const plan = plans[routine.key];
      const template = templateFromPlan(routine, plan, own, revisions[routine.key] ?? 0);
      if (template) return onStart(template);
      const missing = missingChoices(plan, own).map((choice) => choice.label.toLowerCase());
      return setProblem(`Choose the ${missing.join(" and ")} first.`);
    }
    const trimmed = title.trim();
    if (trimmed !== "" && [...trimmed].length <= MAX_TITLE_LENGTH) return onStart(customTemplate(trimmed));
    setProblem(trimmed === "" ? "Give the workout a title." : `At most ${MAX_TITLE_LENGTH} characters.`);
    customHeading.current?.scrollIntoView({ block: "nearest" });
  }

  const problemText = problem ? (
    <p role="alert" className={errorText}>
      {problem}
    </p>
  ) : null;

  const routineLast = routine ? last[routine.key] : undefined;
  const totalSets = routine ? routineTotalSets(routine) : 0;

  return (
    <div className="flex flex-1 flex-col">
      {routinesError ? (
        <div role="alert" className="flex min-h-[54px] shrink-0 items-center gap-3 border-b border-line py-2">
          <p className="flex-1 font-semibold">Routines can&apos;t be loaded right now.</p>
          <div>
            <RetryButton />
          </div>
        </div>
      ) : null}

      {/* Spatial rotation rail: [A] → [B] | [U]  [+] */}
      <div className="flex shrink-0 items-center justify-between gap-2 pt-2.5 pb-0.5">
        <div className="flex flex-1 items-center gap-1.5 overflow-x-auto pt-0.5 pb-2.5">
          {rotating.map((tile, index) => (
            <div key={tile.routine.key} className="flex shrink-0 items-center gap-1.5">
              {index > 0 ? (
                <Icon name="forward" className="size-3.5 shrink-0 text-muted" strokeWidth={2.2} />
              ) : null}
              <RailButton
                tile={tile}
                buttonRef={tile.isSelected ? selectedTile : undefined}
                last={last[tile.routine.key]}
                today={today}
                disabled={starting}
                onPick={(el) => pick(tile.routine.key, el)}
              />
            </div>
          ))}
          {other.length > 0 ? (
            <>
              {rotating.length > 0 ? (
                <span aria-hidden="true" className="mx-0.5 h-6 shrink-0 border-l border-line" />
              ) : null}
              {other.map((tile) => (
                <RailButton
                  key={tile.routine.key}
                  tile={tile}
                  last={last[tile.routine.key]}
                  today={today}
                  disabled={starting}
                  onPick={(el) => pick(tile.routine.key, el)}
                />
              ))}
            </>
          ) : null}
        </div>

        <div className="shrink-0 pt-0.5 pb-2.5">
          <button
            type="button"
            aria-pressed={shown === "custom"}
            disabled={starting}
            onClick={(event) => pick("custom", event.currentTarget)}
            className={`relative flex size-[46px] items-center justify-center border-2 focus-visible:-outline-offset-3 disabled:opacity-60 ${
              shown === "custom"
                ? "border-ink bg-ink text-paper [--focus:var(--paper)]"
                : "border-dashed border-ink bg-paper text-ink"
            }`}
          >
            <span className="sr-only">Custom workout</span>
            <Icon name="plus" className="size-5" strokeWidth={2.4} />
            {shown === "custom" ? (
              <span
                aria-hidden="true"
                className="absolute -bottom-[6px] left-1/2 size-2.5 -translate-x-1/2 rotate-45 bg-ink"
              />
            ) : null}
          </button>
        </div>
      </div>

      {/* Active workout stage */}
      {routine ? (
        <div
          className={`flex flex-1 flex-col border-t-3 pt-2 ${isNext ? "border-now" : "border-ink"}`}
        >
          <div className="flex items-baseline justify-between gap-2">
            <h2
              id="primary-heading"
              className="min-w-0 flex-1 text-title font-extrabold tracking-[-0.02em] wrap-anywhere"
            >
              {routine.title}
            </h2>
            {routineLast?.duration ? (
              <span className="inline-flex shrink-0 items-center gap-1 text-small font-bold text-muted tabular-nums">
                <Icon name="clock" className="size-3.5" strokeWidth={2.2} />
                {routineLast.duration}
              </span>
            ) : null}
          </div>

          {totalSets <= MAX_LOAD_STRIP_SETS ? (
            <div className="pt-1.5">
              <span className="sr-only">{setsText(totalSets)}</span>
              <div aria-hidden="true" className="flex flex-wrap items-center gap-x-2 gap-y-1">
                {routine.slots.map((slot) => (
                  <SetBlocks
                    key={slot.slot}
                    count={slot.sets}
                    optional={slot.kind === "optional"}
                  />
                ))}
              </div>
            </div>
          ) : (
            <p className="pt-1 text-small font-bold text-muted">{setsText(totalSets)}</p>
          )}

          <SlotLines
            routine={routine}
            plan={plans[routine.key]}
            picked={own}
            disabled={starting}
            onPick={(slot, id) => {
              setVariants((all) => ({ ...all, [routine.key]: { ...all[routine.key], [slot]: id } }));
              setProblem(null);
            }}
          />
        </div>
      ) : shown === "custom" ? (
        <div className="flex flex-1 flex-col">
          <div className="flex flex-col gap-3 border-2 border-dashed border-ink p-4">
            <div className="flex items-center gap-2.5">
              <span aria-hidden="true" className="flex size-8 items-center justify-center bg-fill">
                <Icon name="plus" className="size-5" strokeWidth={2.4} />
              </span>
              <h2
                id="primary-heading"
                ref={customHeading}
                className="text-title font-extrabold tracking-[-0.02em]"
              >
                Custom
              </h2>
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor={titleId} className="text-meta font-semibold text-muted">
                Title
              </label>
              <input
                id={titleId}
                className={field}
                value={title}
                autoComplete="off"
                aria-invalid={problem ? true : undefined}
                onChange={(event) => {
                  setTitle(event.target.value);
                  setProblem(null);
                }}
              />
              {problemText}
            </div>
          </div>
        </div>
      ) : (
        <div className="flex flex-1 flex-col border-t-3 border-ink pt-3">
          <h2 id="primary-heading" className="text-title font-extrabold tracking-[-0.02em]">
            Choose a workout
          </h2>
        </div>
      )}

      {invalidRoutines.length > 0 ? (
        <div className="mt-2 flex flex-col divide-y divide-line border-t border-b border-line">
          {invalidRoutines.map((bad) => (
            <div key={bad.key} role="alert" className="flex min-h-[54px] items-center gap-3 py-2">
              <p className="flex-1 font-semibold wrap-anywhere">{bad.title} couldn&apos;t be read.</p>
              {offline ? null : (
                <NavLink href="/settings" className={buttonSecondary} pendingLabel="Opening Settings…">
                  Edit routines
                </NavLink>
              )}
            </div>
          ))}
        </div>
      ) : null}

      {shown ? (
        // Bottom-pinned above the 72 px tab bar (ADR-014, B2): rests at the
        // bottom when everything fits and stays pinned on longer routines.
        <div className="sticky bottom-[calc(72px+env(safe-area-inset-bottom))] z-10 -mx-4 mt-auto flex flex-col bg-paper px-4 pt-2 pb-1">
          {routine && problemText ? <div className="pb-2">{problemText}</div> : null}
          {starting ? (
            <>
              <p role="status" className="sr-only">
                Opening workout…
              </p>
              <OpenOffline to="/workout" />
            </>
          ) : null}
          <button type="button" className={buttonBar} disabled={starting} onClick={start}>
            <span className="min-w-0 truncate">
              {starting ? "Opening workout…" : routine ? `Start ${routine.title}` : "Start custom workout"}
            </span>
            <Icon name="forward" className="size-6" strokeWidth={2.4} />
          </button>
        </div>
      ) : null}
    </div>
  );
}

function RailButton({
  tile,
  buttonRef,
  last,
  today,
  disabled,
  onPick,
}: {
  tile: RailRoutine;
  buttonRef?: Ref<HTMLButtonElement>;
  last?: LastDone;
  today: string;
  disabled: boolean;
  onPick: (element: HTMLButtonElement) => void;
}) {
  const lastShort = last ? formatDay(last.date) : null;
  const lastSpoken = last ? formatDayIn(last.date, today) : null;
  return (
    <button
      ref={buttonRef}
      type="button"
      aria-pressed={tile.isSelected}
      disabled={disabled}
      onFocus={(event) => event.currentTarget.scrollIntoView({ inline: "nearest", block: "nearest" })}
      onClick={(event) => onPick(event.currentTarget)}
      className={`relative flex min-h-[46px] min-w-[54px] shrink-0 flex-col items-center justify-center border-2 px-2 py-1 focus-visible:-outline-offset-3 disabled:opacity-60 ${
        tile.isSelected
          ? "border-ink bg-ink text-paper [--focus:var(--paper)]"
          : "border-line bg-paper text-ink"
      }`}
    >
      <span className="sr-only">
        {tile.routine.title}
        {tile.isNext ? ", next" : ""}
        {lastSpoken ? `, last ${lastSpoken}` : ""}
      </span>
      {tile.isNext ? <span aria-hidden="true" className="absolute inset-x-0 top-0 h-[4px] bg-now" /> : null}
      <span aria-hidden="true" className="mt-0.5 text-control leading-none font-extrabold">
        {tile.monogram}
      </span>
      {lastShort ? (
        <span
          aria-hidden="true"
          className={`mt-0.5 text-small leading-none font-semibold whitespace-nowrap ${
            tile.isSelected ? "opacity-75" : "text-muted"
          }`}
        >
          {lastShort}
        </span>
      ) : null}
      {tile.isSelected ? (
        <span
          aria-hidden="true"
          className="absolute -bottom-[6px] left-1/2 size-2.5 -translate-x-1/2 rotate-45 bg-ink"
        />
      ) : null}
    </button>
  );
}

/** Decorative set-blocks: solid ink for planned sets, hollow outline for optional sets. */
function SetBlocks({ count, optional }: { count: number; optional: boolean }) {
  return (
    <span className="inline-flex items-center gap-[3px]">
      {Array.from({ length: count }, (_, i) => (
        <span
          key={i}
          className={
            optional
              ? "inline-block size-[7px] border border-open"
              : "inline-block size-[7px] bg-ink"
          }
        />
      ))}
    </span>
  );
}

/**
 * Every exercise shares one 2-line left lockup (`ExerciseIcon` + name over
 * set-blocks and target), leaving the right lane strictly for variant controls.
 */
function SlotLines({
  routine,
  plan,
  picked,
  disabled,
  onPick,
}: {
  routine: Routine;
  plan: PresetPlan;
  picked: Readonly<Record<string, string>>;
  disabled: boolean;
  onPick: (slot: string, id: string) => void;
}) {
  const chosen = chosenVariants(plan, picked);
  return (
    <ul className="mt-2 flex flex-col divide-y divide-line border-t border-line">
      {routine.slots.map((slot) => {
        const choice = plan.choices.find((one) => one.slot === slot.slot);
        const current = choice ? chosen[choice.slot] : null;
        const activeId = choice ? (current ?? choice.options[0].id) : slot.exercise_ids[0];
        const definition = slotExerciseDefinition(slot, activeId);
        const iconName = exerciseIcon(activeId, definition?.metric_type ?? "weight_reps");
        const isOptional = slot.kind === "optional";
        const unchosen = choice !== undefined && current === null;
        const heading = choice ? choice.label : (definition?.label ?? activeId);
        const target = formatTarget(slot.target);
        const control = choice ? variantControl(choice.options) : null;

        return (
          <li
            key={slot.slot}
            className={`flex items-center gap-2.5 ${choice ? "min-h-[52px] py-1" : "min-h-[40px] py-1"}`}
          >
            <span
              aria-hidden="true"
              className={`flex size-8 shrink-0 items-center justify-center ${
                unchosen
                  ? "border-2 border-now text-now-text"
                  : isOptional
                    ? "border border-dashed border-line"
                    : "bg-empty"
              }`}
            >
              <ExerciseIcon name={iconName} size="xs" />
            </span>

            <div className="min-w-0 flex-1">
              <span
                className={`block leading-snug font-bold wrap-anywhere ${unchosen ? "text-now-text" : ""}`}
              >
                {heading}
              </span>
              <span className="sr-only">
                {slotText(slot)}
                {isOptional ? ", optional" : ""}
              </span>
              <span
                aria-hidden="true"
                className="mt-0.5 flex flex-wrap items-center gap-1.5 text-small leading-none font-bold text-muted tabular-nums"
              >
                {slot.sets <= MAX_SLOT_SQUARES ? (
                  <>
                    <SetBlocks count={slot.sets} optional={isOptional} />
                    <span>{target ?? setsText(slot.sets)}</span>
                  </>
                ) : (
                  <>
                    <SetBlocks count={1} optional={isOptional} />
                    <span>
                      ×{slot.sets}
                      {target ? ` · ${target}` : " sets"}
                    </span>
                  </>
                )}
              </span>
            </div>

            {choice && control ? (
              control.kind === "switch" ? (
                <div
                  role="group"
                  aria-label={choice.label}
                  className={`inline-flex shrink-0 border-2 ${unchosen ? "border-now" : "border-ink"}`}
                >
                  {choice.options.map((option, index) => {
                    const active = current === option.id;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        aria-pressed={active}
                        disabled={disabled}
                        onClick={() => onPick(choice.slot, option.id)}
                        className={`min-h-[44px] min-w-[44px] px-2.5 text-small font-bold whitespace-nowrap focus-visible:-outline-offset-3 disabled:opacity-60 ${
                          index > 0
                            ? unchosen
                              ? "border-l border-now"
                              : "border-l border-ink"
                            : ""
                        } ${
                          active
                            ? "bg-ink text-paper [--focus:var(--paper)]"
                            : unchosen
                              ? "bg-paper text-now-text"
                              : "bg-paper text-ink"
                        }`}
                      >
                        {control.labels[index]}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="relative shrink-0">
                  <select
                    aria-label={choice.label}
                    value={current ?? ""}
                    disabled={disabled}
                    onChange={(event) => {
                      if (event.target.value) onPick(choice.slot, event.target.value);
                    }}
                    className={`min-h-[44px] max-w-[174px] appearance-none border-2 pr-7 pl-2.5 text-small font-bold disabled:opacity-60 ${
                      unchosen
                        ? "border-now bg-paper text-now-text"
                        : "border-ink bg-fill text-ink"
                    }`}
                  >
                    {unchosen ? (
                      <option value="" disabled>
                        Choose…
                      </option>
                    ) : null}
                    {choice.options.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                  <Icon
                    name="open"
                    className={`pointer-events-none absolute top-1/2 right-1.5 size-4 -translate-y-1/2 ${
                      unchosen ? "text-now-text" : "text-ink"
                    }`}
                    strokeWidth={2.4}
                  />
                </div>
              )
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
