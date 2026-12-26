"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import {
  applyRestDefaults,
  chosenVariants,
  createDraft,
  customTemplate,
  discardedText,
  missingChoices,
  summarizeDraft,
  templateFromPlan,
  type DraftTemplate,
  type PresetPlan,
} from "@/domain/draft";
import { formatShortDate, formatTime } from "@/domain/format";
import type { Routine } from "@/domain/routines";
import type { RoutineKey } from "@/domain/types";
import { MAX_TITLE_LENGTH } from "@/domain/validate";
import { UnreadableDraft, UnstoredDraft } from "@/components/kept-draft";
import { NavLink } from "@/components/nav-link";
import { OpenOffline, useGo, useOffline } from "@/components/offline-mode";
import { RetryButton } from "@/components/retry-button";
import { SavedBanner } from "@/components/saved-banner";
import { useSession } from "@/components/session-gate";
import { buttonPrimary, buttonQuiet, buttonSecondary } from "@/components/styles";
import { TemplateUpdatePrompt } from "@/components/template-update-prompt";
import { ConfirmPanel, useIsClient } from "@/components/ui";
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
  recap?: { id: string; text: string } | null;
  /** Post-workout template update prompt for live `/` only; absent on `/offline` (#33 W4-10). */
  templatePrompt?: TemplateUpdatePromptData | null;
}

/**
 * Home's main action (§4 "Primary action"): resume this device's draft
 * first, never replace it silently; otherwise start the suggested preset,
 * the other one, or a custom workout (ADR-014).
 */
export function HomePrimary(props: Props) {
  const isClient = useIsClient();
  if (!isClient) {
    return (
      <section aria-labelledby="primary-heading" className="flex flex-col gap-3">
        <h2 id="primary-heading" className="sr-only">
          Workout
        </h2>
        <p className="text-neutral-600 dark:text-neutral-400">Checking this device for a workout in progress…</p>
      </section>
    );
  }
  return <Primary {...props} />;
}

function startedLabel(startedAt: string): string {
  const today = formatShortDate(new Date().toISOString());
  const day = formatShortDate(startedAt);
  return day === today ? `started ${formatTime(startedAt)}` : `started ${day}, ${formatTime(startedAt)}`;
}

