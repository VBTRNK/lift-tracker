import type { Metadata } from "next";
import { DataUnavailable, NotOwner } from "@/components/access-gate";
import { AttendanceCard } from "@/components/attendance-card";
import { BodyMetricsCard } from "@/components/body-metrics-card";
import { ExportSection } from "@/components/export-section";
import { HashScroll } from "@/components/hash-scroll";
import { HistorySection } from "@/components/history-section";
import { NavLink } from "@/components/nav-link";
import { PageShell } from "@/components/page-shell";
import { buttonQuiet } from "@/components/styles";
import { VolumeCard } from "@/components/volume-card";
import { attendance, ATTENDANCE_CHART_PERIODS, localDate } from "@/domain/attendance";
import { summarizeHeatmapDays } from "@/domain/heatmap";
import { summarizeWeeklyVolume } from "@/domain/volume";
import { readAsOwner } from "@/lib/access";
import { loadBodyMetrics, loadHistory, loadHistoryPageData } from "@/lib/history";
import { loadRoutinesBestEffort } from "@/lib/routines";

export const metadata: Metadata = { title: "History · Lift Tracker" };

function param(value: string | string[] | undefined): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

/**
 * History & Trends (#16, #36, #46, ADR-015): Attendance (Week/Month/Year/Days),
 * Volume (This week/Last week/4w avg), Body metrics (trend directly visible +
 * swipe-to-delete list), and Lift progress & Workouts. `loadHistoryPageData`
 * isolates body-metrics read failures from workouts and auth.
 */
export default async function HistoryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [read, params] = await Promise.all([
    readAsOwner(async (supabase) => {
      const [pageData, routines] = await Promise.all([
        loadHistoryPageData(
          () => loadHistory(supabase),
          () => loadBodyMetrics(supabase),
        ),
        loadRoutinesBestEffort(supabase),
      ]);
      return { ...pageData, routines };
    }),
    searchParams,
  ]);
  if (read.state !== "owner") return <NotOwner access={read} />;

  const { history, metrics, routines } = read.data;
  if (!history.ok) return <DataUnavailable sessionId={read.sessionId} />;

  const now = new Date();
  const today = localDate(now);
  const exercise = param(params.exercise);
  const workout = param(params.workout);
  const showAll = params.history === "all";
  const scrollKey = `${exercise ?? ""}|${workout ?? ""}|${showAll ? "1" : "0"}`;

  return (
    <PageShell sessionId={read.sessionId} activeTab="history">
      <div className="-my-2 flex items-center justify-end">
        <NavLink href="/history/report" pendingLabel="Opening report…" className={`${buttonQuiet} -mr-3`}>
          Monthly report
        </NavLink>
      </div>
      <AttendanceCard
        periods={{
          week: attendance(history.workouts, "week", now).slice(-ATTENDANCE_CHART_PERIODS),
          month: attendance(history.workouts, "month", now).slice(-ATTENDANCE_CHART_PERIODS),
          year: attendance(history.workouts, "year", now).slice(-ATTENDANCE_CHART_PERIODS),
        }}
        today={today}
        heatmapDays={summarizeHeatmapDays(history.workouts, now)}
      />
      <VolumeCard volume={summarizeWeeklyVolume(history.workouts, now)} />
      <BodyMetricsCard today={today} metrics={metrics.ok ? metrics.rows : null} />
      <HistorySection
        userId={read.userId}
        workouts={history.workouts}
        routines={routines}
        exercise={exercise}
        workout={workout}
        showAll={showAll}
      />
      <ExportSection />
      <HashScroll scrollKey={scrollKey} />
    </PageShell>
  );
}
