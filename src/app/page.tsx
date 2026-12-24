import { redirect } from "next/navigation";
import { DataUnavailable, NotOwner } from "@/components/access-gate";
import { HomePrimary } from "@/components/home-primary";
import { KeepOffline } from "@/components/offline-mode";
import { PageShell } from "@/components/page-shell";
import { readAsOwner } from "@/lib/access";
import { savedRecap } from "@/domain/recap";
import { loadHomeWorkouts } from "@/lib/history";
import { legacyHistoryRedirect } from "@/lib/history-navigation";
import { buildSnapshot } from "@/lib/offline-data";

/**
 * Home (#16, ADR-013, ADR-014, ADR-015): Start or resume a workout only.
 * Reads the slimmed `HomeWorkoutSummary` projection across every source with
 * zero body-metrics reads; legacy `/?exercise=…` and `/?history=all` links
 * redirect to `/history?…#history`. The same rows fill the phone's copy for
 * use without signal; this page is its only writer.
 */
/** The time is taken before the read: it orders the phone's copies (`OfflineSnapshot.readAt`). */
async function readHistory(supabase: Parameters<typeof loadHomeWorkouts>[0]) {
  const readAt = Date.now();
  return { readAt, history: await loadHomeWorkouts(supabase) };
}

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const legacy = legacyHistoryRedirect(params);
  if (legacy) redirect(legacy);

  const read = await readAsOwner(readHistory);
  if (read.state !== "owner") return <NotOwner access={read} />;
  const { readAt, history } = read.data;
  // `saved` stays in the address here, so Retry can still bring the recap.
  const savedId = typeof params.saved === "string" ? params.saved : "";
  if (!history.ok) return <DataUnavailable sessionId={read.sessionId} saved={savedId !== ""} />;

  const snapshot = buildSnapshot(read.userId, read.sessionId, readAt, history.rows);
  const recap = savedRecap(history.rows, savedId);

  return (
    <PageShell sessionId={read.sessionId} activeTab="home">
      <HomePrimary
        userId={snapshot.userId}
        plans={snapshot.plans}
        suggested={snapshot.suggested}
        recap={recap}
      />
      <KeepOffline snapshot={snapshot} />
    </PageShell>
  );
}
