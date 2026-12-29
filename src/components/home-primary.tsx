"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition, type ReactNode, type Ref } from "react";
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
import { formatDayIn, formatTime } from "@/domain/format";
import {
  homePlaces,
  lastText,
  nextVariant,
  OTHER_LETTER,
  slotText,
  titleLetter,
  workoutLetter,
  type LastDone,
  type Place,
  type WeekWorkout,
} from "@/domain/home";
import { setsText, type SavedRecap } from "@/domain/recap";
import { slotExerciseDefinition, type Routine } from "@/domain/routines";
import type { RoutineKey } from "@/domain/types";
import { MAX_TITLE_LENGTH } from "@/domain/validate";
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
 * otherwise start the suggested preset, another one, or a custom workout
 * (ADR-014).
 */
export function HomePrimary(props: Props) {
  const isClient = useIsClient();
  if (!isClient) {
    return (
      <section aria-labelledby="primary-heading" className="flex flex-col">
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
    const draft = createDraft(withRests, crypto.randomUUID(), new Date().toISOString());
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
      <section aria-labelledby="primary-heading" className="flex flex-col">
        {top}
        <BigPlace
          label="Now"
          title={summary.title}
          text={summary.pending ? "Finished on this device." : startedText(summary, today)}
        >
          {summary.pending ? (
            <p className={`pt-1.5 ${errorText}`}>{read.stored ? "Save not confirmed" : "Not saved yet"}</p>
          ) : null}
        </BigPlace>
        {read.stored ? (
          <NavLink
            href="/workout"
            className={`${buttonBar} -mx-4 flex-row-reverse`}
            pendingLabel="Opening workout…"
            offline={{ to: "/workout", className: "ml-17" }}
            icon={<Icon name="forward" className="size-7" strokeWidth={2.4} />}
          >
            {summary.pending ? "Open to retry the save" : "Resume"}
          </NavLink>
        ) : (
          <UnstoredDraft opening={starting} onRetry={storeAgain} />
        )}
        {confirming && confirming.id === read.draft.id && confirming.rev === read.storedRev ? (
          <div className="mt-4">
            <ConfirmPanel confirmLabel="Discard workout" onConfirm={discard} onCancel={cancel}>
              <p>Discard this workout?</p>
              <p>
                {summary.pending
                  ? `Its save wasn't confirmed, so it may not be in your history. ${discarded}`
                  : `${discarded} Nothing was saved to your history.`}
              </p>
            </ConfirmPanel>
          </div>
        ) : (
          <button
            type="button"
            className="min-h-[54px] border-b border-line pl-20 text-left disabled:opacity-60"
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
          <div className="mt-4">
            <SignOutButton sessionId={session.id} />
          </div>
        ) : null}
      </section>
    );
  }

  if (read.status === "unreadable") {
    return (
      <section aria-labelledby="primary-heading" className="flex flex-col">
        {top}
        <BigPlace title="In progress" small />
        <UnreadableDraft userId={userId} text={read.text} onChange={() => setRead(readDraft(userId))} />
      </section>
    );
  }

  return (
    <section aria-labelledby="primary-heading" className="flex flex-col">
      {top}
      {saved ? (
        <div className="flex flex-col divide-y divide-line border-b-3 border-ink">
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

/** What this screen is about: the workout in large type, with its label in the left column. */
function BigPlace({
  label,
  title,
  text,
  small = false,
  headingRef,
  children,
}: {
  label?: string;
  title: string;
  text?: string;
  /** For words that aren't a workout's name. */
  small?: boolean;
  headingRef?: Ref<HTMLHeadingElement>;
  children?: ReactNode;
}) {
  return (
    <div className="grid grid-cols-[5rem_minmax(0,1fr)] items-baseline pt-4 pb-3">
      <span className="font-bold text-now-text">{label}</span>
      <h2
        id="primary-heading"
        ref={headingRef}
        tabIndex={-1}
        className={`${small ? "text-title" : "text-figure"} font-extrabold tracking-[-0.02em] wrap-anywhere`}
      >
        {title}
      </h2>
      <div className="col-start-2">
        {text ? <p className="pt-1.5 text-meta text-muted">{text}</p> : null}
        {children}
      </div>
    </div>
  );
}

const line = "grid grid-cols-[5rem_minmax(0,1fr)_auto] items-center text-left";
const swapSign = "size-[22px]";

/**
 * One workout in the big place with its exercises and Start, and a line for
 * each other one. A tap on a line only swaps them: nothing starts.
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
  /** The variants tapped so far, per routine: another workout in between keeps them. */
  const [variants, setVariants] = useState<Record<string, Record<string, string>>>({});
  const [title, setTitle] = useState("");
  /** What Start needs first; gone with the next change. */
  const [problem, setProblem] = useState<string | null>(null);
  const titleId = useId();
  const big = useRef<HTMLHeadingElement>(null);

  const { shown, isNext, lines } = homePlaces(routines, suggested, picked);
  const routine = shown === "custom" ? null : shown;
  const own = (routine && variants[routine.key]) ?? {};

  function pick(place: Place) {
    setPicked(place);
    setProblem(null);
  }

  // The tapped line is gone, and the big place may be above the screen.
  useEffect(() => {
    if (picked !== null) big.current?.focus();
  }, [picked]);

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
    // The message stands with the field, which can be above the screen.
    big.current?.scrollIntoView({ block: "nearest" });
  }

  const problemText = problem ? (
    <p role="alert" className={errorText}>
      {problem}
    </p>
  ) : null;

  return (
    <>
      {routinesError ? (
        <div role="alert" className="flex min-h-[62px] items-center gap-3 border-b border-line py-2">
          <p className="flex-1 font-semibold">Routines can&apos;t be loaded right now.</p>
          <div>
            <RetryButton />
          </div>
        </div>
      ) : null}
      {routine ? (
        <BigPlace
          label={isNext ? "Next" : undefined}
          title={routine.title}
          text={last[routine.key] ? lastText(last[routine.key], today) : undefined}
          headingRef={big}
        />
      ) : (
        <BigPlace
          title={shown === "custom" ? "Custom" : "Choose a workout"}
          small={shown === null}
          headingRef={big}
        />
      )}
      {routine ? (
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
      ) : null}
      {shown === "custom" ? (
        <div className="flex flex-col gap-1.5 pb-4 pl-20">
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
      ) : null}
      {shown ? (
        // Always in view: above the tabs while its own list is longer than the
        // screen, at the top once the other workouts below it have filled it.
        <div className="sticky top-0 bottom-[calc(72px+env(safe-area-inset-bottom))] z-10 -mx-4 flex flex-col bg-paper">
          {routine && problemText ? <div className="pt-1.5 pr-4 pb-2.5 pl-24">{problemText}</div> : null}
          {starting ? (
            <>
              <p role="status" className="sr-only">
                Opening workout…
              </p>
              <OpenOffline to="/workout" className="ml-21" />
            </>
          ) : null}
          <button type="button" className={buttonBar} disabled={starting} onClick={start}>
            {starting ? "Opening workout…" : "Start"}
            <Icon name="forward" className="size-7" strokeWidth={2.4} />
          </button>
        </div>
      ) : null}
      <div className={`flex flex-col divide-y divide-line border-b border-line ${shown ? "" : "border-t"}`}>
        {lines.map((one) =>
          one === "custom" ? null : (
            <PlaceLine
              key={one.routine.key}
              label={one.isNext ? "Next" : titleLetter(one.routine.title)}
              isNext={one.isNext}
              title={one.routine.title}
              date={last[one.routine.key] ? formatDayIn(last[one.routine.key].date, today) : null}
              disabled={starting}
              onPick={() => pick(one.routine.key)}
            />
          ),
        )}
        {invalidRoutines.map((bad) => (
          <div key={bad.key} role="alert" className="flex min-h-[62px] items-center gap-3 py-2">
            <p className="flex-1 font-semibold wrap-anywhere">{bad.title} couldn&apos;t be read.</p>
            {offline ? null : (
              <NavLink href="/settings" className={`${buttonSecondary} scroll-mt-20`} pendingLabel="Opening Settings…">
                Edit routines
              </NavLink>
            )}
          </div>
        ))}
        {lines.includes("custom") ? (
          <PlaceLine label={OTHER_LETTER} title="Custom" disabled={starting} onPick={() => pick("custom")} />
        ) : null}
      </div>
    </>
  );
}

function PlaceLine({
  label,
  isNext = false,
  title,
  date = null,
  disabled,
  onPick,
}: {
  label: string;
  isNext?: boolean;
  title: string;
  date?: string | null;
  disabled: boolean;
  onPick: () => void;
}) {
  return (
    // The margin keeps a focused line clear of a Start pinned at the top.
    <button type="button" className={`${line} min-h-[54px] scroll-mt-20 py-1.5`} disabled={disabled} onClick={onPick}>
      <span aria-hidden={!isNext} className={`font-bold ${isNext ? "text-now-text" : ""}`}>
        {label}
      </span>
      <span className="wrap-anywhere">{title}</span>
      <span className="flex items-center gap-2.5 pl-3 text-meta whitespace-nowrap text-muted">
        {date}
        <Icon name="swap" className={swapSign} />
        <span className="sr-only">Choose</span>
      </span>
    </button>
  );
}

/** Every exercise with its sets; one with variants is a button that takes the next one. */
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
    <ul className="flex flex-col divide-y divide-line border-t border-line pb-1">
      {routine.slots.map((slot) => {
        const choice = plan.choices.find((one) => one.slot === slot.slot);
        const sets = <span className="pr-2 text-meta font-semibold wrap-anywhere">{slotText(slot)}</span>;
        if (!choice) {
          const [id] = slot.exercise_ids;
          return (
            <li key={slot.slot} className={`${line} min-h-[44px] py-1`}>
              {sets}
              <span className="wrap-anywhere">{slotExerciseDefinition(slot, id)?.label ?? id}</span>
            </li>
          );
        }
        const current = chosen[choice.slot];
        return (
          <li key={slot.slot} className="flex flex-col">
            <button
              type="button"
              className={`${line} min-h-[44px] py-1`}
              disabled={disabled}
              onClick={() => onPick(choice.slot, nextVariant(choice, current))}
            >
              {sets}
              {current === null ? (
                <span className={`wrap-anywhere ${errorText}`}>Choose the {choice.label.toLowerCase()}</span>
              ) : (
                <span className="wrap-anywhere">{choice.options.find((option) => option.id === current)?.label}</span>
              )}
              <span className="pl-3">
                <Icon name="swap" className={swapSign} />
                {current === null ? null : <span className="sr-only">Swap</span>}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
