import type { Metadata } from "next";
import { NotOwner } from "@/components/access-gate";
import { ExportSection } from "@/components/export-section";
import { PageShell } from "@/components/page-shell";
import { RetryButton } from "@/components/retry-button";
import { SettingsRoutines } from "@/components/settings-routines";
import { SignOutButton } from "@/components/sign-out-button";
import { heading } from "@/components/styles";
import { NotificationSwitch } from "@/components/workout-notification";
import { readAsOwner } from "@/lib/access";
import { loadRoutines, type RoutinesRead } from "@/lib/routines";

export const metadata: Metadata = { title: "Settings · Lift Tracker" };

/**
 * Routines, export, the workout notification (#31) and Sign out (#85 S5b,
 * ADR-015): live-only, owner-only.
 * Isolates routine read failures so Export and Sign out stay usable even when
 * routines can't be loaded.
 */
export default async function SettingsPage() {
  const read = await readAsOwner(async (supabase): Promise<RoutinesRead> => {
    try {
      return await loadRoutines(supabase);
    } catch {
      return { status: "error" };
    }
  });
  if (read.state !== "owner") return <NotOwner access={read} />;

  const routines = read.data;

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
        {routines.status === "ok" ? (
          <SettingsRoutines userId={read.userId} initialItems={routines.items} />
        ) : routines.status === "unsupported" ? (
          <section aria-labelledby="routines-heading" className="flex flex-col border-t-3 border-ink">
            <h2 id="routines-heading" className={`flex min-h-[46px] items-center ${heading}`}>
              Routines
            </h2>
            <p className="border-t border-line py-3">Routine editing isn&apos;t available right now.</p>
          </section>
        ) : (
          <section aria-labelledby="routines-heading" className="flex flex-col border-t-3 border-ink">
            <h2 id="routines-heading" className={`flex min-h-[46px] items-center ${heading}`}>
              Routines
            </h2>
            <div role="alert" className="flex min-h-[62px] items-center gap-3 border-t border-line py-2">
              <p className="flex-1 font-semibold">Routines can&apos;t be loaded right now.</p>
              <div>
                <RetryButton />
              </div>
            </div>
          </section>
        )}
        <ExportSection />
        <div className="border-t-3 border-ink pl-20">
          <NotificationSwitch userId={read.userId} />
          <SignOutButton sessionId={read.sessionId} row />
        </div>
      </div>
    </PageShell>
  );
}
