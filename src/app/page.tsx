import { DataUnavailable, NotOwner } from "@/components/access-gate";
import { AttendanceCard } from "@/components/attendance-card";
import { HistorySection } from "@/components/history-section";
import { HomePrimary } from "@/components/home-primary";
import { PageShell } from "@/components/page-shell";
import { WeightSection } from "@/components/weight-section";
import { attendance, localDate, summarizeAttendance } from "@/domain/attendance";
import { presetPlan } from "@/domain/draft";
import { ROUTINES } from "@/domain/routines";
import { nextPreset } from "@/domain/rotation";
import { getAccess } from "@/lib/access";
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
  const access = await getAccess();
  if (access.state !== "owner") return <NotOwner access={access} />;

  const [history, metrics, params] = await Promise.all([
    loadHistory(access.supabase),
    loadBodyMetrics(access.supabase),
    searchParams,
  ]);
  if (!history.ok) return <DataUnavailable />;

  const now = new Date();
  const series = (unit: "week" | "month") => {
    const periods = attendance(history.workouts, unit, now);
    return { periods, summary: summarizeAttendance(periods) };
  };

  return (
    <PageShell signedIn>
      <HomePrimary
        userId={access.userId}
        plans={{ A: presetPlan(ROUTINES.A, history.workouts), B: presetPlan(ROUTINES.B, history.workouts) }}
        suggested={nextPreset(history.workouts)}
        saved={params.saved === "1"}
      />
      <AttendanceCard week={series("week")} month={series("month")} />
      <WeightSection today={localDate(now)} metrics={metrics.ok ? metrics.rows : null} />
      <HistorySection
        userId={access.userId}
        workouts={history.workouts}
        exercise={param(params.exercise)}
        load={param(params.load)}
        showAll={params.history === "all"}
      />
    </PageShell>
  );
}
