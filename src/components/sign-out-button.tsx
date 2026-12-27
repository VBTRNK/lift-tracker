"use client";

import { useState } from "react";
import { signOutAction } from "@/app/actions/auth";
import { buttonPrimary, buttonSecondary, errorText } from "@/components/styles";
import { ConfirmPanel, useIsClient } from "@/components/ui";
import { dropUnstoredDraft, hasUnstoredDraft, storeUnstoredDraft } from "@/lib/draft-storage";
import { isSignedOut, loginHref, markSignedOut } from "@/lib/signed-out";

/**
 * Lists the session before its request is sent, so its pages hide even when
 * the request never arrives (ADR-009). A workout that is only in this tab is
 * stored before that, because an ended session writes nothing; if the phone
 * still refuses, the owner is asked first (ADR-013). Off until this script runs.
 */
export function SignOutButton({
  sessionId,
  primary = false,
  row = false,
}: {
  sessionId: string;
  primary?: boolean;
  /** A line of Settings instead of a button. */
  row?: boolean;
}) {
  const isClient = useIsClient();
  const [state, setState] = useState<"idle" | "confirming" | "pending" | "failed">("idle");

  /** Whether nothing would be lost, after one more try to store it. */
  function nothingToLose(): boolean {
    return !hasUnstoredDraft() || (!isSignedOut(sessionId) && storeUnstoredDraft());
  }

  async function signOut(confirmed: boolean) {
    if (!nothingToLose()) {
      if (!confirmed) {
        setState("confirming");
        return;
      }
      dropUnstoredDraft();
    }
    setState("pending");
    markSignedOut(sessionId);
    let ended = false;
    try {
      ended = await signOutAction(sessionId);
    } catch {
      // No answer: the page's own Sign in, or this button, finishes it later.
    }
    if (ended) window.location.assign(loginHref(sessionId));
    else setState("failed");
  }

  if (state === "confirming") {
    return (
      <ConfirmPanel confirmLabel="Sign out" onConfirm={() => void signOut(true)} onCancel={() => setState("idle")}>
        <p>Sign out and lose what isn&apos;t stored?</p>
        <p>This device didn&apos;t store the workout&apos;s latest version.</p>
      </ConfirmPanel>
    );
  }

  return (
    <div className="flex flex-col items-start gap-2">
      {state === "failed" ? (
        <p role="alert" className={errorText}>
          Couldn&apos;t sign out. Try again.
        </p>
      ) : null}
      <button
        type="button"
        className={
          row
            ? "min-h-[58px] w-full border-b border-line text-left disabled:opacity-60"
            : primary
              ? buttonPrimary
              : buttonSecondary
        }
        disabled={!isClient || state === "pending"}
        onClick={() => void signOut(false)}
      >
        {state === "pending" ? "Signing out…" : "Sign out"}
      </button>
    </div>
  );
}
