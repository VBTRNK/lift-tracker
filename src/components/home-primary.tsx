"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";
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
import { ROUTINES } from "@/domain/routines";
import type { RoutineKey } from "@/domain/types";
import { MAX_TITLE_LENGTH } from "@/domain/validate";
import { buttonPrimary, buttonQuiet, buttonSecondary } from "@/components/styles";
import { ConfirmPanel, useIsClient } from "@/components/ui";
import {
  clearDraft,
  draftKey,
  readDraft,
  readRestDefaults,
  writeDraft,
  type DraftRead,
} from "@/lib/draft-storage";

interface Props {
  userId: string;
  plans: Record<RoutineKey, PresetPlan>;
  /** The opposite of the latest finished preset; null before the first. */
  suggested: RoutineKey | null;
  /** Arrived from a confirmed finish. */
  saved: boolean;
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

function Primary({ userId, plans, suggested, saved }: Props) {
  const router = useRouter();
  const [read, setRead] = useState<DraftRead>(() => readDraft(userId));
  /** The draft and stored revision the open discard confirmation is about. */
  const [confirming, setConfirming] = useState<{ id: string; rev: number | null } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Another tab started, changed, finished or discarded a workout: an open
  // discard confirmation was about what this tab showed, so it closes.
  useEffect(() => {
    const key = draftKey(userId);
    const onStorage = (event: StorageEvent) => {
      if (event.key !== key && event.key !== null) return;
      setRead(readDraft(userId));
      setConfirming((open) => {
        if (open) setNotice("This workout changed in another tab, so Discard was cancelled. Check it first.");
        return null;
      });
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [userId]);

  function start(template: DraftTemplate) {
    const withRests = applyRestDefaults(template, readRestDefaults(userId));
    const draft = createDraft(withRests, crypto.randomUUID(), new Date().toISOString());
    // Never over a draft that exists, such as one another tab just started.
    // A refused write keeps the draft in memory; the logger warns about it.
    if (writeDraft(userId, draft, null) === "stale") {
      setRead(readDraft(userId));
      setNotice("A workout is already in progress on this device, started in another tab. Resume it, or discard it first.");
      return;
    }
    router.push("/workout");
  }

  function discard() {
    const target = confirming;
    setConfirming(null);
    if (!target) return;
    // Only the revision shown when the confirmation opened.
    if (!clearDraft(userId, target.id, target.rev)) {
      setRead(readDraft(userId));
      setNotice("This workout changed in another tab. Check it before you discard it.");
      return;
    }
    setNotice(null);
    setRead({ status: "none" });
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
          {summary.pending ? "Not saved yet" : "In progress"}
        </h2>
        {noticeBlock}
        <p>
          {summary.pending
            ? `${summary.title} was finished on this device, but the save wasn't confirmed.`
            : `${summary.title}, ${startedLabel(summary.started_at)}, ${checked}.`}
        </p>
        <Link href="/workout" className={buttonPrimary}>
          {summary.pending ? "Open to retry the save" : "Resume workout"}
        </Link>
        {confirming && confirming.id === read.draft.id && confirming.rev === read.storedRev ? (
          <ConfirmPanel confirmLabel="Discard workout" onConfirm={discard} onCancel={() => setConfirming(null)}>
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
            onClick={() => {
              setNotice(null);
              setConfirming({ id: read.draft.id, rev: read.storedRev });
            }}
          >
            Discard workout…
          </button>
        )}
      </section>
    );
  }

  return (
    <section aria-labelledby="primary-heading" className="flex flex-col gap-3">
      <h2 id="primary-heading" className="text-lg font-semibold">
        {suggested ? `Next: ${ROUTINES[suggested].title}` : "Choose a workout"}
      </h2>
      {noticeBlock}
      {saved ? (
        <p role="status" className="rounded-lg bg-emerald-50 p-3 font-medium text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100">
          ✓ Workout saved to your history.
        </p>
      ) : null}
      {read.status === "unreadable" ? (
        <p role="alert" className="rounded-lg border border-amber-600 p-3">
          This device holds a workout an older or newer version of Lift Tracker saved, and this one can&apos;t read it.
          Starting a workout replaces it.
        </p>
      ) : null}
      <StartOptions plans={plans} suggested={suggested} onStart={start} />
    </section>
  );
}

const ORDER: readonly RoutineKey[] = ["A", "B"];

function StartOptions({
  plans,
  suggested,
  onStart,
}: {
  plans: Record<RoutineKey, PresetPlan>;
  suggested: RoutineKey | null;
  onStart: (template: DraftTemplate) => void;
}) {
  const keys = suggested ? [suggested, ...ORDER.filter((key) => key !== suggested)] : ORDER;
  return (
    <div className="flex flex-col gap-4">
      <p className="text-neutral-700 dark:text-neutral-300">
        {suggested
          ? `Your last preset was ${ROUTINES[suggested === "A" ? "B" : "A"].title}. Custom and imported sessions don't change the turn.`
          : "No Workout A or B finished yet: pick the one to start with."}
      </p>
      {keys.map((key) => (
        <PresetStart key={key} plan={plans[key]} primary={suggested === null || key === suggested} onStart={onStart} />
      ))}
      <CustomStart onStart={onStart} />
    </div>
  );
}

function PresetStart({
  plan,
  primary,
  onStart,
}: {
  plan: PresetPlan;
  primary: boolean;
  onStart: (template: DraftTemplate) => void;
}) {
  const routine = ROUTINES[plan.routine_key];
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [asked, setAsked] = useState(false);
  const group = useId();
  const chosen = chosenVariants(plan, picked);
  const missing = missingChoices(plan, picked);
  const setCount = routine.slots.reduce((sum, slot) => sum + slot.sets, 0);

  function start() {
    const template = templateFromPlan(routine, plan, picked);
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
                {choice.remembered === option.id ? (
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
      <button type="button" className={primary ? buttonPrimary : buttonSecondary} onClick={start}>
        Start {routine.title}
      </button>
      <p className="text-sm text-neutral-600 dark:text-neutral-400">
        {routine.slots.length} exercises, {setCount} sets.
        {plan.prefill ? " Loads and reps start from your last time." : " Loads start blank: enter them once."}
      </p>
    </section>
  );
}

function CustomStart({ onStart }: { onStart: (template: DraftTemplate) => void }) {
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
        <p className="text-sm text-neutral-600 dark:text-neutral-400">
          Starts empty: add exercises from the catalogue, your own, or a new one. It doesn&apos;t change whether A
          or B is next.
        </p>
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
        <button type="button" className={`${buttonSecondary} self-start`} onClick={start}>
          Start custom workout
        </button>
      </div>
    </details>
  );
}
