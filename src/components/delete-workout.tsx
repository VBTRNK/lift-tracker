"use client";

import { useState, useTransition } from "react";
import { deleteWorkout } from "@/app/actions/workouts";
import { useSession } from "@/components/session-gate";
import { buttonQuiet } from "@/components/styles";
import { ConfirmPanel } from "@/components/ui";

/** Deletes a finished workout behind one confirmation (D3, ADR-008). */
export function DeleteWorkout({ id, title, date }: { id: string; title: string; date: string }) {
  const session = useSession();
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, startTransition] = useTransition();

  function remove() {
    startTransition(async () => {
      let result: Awaited<ReturnType<typeof deleteWorkout>>;
      try {
        result = await deleteWorkout(id, session.id);
      } catch {
        result = { status: "error" };
      }
      // On success the refreshed list no longer has this workout.
      if (result.status === "deleted") return;
      if (result.status === "denied") return session.end();
      setConfirming(false);
      if (result.status === "missing") setMessage("This workout was already deleted. Reload to update the list.");
      else setMessage("Couldn't delete it. Check the connection and try again.");
    });
  }

  if (confirming) {
    return (
      <ConfirmPanel
        confirmLabel={busy ? "Deleting…" : "Delete workout"}
        onConfirm={remove}
        onCancel={() => setConfirming(false)}
        busy={busy}
      >
        <p className="font-semibold">
          Delete {title} from {date}?
        </p>
        <p>
          It leaves your history, and Previous, records and attendance are worked out again without it. This
          can&apos;t be undone.
        </p>
      </ConfirmPanel>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      {message ? (
        <p role="alert" className="text-red-700 dark:text-red-400">
          {message}
        </p>
      ) : null}
      <button
        type="button"
        className={`${buttonQuiet} self-start text-red-700 dark:text-red-400`}
        onClick={() => {
          setMessage(null);
          setConfirming(true);
        }}
      >
        Delete workout…
      </button>
    </div>
  );
}
