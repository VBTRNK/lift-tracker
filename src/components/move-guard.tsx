"use client";

import Link from "next/link";
import { useCallback, useSyncExternalStore, type ComponentProps } from "react";
import { useSession } from "@/components/session-gate";
import { SignOutButton } from "@/components/sign-out-button";
import { noticeRule } from "@/components/styles";
import { hasUnstoredDraft, storeUnstoredDraft } from "@/lib/draft-storage";
import { isSignedOut, subscribeSignedOut } from "@/lib/signed-out";

// Next.js can turn any in-app move into a full page load, which loses a
// workout the phone refused to store. So every move asks here first (ADR-013).

let blocked = false;
const listeners = new Set<() => void>();

function setBlocked(value: boolean): void {
  if (blocked === value) return;
  blocked = value;
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Whether the app may move now. Stores the workout first when it can. */
export function useMayMove(): () => boolean {
  const session = useSession();
  return useCallback(() => {
    // An ended session writes nothing, so its unstored workout stays put.
    const free = !hasUnstoredDraft() || (!session.ended() && storeUnstoredDraft());
    setBlocked(!free);
    return free;
  }, [session]);
}

/** Next.js's Link behind the guard. `onNavigate` replaces it, for the logger, which stores its own draft. */
export function SafeLink({ onNavigate, ...props }: ComponentProps<typeof Link>) {
  const mayMove = useMayMove();
  return (
    <Link
      {...props}
      onNavigate={
        onNavigate ??
        ((event) => {
          if (!mayMove()) event.preventDefault();
        })
      }
    />
  );
}

/**
 * Says why a tap didn't move, on pages that don't show the workout itself.
 * Stays in view, because the tabs work from anywhere on the page. `signOut` is
 * the page's session, on a page without a Sign out: Settings, which has it, is
 * out of reach meanwhile.
 */
export function MoveBlocked({ signOut }: { signOut?: string }) {
  const shown = useSyncExternalStore(
    subscribe,
    () => blocked && hasUnstoredDraft(),
    () => false,
  );
  const open = useSyncExternalStore(
    subscribeSignedOut,
    () => signOut !== undefined && !isSignedOut(signOut),
    () => false,
  );
  if (!shown) return null;
  return (
    <div className={`sticky top-0 z-10 flex flex-col gap-3 bg-paper pb-3 ${noticeRule}`}>
      <p role="alert">This device didn&apos;t store the workout, so a reload or a closed tab loses it.</p>
      {signOut !== undefined && open ? <SignOutButton sessionId={signOut} /> : null}
    </div>
  );
}
