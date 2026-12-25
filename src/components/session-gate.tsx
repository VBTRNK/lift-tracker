"use client";

import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { buttonPrimary } from "@/components/styles";
import { readSnapshotHeader } from "@/lib/offline-snapshot";
import {
  askAgainHref,
  checkSignedOut,
  isSignedOut,
  loginHref,
  markSignedOut,
  subscribeSignedOut,
} from "@/lib/signed-out";

const SessionContext = createContext<string | null>(null);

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
  const state = useSyncExternalStore(
    subscribeSignedOut,
    () => (isSignedOut(sessionId) ? "signed_out" : "open"),
    () => "checking",
  );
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
 * phone still keeps a session's data for use offline, it asks the server once
 * more, now naming that session: this answer may be older than a sign-in.
 */
export function AskAboutSnapshot() {
  useEffect(() => {
    const snapshot = readSnapshotHeader();
    if (snapshot) window.location.replace(askAgainHref(snapshot.sessionId));
  }, []);
  return null;
}
