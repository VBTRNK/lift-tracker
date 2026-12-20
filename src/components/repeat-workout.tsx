"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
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
  const [message, setMessage] = useState<string | null>(null);
  const [repeating, startRepeating] = useTransition();

  function repeat() {
    if (repeating) return;
    const template = applyRestDefaults(repeatTemplate(workout), readRestDefaults(userId));
    const draft = createDraft(template, crypto.randomUUID(), new Date().toISOString());
    if (writeDraft(userId, draft, null) === "stale") {
      setMessage("A workout is already in progress on this device. Resume or discard it first, at the top of Home.");
      return;
    }
    startRepeating(() => {
      router.push("/workout");
    });
  }

  return (
    <div className="flex flex-col gap-2">
      {message ? (
        <p role="alert" className="font-medium text-amber-800 dark:text-amber-300">
          {message}
        </p>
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
      <p className="text-sm text-neutral-600 dark:text-neutral-400">
        Starts a new workout with these exercises, sets and values, all unchecked. This one stays as it is.
      </p>
    </div>
  );
}
