"use client";

import { useState } from "react";
import { OfflineRetry, OpenOffline, useOffline } from "@/components/offline-mode";
import { useSession } from "@/components/session-gate";
import { buttonPrimary, buttonQuiet, buttonSecondary } from "@/components/styles";
import { ConfirmPanel } from "@/components/ui";
import { clearUnreadable } from "@/lib/draft-storage";

/**
 * A stored workout this version can't read, such as one a newer version
 * saved. It is never written over; only its own Discard removes it (ADR-013).
 * `/offline` may be the older version, so there it only offers the live page.
 */
export function UnreadableDraft({
  userId,
  text,
  onChange,
}: {
  userId: string;
  text: string;
  /** Storage may hold something else now: read it again. */
  onChange: () => void;
}) {
  const session = useSession();
  const offline = useOffline();
  /** The exact text the open confirmation is about. */
  const [confirming, setConfirming] = useState<string | null>(null);

  function discard() {
    if (confirming === null || session.ended()) return;
    clearUnreadable(userId, confirming);
    setConfirming(null);
    onChange();
  }

  return (
    <div className="flex flex-col gap-3">
      <p role="alert" className="rounded-lg border-2 border-amber-600 p-3">
        This phone holds a workout this version can&apos;t read.
      </p>
      {offline ? (
        <OfflineRetry />
      ) : confirming === text ? (
        <ConfirmPanel confirmLabel="Discard workout" onConfirm={discard} onCancel={() => setConfirming(null)}>
          <p className="font-semibold">Discard this workout?</p>
          <p>It may not be in your history. This can&apos;t be undone.</p>
        </ConfirmPanel>
      ) : (
        <div className="flex flex-wrap gap-3">
          <button type="button" className={buttonSecondary} onClick={() => window.location.reload()}>
            Reload
          </button>
          <button type="button" className={buttonQuiet} onClick={() => setConfirming(text)}>
            Discard workout…
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * A new workout the phone refused to store. It stays on this page, in memory,
 * because Next.js may turn a move into a full page load, which would lose it
 * (ADR-013).
 */
export function UnstoredDraft({ opening, onRetry }: { opening: boolean; onRetry: () => void }) {
  return (
    <div className="flex flex-col gap-3">
      <p role="alert" className="rounded-lg border-2 border-amber-600 p-3">
        This device didn&apos;t store the workout, so a reload or a closed tab loses it.
      </p>
      <button type="button" className={`${buttonPrimary} self-start`} disabled={opening} onClick={onRetry}>
        {opening ? "Opening workout…" : "Retry"}
      </button>
      {opening ? <OpenOffline to="/workout" /> : null}
    </div>
  );
}
