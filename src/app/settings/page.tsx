import type { Metadata } from "next";
import { NotOwner } from "@/components/access-gate";
import { ExportSection } from "@/components/export-section";
import { Icon } from "@/components/icon";
import { NavLink } from "@/components/nav-link";
import { PageShell } from "@/components/page-shell";
import { SignOutButton } from "@/components/sign-out-button";
import { heading } from "@/components/styles";
import { readAsOwner } from "@/lib/access";

export const metadata: Metadata = { title: "Settings · Lift Tracker" };

/** Routines, export and Sign out (ADR-015): live-only, owner-only, and reads no data. */
export default async function SettingsPage() {
  const read = await readAsOwner(async () => null);
  if (read.state !== "owner") return <NotOwner access={read} />;

  return (
    <PageShell
      sessionId={read.sessionId}
      activeTab="home"
      title="Settings"
      sub
      back={{ href: "/", pending: "Opening Home…" }}
      ownSignOut
    >
      <div className="flex flex-col">
        <NavLink
          href="/routines"
          className={`flex min-h-[58px] items-center justify-between gap-3 border-t-3 border-ink ${heading}`}
          pendingLabel="Opening routines…"
        >
          Routines
          <Icon name="forward" className="size-5 text-muted" />
        </NavLink>
        <ExportSection />
        <div className="border-t-3 border-ink pl-20">
          <SignOutButton sessionId={read.sessionId} row />
        </div>
      </div>
    </PageShell>
  );
}
