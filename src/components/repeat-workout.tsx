"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { NavLink } from "@/components/nav-link";
import { buttonSecondary } from "@/components/styles";
import { applyRestDefaults, createDraft, repeatTemplate } from "@/domain/draft";
import type { Workout } from "@/domain/types";
import { readRestDefaults, writeDraft } from "@/lib/draft-storage";

/**
 * Repeats a finished custom session as a new, unchecked draft (§4 "Custom").
 * The finished workout is not touched, and a draft in progress is never
 * replaced.
 */
export function RepeatWorkout({ userId, workout }: { userId: string; workout: Workout }) {
  const router = useRouter();
  const [blocked, setBlocked] = useState(false);
  const [repeating, startRepeating] = useTransition();

  function repeat() {
    if (repeating) return;
    const template = applyRestDefaults(repeatTemplate(workout), readRestDefaults(userId));
    const draft = createDraft(template, crypto.randomUUID(), new Date().toISOString());
    if (writeDraft(userId, draft, null) === "stale") {
      setBlocked(true);
      return;
    }
    startRepeating(() => {
      router.push("/workout");
    });
  }

  return (
    <div className="flex flex-col gap-2">
      {blocked ? (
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
        <p role="status" className="sr-only">
          Opening workout…
        </p>
      ) : null}
    </div>
  );
}
