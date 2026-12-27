import type { ReactNode } from "react";
import { Icon } from "@/components/icon";
import { MoveBlocked } from "@/components/move-guard";
import { NavLink } from "@/components/nav-link";
import {
  pageHeader,
  pageSubtitle,
  pageTitle,
  shellFrame,
  tabBar,
  tabClass,
  TABS,
  tabStroke,
  type PrimaryTab,
} from "@/components/page-frame";
import { SessionGate, SessionScope } from "@/components/session-gate";
import { iconButton } from "@/components/styles";

export function PageShell({
  children,
  title = "Lift Tracker",
  sub = false,
  back,
  settings = false,
  sessionId,
  activeTab,
  ownSignOut = false,
}: {
  children: ReactNode;
  /** The screen's own name. */
  title?: string;
  /** A page one step below a tab. */
  sub?: boolean;
  /** Adds the arrow back, on such a page. */
  back?: { href: string; pending: string };
  /** The way to Settings, on Home only. */
  settings?: boolean;
  /** The session an owner page was rendered for: gates the content. */
  sessionId?: string;
  activeTab?: PrimaryTab;
  /** The content has a Sign out, so the warning about a refused move adds none. */
  ownSignOut?: boolean;
}) {
  return (
    <main className={shellFrame}>
      <SessionScope sessionId={sessionId ?? null}>
        <header className={`${pageHeader} -mb-6`}>
          <div className="flex min-w-0 items-center gap-1.5">
            {back ? (
              <NavLink
                href={back.href}
                ariaLabel="Back"
                pendingLabel={back.pending}
                className={`${iconButton} -ml-2.5`}
                icon={<Icon name="back" className="size-[26px]" strokeWidth={2.2} />}
              />
            ) : null}
            <h1 className={sub ? pageSubtitle : pageTitle}>{title}</h1>
          </div>
          {settings ? (
            <NavLink
              href="/settings"
              ariaLabel="Settings"
              pendingLabel="Opening Settings…"
              className={`${iconButton} -mr-2.5`}
              icon={<Icon name="settings" />}
            />
          ) : null}
        </header>
        {/* Home shows the workout itself, with its own warning, Retry and Sign out. */}
        {activeTab === "home" && !sub ? null : <MoveBlocked signOut={ownSignOut ? undefined : sessionId} />}
        {activeTab ? (
          <nav aria-label="Primary" className={tabBar}>
            {TABS.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <NavLink
                  key={tab.id}
                  href={tab.href}
                  ariaCurrent={active ? "page" : undefined}
                  pendingLabel={tab.pending}
                  className={tabClass(active)}
                  icon={<Icon name={tab.icon} strokeWidth={tabStroke(active)} />}
                >
                  {tab.label}
                </NavLink>
              );
            })}
          </nav>
        ) : null}
      </SessionScope>
      {sessionId ? <SessionGate sessionId={sessionId}>{children}</SessionGate> : children}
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
