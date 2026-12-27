"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useSyncExternalStore, type ComponentProps } from "react";
import { useSession } from "@/components/session-gate";
import { SignOutButton } from "@/components/sign-out-button";
import { buttonDanger, noticeRule } from "@/components/styles";
import { hasUnstoredDraft, storeUnstoredDraft } from "@/lib/draft-storage";
import { isSignedOut, subscribeSignedOut } from "@/lib/signed-out";

// Next.js can turn any in-app move into a full page load, which loses a
// workout the phone refused to store. So every move asks here first (ADR-013),
// and then asks any open editor with unsaved changes (Proposal E1).

/** What the user tapped before being stopped by unsaved changes (E1). */
export type LeaveTarget = string | (() => void);
export type LeaveCheck = (target?: LeaveTarget) => boolean;

let blocked = false;
let leaveCheck: LeaveCheck | null = null;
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

/**
 * Registers an editor's unsaved-changes check (E1). `useMayMove` runs it after
 * the unstored-workout check so an unstored workout still wins. Returns a
 * cleanup that removes only this check.
 */
export function registerLeaveCheck(check: LeaveCheck): () => void {
  leaveCheck = check;
  return () => {
    if (leaveCheck === check) leaveCheck = null;
  };
}

/**
 * Removes the active leave check synchronously (for Save, Delete and Reset,
 * which call `mayMove()` in the same turn as `setPhase("saved")`).
 */
export function clearLeaveCheck(check?: LeaveCheck): void {
  if (check === undefined || leaveCheck === check) leaveCheck = null;
}

/** Whether the app may move now. Stores the workout first, then runs any registered leave check. */
export function useMayMove(): (target?: LeaveTarget) => boolean {
  const session = useSession();
  return useCallback(
    (target?: LeaveTarget) => {
      // An ended session writes nothing, so its unstored workout stays put.
      const free = !hasUnstoredDraft() || (!session.ended() && storeUnstoredDraft());
      setBlocked(!free);
      if (!free) return false;
      if (leaveCheck && !leaveCheck(target)) return false;
      return true;
    },
    [session],
  );
}

function hrefTarget(href: ComponentProps<typeof Link>["href"]): string | undefined {
  if (typeof href === "string") return href;
  const pathname = href.pathname ?? "";
  if (!pathname) return undefined;
  const query =
    typeof href.query === "string"
      ? href.query
      : href.query
        ? new URLSearchParams(
            Object.entries(href.query).flatMap(([key, value]) =>
              value == null
                ? []
                : Array.isArray(value)
                  ? value.map((one) => [key, String(one)])
                  : [[key, String(value)]],
            ),
          ).toString()
        : "";
  const hash = href.hash ? (href.hash.startsWith("#") ? href.hash : `#${href.hash}`) : "";
  return `${pathname}${query ? `?${query}` : ""}${hash}`;
}

/** Next.js's Link behind the guard. `onNavigate` replaces it, for the logger, which stores its own draft. */
export function SafeLink({ onNavigate, href, ...props }: ComponentProps<typeof Link>) {
  const mayMove = useMayMove();
  const target = hrefTarget(href);
  return (
    <Link
      href={href}
      {...props}
      onNavigate={
        onNavigate ??
        ((event) => {
          if (!mayMove(target)) event.preventDefault();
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
    <div className={`sticky top-0 z-20 flex flex-col gap-3 bg-paper pb-3 ${noticeRule}`}>
      <p role="alert">This device didn&apos;t store the workout, so a reload or a closed tab loses it.</p>
      {signOut !== undefined && open ? <SignOutButton sessionId={signOut} /> : null}
    </div>
  );
}

/**
 * Shared E1 "Unsaved changes" prompt docked directly above the bottom tab bar
 * (`leave` drawing). Focuses "Keep editing" on open so a stray tap never loses edits.
 */
export function UnsavedChangesDialog({
  onKeep,
  onDiscard,
}: {
  onKeep: () => void;
  onDiscard: () => void;
}) {
  const keepRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    keepRef.current?.focus();
  }, []);
  return (
    <div
      className="fixed inset-x-0 bottom-[calc(72px+env(safe-area-inset-bottom))] z-20 bg-paper"
      onKeyDown={(event) => {
        if (event.key === "Escape") onKeep();
      }}
    >
      <div className="mx-auto max-w-xl px-4">
        <div
          role="alertdialog"
          aria-label="Unsaved changes"
          className="border-t-3 border-ink pt-3.5 pb-4"
        >
          <p className="mb-3 text-heading font-extrabold">Unsaved changes</p>
          <div className="flex flex-wrap gap-2">
            <button
              ref={keepRef}
              type="button"
              className="inline-flex min-h-[44px] min-w-32 items-center justify-center bg-fill px-4 font-bold text-ink"
              onClick={onKeep}
            >
              Keep editing
            </button>
            <button type="button" className={`${buttonDanger} min-w-40`} onClick={onDiscard}>
              Discard changes
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
