import { redirect } from "next/navigation";
import { DataUnavailable, NotOwner } from "@/components/access-gate";
import { HomePrimary } from "@/components/home-primary";
import { PageShell } from "@/components/page-shell";
import { presetPlan } from "@/domain/draft";
import { ROUTINES } from "@/domain/routines";
import { nextPreset } from "@/domain/rotation";
import { readAsOwner } from "@/lib/access";
import { loadHomeWorkouts } from "@/lib/history";
import { legacyHistoryRedirect } from "@/lib/history-navigation";

/**
 * Home (#16, ADR-013, ADR-014, ADR-015): Start or resume a workout only.
 * Reads the slimmed `HomeWorkoutSummary` projection across every source with
 * zero body-metrics reads; legacy `/?exercise=…` and `/?history=all` links
 * redirect to `/history?…#history`.
 */
export default async function Home({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const legacy = legacyHistoryRedirect(params);
  if (legacy) redirect(legacy);

  const read = await readAsOwner((supabase) => loadHomeWorkouts(supabase));
  if (read.state !== "owner") return <NotOwner access={read} />;
  if (!read.data.ok) return <DataUnavailable sessionId={read.sessionId} />;

  const workouts = read.data.rows;

  return (
    <PageShell sessionId={read.sessionId} activeTab="home">
      <HomePrimary
        userId={read.userId}
        plans={{ A: presetPlan(ROUTINES.A, workouts), B: presetPlan(ROUTINES.B, workouts) }}
        suggested={nextPreset(workouts)}
      />
    </PageShell>
  );
}
