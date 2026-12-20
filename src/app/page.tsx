import { DataUnavailable, NotOwner } from "@/components/access-gate";
import { AttendanceCard } from "@/components/attendance-card";
import { HistorySection } from "@/components/history-section";
import { HomePrimary } from "@/components/home-primary";
import { PageShell } from "@/components/page-shell";
import { WeightSection } from "@/components/weight-section";
import { attendance, ATTENDANCE_CHART_PERIODS, localDate } from "@/domain/attendance";
import { presetPlan } from "@/domain/draft";
import { ROUTINES } from "@/domain/routines";
import { nextPreset } from "@/domain/rotation";
import { readAsOwner } from "@/lib/access";
import { loadBodyMetrics, loadHistory } from "@/lib/history";

function param(value: string | string[] | undefined): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

/**
 * Home (§4 "Hierarchy", ADR-015): launch or resume first, then attendance
 * and a quick weigh-in, then history, where choosing an exercise reveals its
 * graph. The weight trend sits behind a disclosure, so only one chart shows
 * at first.
 */
export default async function Home({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [read, params] = await Promise.all([
    readAsOwner((supabase) =>
      Promise.all([loadHistory(supabase), loadBodyMetrics(supabase)] as const),
    ),
    searchParams,
  ]);
  if (read.state !== "owner") return <NotOwner access={read} />;

  const [history, metrics] = read.data;
  if (!history.ok) return <DataUnavailable />;

  const now = new Date();

  return (
    <PageShell signedIn>
      <HomePrimary
        userId={read.userId}
        plans={{ A: presetPlan(ROUTINES.A, history.workouts), B: presetPlan(ROUTINES.B, history.workouts) }}
        suggested={nextPreset(history.workouts)}
        saved={params.saved === "1"}
      />
      <AttendanceCard
        periods={{
          week: attendance(history.workouts, "week", now).slice(-ATTENDANCE_CHART_PERIODS),
          month: attendance(history.workouts, "month", now).slice(-ATTENDANCE_CHART_PERIODS),
          year: attendance(history.workouts, "year", now).slice(-ATTENDANCE_CHART_PERIODS),
        }}
      />
      <WeightSection today={localDate(now)} metrics={metrics.ok ? metrics.rows : null} />
      <HistorySection
        userId={read.userId}
        workouts={history.workouts}
        exercise={param(params.exercise)}
        metrics={metrics.ok ? metrics.rows : []}
        showAll={params.history === "all"}
      />
    </PageShell>
  );
}
