import type { ReactNode } from "react";
import { HomeDate } from "@/components/home-week";
import { Icon } from "@/components/icon";
import { MoveBlocked } from "@/components/move-guard";
import { NavLink } from "@/components/nav-link";
import {
  homeFrame,
  homeHeader,
  pageDate,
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
import { GatedSlot, SessionGate, SessionScope } from "@/components/session-gate";
import { iconButton } from "@/components/styles";
import { WorkoutReturn } from "@/components/workout-notification";

export function PageShell({
  children,
  title = "Lift Tracker",
  gatedTitle,
  gatedHeader,
  hideHeader = false,
  today,
  sub = false,
  back,
  backNode,
  headerRight,
  gatedHeaderRight,
  settings = false,
  sessionId,
  activeTab,
  ownSignOut = false,
}: {
  children: ReactNode;
  /** The screen's own name (also shown when `gatedTitle` or `gatedHeader` hides on sign-out). */
  title?: string;
  /** User-specific heading (e.g. a lift's label); hidden and replaced by `title` once signed out. */
  gatedTitle?: string;
  /** User-specific header content (heading and controls, e.g. report month picker); replaced by `title` once signed out. */
  gatedHeader?: ReactNode;
  /** The gated content draws its own sticky header (e.g. routine/workout editors). */
  hideHeader?: boolean;
  /** Home shows the date instead: the day it was rendered on, or null where that isn't known. */
  today?: string | null;
  /** A page one step below a tab. */
  sub?: boolean;
  /** Adds the arrow back, on such a page. */
  back?: { href: string; pending: string };
  /** Custom back control (for returning to a list's scroll position). */
  backNode?: ReactNode;
  /** Static right-side header element (e.g. a link with no owner data). */
  headerRight?: ReactNode;
  /** User-specific right-side header element (e.g. a lift pictogram); removed once signed out. */
  gatedHeaderRight?: ReactNode;
  /** The way to Settings, on Home only. */
  settings?: boolean;
  /** The session an owner page was rendered for: gates the content. */
  sessionId?: string;
  activeTab?: PrimaryTab;
  /** The content has a Sign out, so the warning about a refused move adds none. */
  ownSignOut?: boolean;
}) {
  const isHome = activeTab === "home" && !sub;
  return (
    <main className={isHome ? homeFrame : shellFrame}>
      <SessionScope sessionId={sessionId ?? null}>
        {hideHeader ? null : (
          <header className={isHome ? homeHeader : `${pageHeader} -mb-6`}>
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              {backNode ??
                (back ? (
                  <NavLink
                    href={back.href}
                    ariaLabel="Back"
                    pendingLabel={back.pending}
                    className={`${iconButton} -ml-2.5`}
                    icon={<Icon name="back" className="size-[26px]" strokeWidth={2.2} />}
                  />
                ) : null)}
              {gatedHeader && sessionId ? (
                <GatedSlot
                  sessionId={sessionId}
                  as="div"
                  fallback={<h1 className={sub ? pageSubtitle : pageTitle}>{title}</h1>}
                >
                  {gatedHeader}
                </GatedSlot>
              ) : today === undefined ? (
                <h1 className={sub ? pageSubtitle : pageTitle}>
                  {gatedTitle && sessionId ? (
                    <GatedSlot sessionId={sessionId} fallback={title}>
                      {gatedTitle}
                    </GatedSlot>
                  ) : (
                    title
                  )}
                </h1>
              ) : (
                <h1 className={pageDate}>
                  <HomeDate rendered={today} />
                </h1>
              )}
            </div>
            {headerRight}
            {gatedHeaderRight && sessionId ? (
              <GatedSlot sessionId={sessionId} as="div">
                {gatedHeaderRight}
              </GatedSlot>
            ) : null}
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
        )}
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
      {sessionId ? (
        <SessionGate sessionId={sessionId}>
          <WorkoutReturn />
          {children}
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
