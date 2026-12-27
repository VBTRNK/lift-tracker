import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { DataUnavailable, NotOwner } from "@/components/access-gate";
import { ExerciseIcon } from "@/components/exercise-icon";
import { Icon } from "@/components/icon";
import { LiftDetail, type SeriesBundle } from "@/components/lift-detail";
import { SafeLink } from "@/components/move-guard";
import { PageShell } from "@/components/page-shell";
import { BackToProgress } from "@/components/progress-charts";
import { localDate } from "@/domain/attendance";
import { exerciseIcon } from "@/domain/exercise-icons";
import { LIFT_RANGES, liftView, type LiftRange } from "@/domain/progress";
import { readAsOwner } from "@/lib/access";
import { loadHistory } from "@/lib/history";
import { resolveLiftPage } from "@/lib/history-navigation";

export const metadata: Metadata = { title: "Lift · Lift Tracker" };

/**
 * One lift's progress page (`/progress/lift?exercise=…`, #85, L3–L6):
 * latest figure, 3-month change, range-switchable chart, personal best, and
 * dated workout list linking back to each full session.
 */
export default async function LiftPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  if (typeof params.exercise !== "string" || params.exercise === "") {
    redirect("/progress");
  }

  const read = await readAsOwner((supabase) => loadHistory(supabase));
  if (read.state !== "owner") return <NotOwner access={read} />;

  const history = read.data;
  if (!history.ok) return <DataUnavailable sessionId={read.sessionId} />;

  const resolved = resolveLiftPage(history.workouts, params);
  if ("redirect" in resolved) redirect(resolved.redirect);

  if ("text" in resolved) {
    return (
      <PageShell
        sessionId={read.sessionId}
        activeTab="progress"
        title="Lift"
        sub
        backNode={<BackToProgress />}
      >
        <div className="flex flex-col border-t-3 border-ink">
          <p className="flex min-h-[62px] items-center py-3 font-semibold">{resolved.text}</p>
          <SafeLink
            href={resolved.history}
            className="grid min-h-[54px] grid-cols-[80px_minmax(0,1fr)_auto] items-center border-y border-line text-left"
          >
            <span />
            <span>History</span>
            <span className="flex justify-end text-muted">
              <Icon name="forward" className="size-5" />
            </span>
          </SafeLink>
        </div>
      </PageShell>
    );
  }

  const { lift, all } = resolved;
  const now = new Date();
  const today = localDate(now);
  const initial = liftView(history.workouts, lift, now, "all");

  const bundles: SeriesBundle[] = initial.series.map((seriesKind) => {
    const base =
      seriesKind === initial.activeSeries
        ? initial
        : liftView(history.workouts, lift, now, "all", seriesKind);
    const charts = Object.fromEntries(
      LIFT_RANGES.map(({ id }) => {
        const ranged =
          id === "all" ? base : liftView(history.workouts, lift, now, id, seriesKind);
        return [id, { chart: ranged.chart, trendChart: ranged.trendChart }];
      }),
    ) as Record<LiftRange, { chart: typeof base.chart; trendChart: typeof base.trendChart }>;
    return {
      series: seriesKind,
      top: base.top,
      best: base.best,
      ranges: base.chart.ranges,
      charts,
      list: base.list,
    };
  });

  return (
    <PageShell
      sessionId={read.sessionId}
      activeTab="progress"
      title="Lift"
      gatedTitle={lift.label}
      sub
      backNode={<BackToProgress />}
      gatedHeaderRight={<ExerciseIcon name={exerciseIcon(lift.id, lift.metric_type)} size="md" />}
    >
      <LiftDetail
        liftId={lift.id}
        today={today}
        defaultSeries={initial.activeSeries}
        bundles={bundles}
        showAll={all}
      />
    </PageShell>
  );
}
