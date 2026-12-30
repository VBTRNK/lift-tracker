"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { HomePrimary } from "@/components/home-primary";
import { HomeDate } from "@/components/home-week";
import { Icon } from "@/components/icon";
import { Logger } from "@/components/logger/logger";
import { useMayMove } from "@/components/move-guard";
import { OfflineContext, OfflineRetry } from "@/components/offline-mode";
import {
  homeFrame,
  homeHeader,
  pageDate,
  pageHeader,
  pageTitle,
  shellFrame,
  tabBar,
  tabClass,
  TABS,
  tabStroke,
} from "@/components/page-frame";
import { SessionGate } from "@/components/session-gate";
import { useIsClient } from "@/components/ui";
import { WorkoutReturn } from "@/components/workout-notification";
import { offlineView, type OfflineView } from "@/lib/offline-path";
import { readSnapshot } from "@/lib/offline-snapshot-read";

function subscribeHash(listener: () => void): () => void {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

/**
 * The app without signal (ADR-013): Home and the logger, on what the phone
 * kept. Its code can be older than the live app, so it calls no Server
 * Action, and it never goes back to a live page by itself.
 */
export function OfflineApp() {
  // The cached page is the same for everyone: what it shows is read here.
  if (!useIsClient()) return <Frame />;
  return <Loaded />;
}

function Loaded() {
  const [snapshot] = useState(readSnapshot);
  const shows = offlineView(useSyncExternalStore(subscribeHash, () => window.location.hash));
  const { view } = shows;

  // Moves between the two views keep the scroll position otherwise.
  const shown = useRef(view);
  useEffect(() => {
    if (shown.current !== view) window.scrollTo(0, 0);
    shown.current = view;
  }, [view]);

  if (!snapshot) {
    return (
      <Frame>
        <NoConnection />
      </Frame>
    );
  }
  return (
    <OfflineContext value={true}>
      <SessionGate sessionId={snapshot.sessionId} frame={shellFrame}>
        <WorkoutReturn here={view === "workout"} />
        {view === "workout" ? (
          <Logger userId={snapshot.userId} summaries={snapshot.summaries} customs={snapshot.customs} />
        ) : (
          <Frame shows={shows}>
            <div className="flex flex-1 flex-col">
              <NoConnection />
              {view === "home" ? (
                <HomePrimary
                  userId={snapshot.userId}
                  routines={snapshot.routines}
                  revisions={snapshot.revisions}
                  plans={snapshot.plans}
                  suggested={snapshot.suggested}
                />
              ) : null}
            </div>
          </Frame>
        )}
      </SessionGate>
    </OfflineContext>
  );
}

function NoConnection() {
  return (
    <div className="flex min-h-[62px] items-center gap-3 border-t-3 border-b border-t-ink border-b-line">
      <p className="flex-1 font-semibold">No connection.</p>
      <div>
        <OfflineRetry />
      </div>
    </div>
  );
}

/** `shows` adds the tabs; there are none before the snapshot is read, or without one. */
function Frame({ shows, children }: { shows?: OfflineView; children?: ReactNode }) {
  const tab = shows && TABS.find((tab) => isActive(tab, shows));
  const isHome = shows?.view === "home";
  return (
    <main className={isHome ? homeFrame : shellFrame}>
      <header className={isHome ? homeHeader : `${pageHeader} -mb-6`}>
        {tab?.id === "home" ? (
          <h1 className={pageDate}>
            <HomeDate rendered={null} />
          </h1>
        ) : (
          <h1 className={pageTitle}>{tab?.label ?? "Lift Tracker"}</h1>
        )}
      </header>
      {shows ? <OfflineTabs shows={shows} /> : null}
      {children}
    </main>
  );
}

function isActive(tab: (typeof TABS)[number], shows: OfflineView): boolean {
  if (shows.path.startsWith("/history/report")) return tab.id === "progress";
  return tab.id === "home" ? shows.view === "home" : shows.path.startsWith(tab.href);
}

/** Home is here; the others need signal, so they load the live page. */
function OfflineTabs({ shows }: { shows: OfflineView }) {
  const mayMove = useMayMove();
  return (
    <nav aria-label="Primary" className={tabBar}>
      {TABS.map((tab) => {
        const active = isActive(tab, shows);
        return (
          <a
            key={tab.id}
            href={tab.id === "home" ? "#/" : tab.href}
            aria-current={active ? "page" : undefined}
            className={tabClass(active)}
            onClick={(event) => {
              if (tab.id !== "home" && !mayMove()) event.preventDefault();
            }}
          >
            <Icon name={tab.icon} strokeWidth={tabStroke(active)} />
            {tab.label}
          </a>
        );
      })}
    </nav>
  );
}
