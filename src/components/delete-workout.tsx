"use client";

import { useState, useTransition } from "react";
import { deleteWorkout } from "@/app/actions/workouts";
import { Icon } from "@/components/icon";
import { useSession } from "@/components/session-gate";
import { errorText } from "@/components/styles";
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
      <div className="-ml-20 basis-[calc(100%+5rem)] shrink-0 pt-1">
        <ConfirmPanel
          confirmLabel={busy ? "Deleting…" : "Delete workout"}
          onConfirm={remove}
          onCancel={() => setConfirming(false)}
          busy={busy}
        >
          <p>
            Delete {title} from {date}?
          </p>
          <p>
            It leaves your history, and Previous, records and attendance are worked out again without it. This
            can&apos;t be undone.
          </p>
        </ConfirmPanel>
      </div>
    );
  }
  return (
    <>
      <button
        type="button"
        className="inline-flex min-h-[44px] items-center gap-2 font-semibold"
        onClick={() => {
          setMessage(null);
          setConfirming(true);
        }}
      >
        <Icon name="trash" className="size-[22px]" />
        Delete…
      </button>
      {message ? (
        <p role="alert" className={`-ml-20 basis-[calc(100%+5rem)] shrink-0 ${errorText}`}>
          {message}
        </p>
      ) : null}
    </>
  );
}
