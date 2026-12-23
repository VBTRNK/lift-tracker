import type { ReactNode } from "react";
import { MoveBlocked } from "@/components/move-guard";
import { NavLink } from "@/components/nav-link";
import { shellFrame, tabClass, TABS, type PrimaryTab } from "@/components/page-frame";
import { SessionGate, SessionScope } from "@/components/session-gate";
import { SignOutButton } from "@/components/sign-out-button";

export function PageShell({
  children,
  sessionId,
  activeTab,
}: {
  children: ReactNode;
  /** The session an owner page was rendered for: gates the content and adds Sign out. */
  sessionId?: string;
  activeTab?: PrimaryTab;
}) {
  return (
    <main className={shellFrame}>
      <header className="flex flex-col gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Lift Tracker</h1>
        {activeTab ? (
          <SessionScope sessionId={sessionId ?? null}>
            <nav aria-label="Primary" className="grid grid-cols-3 gap-2">
              {TABS.map((tab) => (
                <NavLink
                  key={tab.id}
                  href={tab.href}
                  ariaCurrent={activeTab === tab.id ? "page" : undefined}
                  pendingLabel={tab.pending}
                  className={tabClass(activeTab === tab.id)}
                >
                  {tab.label}
                </NavLink>
              ))}
            </nav>
          </SessionScope>
        ) : null}
        {/* Home shows the workout itself, with its own warning and Retry. */}
        {activeTab === "home" ? null : <MoveBlocked />}
      </header>
      {sessionId ? (
        <SessionGate sessionId={sessionId}>
          {children}
          <SignOutButton sessionId={sessionId} />
        </SessionGate>
      ) : (
        children
      )}
    </main>
  );
}

export function SignInUnavailable() {
  return (
    <PageShell>
      <p>Sign-in isn&apos;t available on this deployment.</p>
    </PageShell>
  );
}
