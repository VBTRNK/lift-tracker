import type { ReactNode } from "react";
import { MoveBlocked } from "@/components/move-guard";
import { NavLink } from "@/components/nav-link";
import { SessionGate, SessionScope } from "@/components/session-gate";
import { SignOutButton } from "@/components/sign-out-button";

export type PrimaryTab = "home" | "history" | "weight";

const TABS: readonly { id: PrimaryTab; href: string; label: string; pending: string }[] = [
  { id: "home", href: "/", label: "Home", pending: "Home…" },
  { id: "history", href: "/history", label: "History", pending: "History…" },
  { id: "weight", href: "/weight", label: "Weight", pending: "Weight…" },
];

const tabBase =
  "inline-flex min-h-[44px] items-center justify-center rounded-lg px-3 text-base focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 dark:focus-visible:outline-emerald-400";
const tabActive =
  "border-2 border-emerald-700 bg-emerald-50 font-semibold text-emerald-950 dark:border-emerald-400 dark:bg-emerald-950 dark:text-emerald-100";
const tabInactive =
  "border border-neutral-400 font-medium hover:bg-neutral-100 dark:border-neutral-600 dark:hover:bg-neutral-800";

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
    <main className="mx-auto flex w-full max-w-xl flex-col gap-6 px-3 pt-4 pb-16">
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
                  className={`${tabBase} ${activeTab === tab.id ? tabActive : tabInactive}`}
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