type StartTarget = RoutineKey | "custom";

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
}: Props) {
  const router = useRouter();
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
  const [startingTarget, setStartingTarget] = useState<StartTarget | null>(null);
  const activeStart = starting ? startingTarget : null;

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

  function start(template: DraftTemplate, target: StartTarget) {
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
    setStartingTarget(target);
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

  const noticeBlock = notice ? (
    <p role="alert" className="rounded-lg border-2 border-amber-600 p-3">
      {notice}
    </p>
  ) : null;

  if (read.status === "draft") {
    const summary = summarizeDraft(read.draft);
    const checked = `${summary.done_sets} ${summary.done_sets === 1 ? "set" : "sets"} checked`;
    const discarded = discardedText(summary.done_sets);
    return (
      <section aria-labelledby="primary-heading" className="flex flex-col gap-3">
        <h2 id="primary-heading" className="text-lg font-semibold">
          {!summary.pending ? "In progress" : read.stored ? "Save not confirmed" : "Not saved yet"}
        </h2>
        {noticeBlock}
        <p>
          {summary.pending
            ? `${summary.title} was finished on this device.`
            : `${summary.title}, ${startedLabel(summary.started_at)}, ${checked}.`}
        </p>
        {read.stored ? (
          <NavLink
            href="/workout"
            className={buttonPrimary}
            pendingLabel="Opening workout…"
            offline={{ to: "/workout" }}
          >
            {summary.pending ? "Open to retry the save" : "Resume workout"}
          </NavLink>
        ) : (
          <UnstoredDraft opening={starting} onRetry={storeAgain} />
        )}
        {confirming && confirming.id === read.draft.id && confirming.rev === read.storedRev ? (
          <ConfirmPanel confirmLabel="Discard workout" onConfirm={discard} onCancel={cancel}>
            <p className="font-semibold">Discard this workout?</p>
            <p>
              {summary.pending
                ? `Its save wasn't confirmed, so it may not be in your history. ${discarded}`
                : `${discarded} Nothing was saved to your history.`}
            </p>
          </ConfirmPanel>
        ) : (
          <button
            type="button"
            className={`${buttonQuiet} self-start`}
            disabled={discarding}
            onClick={() => {
              setNotice(null);
              setDiscarding(true);
            }}
          >
            Discard workout…
          </button>
        )}
      </section>
    );
  }

  if (read.status === "unreadable") {
    return (
      <section aria-labelledby="primary-heading" className="flex flex-col gap-3">
        <h2 id="primary-heading" className="text-lg font-semibold">
          In progress
        </h2>
        <UnreadableDraft userId={userId} text={read.text} onChange={() => setRead(readDraft(userId))} />
      </section>
    );
  }

  const suggestedRoutine =
    !routinesError && suggested ? routines.find((routine) => routine.key === suggested) : undefined;

  return (
    <section aria-labelledby="primary-heading" className="flex flex-col gap-3">
      <h2 id="primary-heading" className="text-lg font-semibold">
        {suggestedRoutine ? `Next: ${suggestedRoutine.title}` : "Choose a workout"}
      </h2>
      {noticeBlock}
      {saved ? (
        <div className="flex flex-col gap-2">
          <SavedBanner recap={saved.recap} />
          {!offline && saved.templatePrompt ? (
            <TemplateUpdatePrompt prompt={saved.templatePrompt} />
          ) : null}
        </div>
      ) : null}
      {starting ? (
        <>
          <p role="status" className="text-sm font-medium text-neutral-600 dark:text-neutral-400">
            Opening workout…
          </p>
          <OpenOffline to="/workout" />
        </>
      ) : null}
      <StartOptions
        routines={routines}
        revisions={revisions}
        plans={plans}
        suggested={suggestedRoutine?.key ?? null}
        invalidRoutines={invalidRoutines}
        routinesError={routinesError}
        offline={offline}
        starting={starting}
        activeStart={activeStart}
        onStart={start}
      />
    </section>
  );
}

function StartOptions({
  routines,
  revisions,
  plans,
  suggested,
  invalidRoutines,
  routinesError,
  offline,
  starting,
  activeStart,
  onStart,
}: {
  routines: readonly Routine[];
  revisions: Readonly<Record<string, number>>;
  plans: Readonly<Record<string, PresetPlan>>;
  suggested: RoutineKey | null;
  invalidRoutines: readonly { key: string; title: string }[];
  routinesError: boolean;
  offline: boolean;
  starting: boolean;
  activeStart: StartTarget | null;
  onStart: (template: DraftTemplate, target: StartTarget) => void;
}) {
  const rotating = routines.filter((routine) => routine.in_rotation);
  const nonRotating = routines.filter((routine) => !routine.in_rotation);
  const orderedRotating = suggested
    ? [
        ...rotating.filter((routine) => routine.key === suggested),
        ...rotating.filter((routine) => routine.key !== suggested),
      ]
    : rotating;

  return (
    <div className="flex flex-col gap-4">
      {routinesError ? (
        <div role="alert" className="flex flex-col gap-3 rounded-xl border-2 border-amber-600 p-3">
          <p className="font-medium">Routines can&apos;t be loaded right now.</p>
          <RetryButton />
        </div>
      ) : (
        <>
          {orderedRotating.map((routine) => (
            <PresetStart
              key={routine.key}
              routine={routine}
              revision={revisions[routine.key] ?? 0}
              plan={plans[routine.key]}
              primary={suggested === null || routine.key === suggested}
              starting={starting}
              active={activeStart === routine.key}
              onStart={(template) => onStart(template, routine.key)}
            />
          ))}
          {invalidRoutines.map((bad) => (
            <div key={bad.key} role="alert" className="flex flex-col gap-2 rounded-xl border-2 border-amber-600 p-3">
              <p className="font-medium">{bad.title} couldn&apos;t be read.</p>
              {offline ? null : (
                <NavLink href="/routines" className={`${buttonQuiet} self-start`} pendingLabel="Opening routines…">
                  Edit routines
                </NavLink>
              )}
            </div>
          ))}
          {nonRotating.length > 0 ? (
            <details
              open={orderedRotating.length === 0}
              className="group rounded-xl border border-neutral-300 dark:border-neutral-700"
            >
              <summary className="flex min-h-[48px] cursor-pointer list-none items-center justify-between gap-3 px-3 font-medium focus-visible:outline-3 focus-visible:outline-emerald-500 [&::-webkit-details-marker]:hidden">
                Other templates
                <span
                  aria-hidden="true"
                  className="text-neutral-600 transition-transform group-open:rotate-180 dark:text-neutral-400"
                >
                  ▾
                </span>
              </summary>
              <div className="flex flex-col gap-3 border-t border-neutral-300 p-3 dark:border-neutral-700">
                {nonRotating.map((routine) => (
                  <PresetStart
                    key={routine.key}
                    routine={routine}
                    revision={revisions[routine.key] ?? 0}
                    plan={plans[routine.key]}
                    primary={false}
                    starting={starting}
                    active={activeStart === routine.key}
                    onStart={(template) => onStart(template, routine.key)}
                  />
                ))}
              </div>
            </details>
          ) : null}
        </>
      )}
      <CustomStart
        starting={starting}
        active={activeStart === "custom"}
        onStart={(template) => onStart(template, "custom")}
      />
      {offline ? null : (
        <NavLink href="/routines" className={`${buttonQuiet} self-start`} pendingLabel="Opening routines…">
          Edit routines
        </NavLink>
      )}
    </div>
  );
}

function PresetStart({
  routine,
  revision,
  plan,
  primary,
  starting,
  active,
  onStart,
}: {
  routine: Routine;
  revision: number;
  plan: PresetPlan;
  primary: boolean;
  starting: boolean;
  active: boolean;
  onStart: (template: DraftTemplate) => void;
}) {
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [asked, setAsked] = useState(false);
  const group = useId();
  const chosen = chosenVariants(plan, picked);
  const missing = missingChoices(plan, picked);

  function start() {
    const template = templateFromPlan(routine, plan, picked, revision);
    if (!template) {
      setAsked(true);
      return;
    }
    onStart(template);
  }

  return (
    <section
      aria-labelledby={`${group}-title`}
      className="flex flex-col gap-3 rounded-xl border border-neutral-300 p-3 dark:border-neutral-700"
    >
      <h3 id={`${group}-title`} className="font-semibold">
        {routine.title}
      </h3>
      {plan.choices.map((choice) => (
        <fieldset key={choice.slot} className="flex flex-col gap-1">
          <legend className="mb-1 text-sm font-medium">
            {choice.label}
          </legend>
          <div className="flex flex-wrap gap-2">
            {choice.options.map((option) => (
              <label
                key={option.id}
                className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg border border-neutral-400 px-3 has-checked:border-2 has-checked:border-emerald-700 has-checked:font-semibold dark:border-neutral-600 dark:has-checked:border-emerald-400"
              >
                <input
                  type="radio"
                  className="size-5 accent-emerald-700"
                  name={`${group}-${choice.slot}`}
                  checked={chosen[choice.slot] === option.id}
                  onChange={() => {
                    setPicked((current) => ({ ...current, [choice.slot]: option.id }));
                    setAsked(false);
                  }}
                />
                {option.label}
                {choice.remembered === option.id && !choice.substituted ? (
                  <span className="text-sm font-normal text-neutral-600 dark:text-neutral-400">· last time</span>
                ) : null}
              </label>
            ))}
          </div>
        </fieldset>
      ))}
      {asked && missing.length > 0 ? (
        <p role="alert" className="font-medium text-red-700 dark:text-red-400">
          Choose the {missing.map((choice) => choice.label.toLowerCase()).join(" and ")} first.
        </p>
      ) : null}
      <button
        type="button"
        className={primary ? buttonPrimary : buttonSecondary}
        disabled={starting}
        onClick={start}
      >
        {active ? "Opening workout…" : `Start ${routine.title}`}
      </button>
    </section>
  );
}

function CustomStart({
  starting,
  active,
  onStart,
}: {
  starting: boolean;
  active: boolean;
  onStart: (template: DraftTemplate) => void;
}) {
  const [title, setTitle] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const titleId = useId();

  function start() {
    const trimmed = title.trim();
    if (trimmed === "") return setProblem("Give the workout a title.");
    if ([...trimmed].length > MAX_TITLE_LENGTH) return setProblem(`At most ${MAX_TITLE_LENGTH} characters.`);
    onStart(customTemplate(trimmed));
  }

  return (
    <details className="group rounded-xl border border-neutral-300 dark:border-neutral-700">
      <summary className="flex min-h-[48px] cursor-pointer list-none items-center justify-between gap-3 px-3 font-medium focus-visible:outline-3 focus-visible:outline-emerald-500 [&::-webkit-details-marker]:hidden">
        Custom workout
        <span aria-hidden="true" className="text-neutral-600 transition-transform group-open:rotate-180 dark:text-neutral-400">
          ▾
        </span>
      </summary>
      <div className="flex flex-col gap-3 border-t border-neutral-300 p-3 dark:border-neutral-700">
        <label htmlFor={titleId} className="font-medium">
          Title
        </label>
        <input
          id={titleId}
          className="min-h-[44px] rounded-md border border-neutral-400 bg-white px-2 focus-visible:outline-3 focus-visible:outline-emerald-500 dark:border-neutral-600 dark:bg-neutral-900"
          value={title}
          autoComplete="off"
          aria-invalid={problem ? true : undefined}
          onChange={(event) => {
            setTitle(event.target.value);
            setProblem(null);
          }}
        />
        {problem ? (
          <p role="alert" className="font-medium text-red-700 dark:text-red-400">
            {problem}
          </p>
        ) : null}
        <button
          type="button"
          className={`${buttonSecondary} self-start`}
          disabled={starting}
          onClick={start}
        >
          {active ? "Opening workout…" : "Start custom workout"}
        </button>
      </div>
    </details>
  );
}
