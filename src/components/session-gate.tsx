"use client";

import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { buttonPrimary } from "@/components/styles";
import { readSnapshotHeader } from "@/lib/offline-snapshot";
import {
  askAgainHref,
  checkSignedOut,
  isSessionId,
  isSignedOut,
  loginHref,
  markSignedOut,
  subscribeSignedOut,
} from "@/lib/signed-out";
import { notificationSession } from "@/lib/workout-notification";

const SessionContext = createContext<string | null>(null);

function useSessionState(sessionId: string): "checking" | "open" | "signed_out" {
  return useSyncExternalStore(
    subscribeSignedOut,
    () => (isSignedOut(sessionId) ? "signed_out" : "open"),
    () => "checking",
  );
}

/**
 * Shows an owner page only while the session it was rendered for hasn't
 * ended on this device (ADR-009). The list is in localStorage, so the page
 * arrives laid out but invisible (which keeps hash links and the scroll
 * position of a reload working) until this script has read it. A listed
 * session's page is removed, whether it was open already or arrives late.
 */
export function SessionGate({
  sessionId,
  frame,
  children,
}: {
  sessionId: string;
  /** Classes of the `<main>` around "Signed out.", on a page whose content brings its own. */
  frame?: string;
  children: ReactNode;
}) {
  const state = useSessionState(sessionId);
  if (state !== "signed_out") {
    return (
      <SessionContext value={sessionId}>
        <div className={state === "checking" ? "invisible contents" : "contents"}>{children}</div>
      </SessionContext>
    );
  }
  const text = (
    <div className="flex flex-col gap-3">
      <p role="alert" className="font-semibold">
        Signed out.
      </p>
      {/* A full page load, so nothing of this session stays in the tab. */}
      <a href={loginHref(sessionId)} className={`${buttonPrimary} self-start`}>
        Sign in
      </a>
    </div>
  );
  return frame ? <main className={frame}>{text}</main> : text;
}

/**
 * Gates a user-specific header element (such as a lift's custom name or
 * pictogram) with the same session check as `SessionGate` (ADR-009): invisible
 * until `localStorage` is read, then replaced with `fallback` (default empty)
 * once the session is listed, so no owner data stays in the DOM.
 */
export function GatedSlot({
  sessionId,
  fallback = null,
  as = "span",
  children,
}: {
  sessionId: string;
  fallback?: ReactNode;
  as?: "span" | "div";
  children: ReactNode;
}) {
  const state = useSessionState(sessionId);
  if (state === "signed_out") return <>{fallback}</>;
  const className = state === "checking" ? "invisible contents" : "contents";
  return as === "div" ? <div className={className}>{children}</div> : <span className={className}>{children}</span>;
}

/** Names the page's session to what stands outside the gate: the tabs. */
export function SessionScope({ sessionId, children }: { sessionId: string | null; children: ReactNode }) {
  return <SessionContext value={sessionId}>{children}</SessionContext>;
}

/** The session of the page a component is on. */
export function useSession() {
  const sessionId = useContext(SessionContext);
  return useMemo(
    () => ({
      /** Sent with every write, so it can't land through a newer sign-in. */
      id: sessionId,
      /** Checked right before each local write: when true the page hides, and nothing may be written. */
      ended: () => sessionId !== null && checkSignedOut(sessionId),
      /** The server said this session is signed out or has no access. */
      end: () => {
        if (sessionId !== null) markSignedOut(sessionId);
      },
    }),
    [sessionId],
  );
}

/** Lists a session the server has just said is over, for its other open pages. */
export function MarkSignedOut({ sessionId }: { sessionId: string }) {
  useEffect(() => markSignedOut(sessionId), [sessionId]);
  return null;
}

/**
 * `/login` found nobody signed in, but not whose session that was. If the
 * phone still keeps a session's data for use offline, or shows its workout in
 * a notification, it asks the server once more, now naming those sessions:
 * this answer may be older than a sign-in.
 */
export function AskAboutSessions() {
  useEffect(() => {
    let gone = false;
    void notificationSession().then((shown) => {
      const ids = new Set([readSnapshotHeader()?.sessionId, shown].filter(isSessionId));
      if (!gone && ids.size > 0) window.location.replace(askAgainHref(...ids));
    });
    return () => {
      gone = true;
    };
  }, []);
  return null;
}
