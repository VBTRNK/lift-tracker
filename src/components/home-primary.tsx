"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { applyRestDefaults, createDraft, summarizeDraft, type DraftTemplate } from "@/domain/draft";
import { formatShortDate, formatTime } from "@/domain/format";
import { buttonPrimary, buttonQuiet } from "@/components/styles";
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
  template: DraftTemplate;
  /** Arrived from a confirmed finish. */
  saved: boolean;
}

/**
 * Home's main action (§4 "Primary action"): resume this device's draft
 * first, never replace it silently; otherwise start Workout A. The preset
 * choice and the rotation come with Workout B (S4).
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

function Primary({ userId, template, saved }: Props) {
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

  function start() {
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

  const setCount = template.exercises.reduce((sum, entry) => sum + entry.sets.length, 0);

  if (read.status === "draft") {
    const summary = summarizeDraft(read.draft);
    const checked = `${summary.done_sets} ${summary.done_sets === 1 ? "set" : "sets"} checked`;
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
                ? `Its save wasn't confirmed, so it may not be in your history. The ${checked} are deleted from this device.`
                : `The ${checked} are deleted from this device. Nothing was saved to your history.`}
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
      <h2 id="primary-heading" className="sr-only">
        Workout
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
      <button type="button" className={buttonPrimary} onClick={start}>
        Start {template.title}
      </button>
      <p className="text-sm text-neutral-600 dark:text-neutral-400">
        {template.exercises.length} exercises, {setCount} sets.
        {template.prefill ? " Loads and reps start from your last time." : " Loads start blank: enter them once."}
      </p>
    </section>
  );
}
