"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { UnreadableDraft, UnstoredDraft } from "@/components/kept-draft";
import { NavLink } from "@/components/nav-link";
import { OpenOffline } from "@/components/offline-mode";
import { useSession } from "@/components/session-gate";
import { buttonSecondary } from "@/components/styles";
import { applyRestDefaults, createDraft, repeatTemplate, type LocalDraft } from "@/domain/draft";
import type { Workout } from "@/domain/types";
import { readDraft, readRestDefaults, writeDraft, type DraftRead } from "@/lib/draft-storage";

/**
 * Repeats a finished custom session as a new, unchecked draft (§4 "Custom").
 * The finished workout is not touched, and a draft in progress is never
 * replaced. The logger opens only once the phone has stored the draft.
 */
export function RepeatWorkout({ userId, workout }: { userId: string; workout: Workout }) {
  const router = useRouter();
  const session = useSession();
  /** What this device held when it couldn't store and open the repeat. */
  const [held, setHeld] = useState<DraftRead>({ status: "none" });
  const [repeating, startRepeating] = useTransition();

  function storeAndOpen(draft: LocalDraft, expectedRev: number | null) {
    if (writeDraft(userId, draft, expectedRev) !== "stored") {
      setHeld(readDraft(userId));
      return;
    }
    startRepeating(() => {
      router.push("/workout");
    });
  }

  function repeat() {
    if (repeating || session.ended()) return;
    const template = applyRestDefaults(repeatTemplate(workout), readRestDefaults(userId));
    storeAndOpen(createDraft(template, crypto.randomUUID(), new Date().toISOString()), null);
  }

  if (held.status === "draft" && !held.stored) {
    return (
      <UnstoredDraft
        opening={repeating}
        onRetry={() => {
          if (!session.ended()) storeAndOpen(held.draft, held.storedRev);
        }}
      />
    );
  }

  if (held.status === "unreadable") {
    return <UnreadableDraft userId={userId} text={held.text} onChange={() => setHeld(readDraft(userId))} />;
  }

  return (
    <div className="flex flex-col gap-2">
      {held.status === "draft" ? (
        <div role="alert" className="flex flex-col gap-2 rounded-lg border border-amber-600 p-3">
          <p className="font-medium text-amber-800 dark:text-amber-300">
            A workout is already in progress on this device. Resume or discard it before repeating this one.
          </p>
          <NavLink href="/workout" className={`${buttonSecondary} self-start`} pendingLabel="Opening workout…">
            Resume workout
          </NavLink>
        </div>
      ) : null}
      <button
        type="button"
        className={`${buttonSecondary} self-start`}
        disabled={repeating}
        onClick={repeat}
      >
        {repeating ? "Opening workout…" : "Repeat this workout"}
      </button>
      {repeating ? (
        <>
          <p role="status" className="sr-only">
            Opening workout…
          </p>
          <OpenOffline to="/workout" />
        </>
      ) : null}
    </div>
  );
}
