import type { Metadata } from "next";
import { DataUnavailable, NotOwner } from "@/components/access-gate";
import { SafeLink } from "@/components/move-guard";
import { NavLink } from "@/components/nav-link";
import { PageShell } from "@/components/page-shell";
import { ReportMonthPicker } from "@/components/report-month-picker";
import { buttonQuiet } from "@/components/styles";
import { localDate } from "@/domain/attendance";
import {
  formatDay,
  formatDecimal,
  formatMonth,
  formatMonthShort,
  formatSignedDelta,
} from "@/domain/format";
import {
  availableReportMonths,
  buildMonthlyReport,
  nextMonth,
  parseReportMonth,
  previousMonth,
  type BodyMetricMonthlySummary,
  type ReportCountMetric,
} from "@/domain/monthly-report";
import { readAsOwner } from "@/lib/access";
import { loadBodyMetrics, loadHistory, loadHistoryPageData } from "@/lib/history";
import { historyHref, workoutHref } from "@/lib/history-navigation";
import { loadRoutinesBestEffort } from "@/lib/routines";

export const metadata: Metadata = { title: "Monthly report · Lift Tracker" };

const muted = "text-sm text-neutral-600 dark:text-neutral-400";
const card = "flex flex-col gap-3 rounded-xl border border-neutral-300 p-3 dark:border-neutral-700";
const linkRow =
  "flex min-h-[44px] items-center justify-between gap-3 rounded-md py-1.5 hover:bg-neutral-100 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 dark:hover:bg-neutral-800 dark:focus-visible:outline-emerald-400";

function param(value: string | string[] | undefined): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function formatDaySpan(start: string, end: string): string {
  const startDay = Number(start.slice(8, 10));
  const endDay = Number(end.slice(8, 10));
  const monthShort = formatMonthShort(start);
  return startDay === endDay ? `${startDay} ${monthShort}` : `${startDay}–${endDay} ${monthShort}`;
}

function formatCountDelta(delta: number): string {
  if (delta === 0) return "0";
  return delta > 0 ? `+${delta}` : `−${Math.abs(delta)}`;
}

function deltaTone(delta: number): string {
  if (delta > 0) return "text-emerald-800 dark:text-emerald-300";
  if (delta < 0) return "text-amber-800 dark:text-amber-300";
  return "text-neutral-600 dark:text-neutral-400";
}

function OverviewTile({ label, metric }: { label: string; metric: ReportCountMetric }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-lg border border-neutral-200 px-3 py-2 dark:border-neutral-800">
      <span className="text-xs text-neutral-600 dark:text-neutral-400">{label}</span>
      <div className="flex items-baseline gap-2 tabular-nums">
        <span className="text-xl font-semibold">{metric.value}</span>
        {metric.delta !== null ? (
          <span className={`text-xs font-medium ${deltaTone(metric.delta)}`}>
            {formatCountDelta(metric.delta)}
          </span>
        ) : null}
      </div>
    </div>
  );
}

function MetricRow({
  label,
  unit,
  summary,
  prevMonthShort,
}: {
  label: string;
  unit: string;
  summary: BodyMetricMonthlySummary;
  prevMonthShort: string;
}) {
  const readings = `${summary.count} ${summary.count === 1 ? "reading" : "readings"}`;
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 tabular-nums">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="font-medium">{label}</span>
        <span className="text-base font-semibold">
          {formatDecimal(summary.mean)} {unit} avg
        </span>
        <span className="text-xs text-neutral-600 dark:text-neutral-400">({readings})</span>
      </div>
      {summary.delta !== null ? (
        <span className="text-sm font-medium text-neutral-700 dark:text-neutral-300">
          {formatSignedDelta(summary.delta, unit)} vs {prevMonthShort}
        </span>
      ) : (
        <span className="text-xs text-neutral-600 dark:text-neutral-400">No {prevMonthShort} readings</span>
      )}
    </div>
  );
}

/**
 * On-demand monthly training report (`/history/report?month=YYYY-MM`, #50,
 * W4-18, ADR-012, ADR-015). Live-only; isolates body-metrics and routines read
 * failures so workouts always render cleanly.
 */
export default async function MonthlyReportPage({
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
  const currentMonth = today.slice(0, 7);
  const selectedMonth = parseReportMonth(param(params.month), today);
  const metricRows = metrics.ok ? metrics.rows : null;

  const report = buildMonthlyReport(history.workouts, metricRows, routines, selectedMonth, now);
  const monthList = availableReportMonths(history.workouts, metricRows, today, report.month);
  const earliestListed = monthList[monthList.length - 1] ?? report.month;
  const prevTarget = report.month > earliestListed ? previousMonth(report.month) : null;
  const nextTarget = report.month < currentMonth ? nextMonth(report.month) : null;

  const monthLabel = formatMonth(`${report.month}-01`);
  const prevMonthLabel = formatMonth(`${report.prevMonth}-01`);
  const prevMonthShortBase = formatMonthShort(`${report.prevMonth}-01`);
  const prevMonthShort =
    report.prevMonth.slice(0, 4) !== report.month.slice(0, 4)
      ? `${prevMonthShortBase} ${report.prevMonth.slice(0, 4)}`
      : prevMonthShortBase;
  const countCompareText = report.inProgress
    ? `vs ${formatDaySpan(report.prevCountStart, report.prevCountEnd)}`
    : `vs ${prevMonthShort}`;
  const captionParts = [
    report.inProgress ? formatDaySpan(report.monthStart, report.monthEnd) : null,
    !report.hasPrevWorkouts ? `No workouts in ${prevMonthLabel} to compare.` : null,
  ].filter((part): part is string => part !== null);

  return (
    <PageShell sessionId={read.sessionId} activeTab="history">
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold">Monthly report</h2>
            {report.inProgress ? (
              <span className="rounded-full border border-emerald-700 px-2 py-0.5 text-xs font-medium text-emerald-800 dark:border-emerald-400 dark:text-emerald-300">
                In progress
              </span>
            ) : null}
          </div>
          <NavLink href="/history" pendingLabel="Opening History…" className={`${buttonQuiet} -my-2 -mr-3`}>
            ← History
          </NavLink>
        </div>

        <ReportMonthPicker
          selectedMonth={report.month}
          prevMonth={prevTarget}
          nextMonth={nextTarget}
          options={monthList.map((m) => ({ value: m, label: formatMonth(`${m}-01`) }))}
        />

        {captionParts.length > 0 ? (
          <p className="text-xs text-neutral-600 tabular-nums dark:text-neutral-400">
            {captionParts.join(" · ")}
          </p>
        ) : null}
      </div>

      <section aria-labelledby="overview-heading" className={card}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 id="overview-heading" className="font-semibold">
            Overview
          </h3>
          {report.hasPrevWorkouts ? (
            <span className="text-xs text-neutral-600 tabular-nums dark:text-neutral-400">{countCompareText}</span>
          ) : null}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <OverviewTile label="Workouts" metric={report.overview.workouts} />
          <OverviewTile label="Active days" metric={report.overview.activeDays} />
          <OverviewTile label="Working sets" metric={report.overview.workingSets} />
          <OverviewTile label="New PRs" metric={report.overview.prs} />
        </div>
        {report.overview.workouts.value === 0 ? (
          <p className={muted}>No workouts logged in {monthLabel}.</p>
        ) : null}
      </section>

      {report.hasPrevWorkouts && report.overview.workouts.value > 0 ? (
        <section aria-labelledby="improved-heading" className={card}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 id="improved-heading" className="font-semibold">
              Improved lifts
            </h3>
            <span className="text-xs text-neutral-600 dark:text-neutral-400">
              {report.inProgress ? `vs full ${prevMonthShort}` : `vs ${prevMonthShort}`}
            </span>
          </div>
          {report.comparedLiftCount === 0 ? (
            <p className={muted}>No lifts logged in both months to compare.</p>
          ) : report.improvedLifts.length === 0 ? (
            <p className={muted}>No lifts beat {prevMonthShort}&apos;s best.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-neutral-200 dark:divide-neutral-800">
              {report.improvedLifts.map((lift) => (
                <li key={lift.exerciseId}>
                  <SafeLink href={historyHref({ exercise: lift.exerciseId })} className={linkRow}>
                    <div className="flex min-w-0 flex-col">
                      <span className="font-medium wrap-anywhere">{lift.label}</span>
                      <span className="text-xs text-neutral-600 tabular-nums dark:text-neutral-400">
                        {lift.detailText}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5 tabular-nums">
                      <span className="text-sm font-semibold text-emerald-800 dark:text-emerald-300">
                        {lift.deltaText}
                      </span>
                      <span aria-hidden="true" className="text-sm text-neutral-600 dark:text-neutral-400">
                        →
                      </span>
                    </div>
                  </SafeLink>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {report.prHighlights.length > 0 ? (
        <section aria-labelledby="prs-heading" className={card}>
          <h3 id="prs-heading" className="font-semibold">
            PR highlights
          </h3>
          <ul className="flex flex-col divide-y divide-neutral-200 dark:divide-neutral-800">
            {report.prHighlights.map((pr, index) => (
              <li key={`${pr.workoutId}-${pr.exerciseId}-${index}`}>
                <SafeLink href={workoutHref(pr.workoutId)} className={linkRow}>
                  <div className="flex min-w-0 flex-col">
                    <span className="font-medium wrap-anywhere">★ {pr.exerciseLabel}</span>
                    <span className="text-xs text-neutral-600 tabular-nums dark:text-neutral-400">
                      {formatDay(pr.date)} · {pr.workoutTitle}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5 tabular-nums">
                    <span className="text-sm font-medium">{pr.setText}</span>
                    <span aria-hidden="true" className="text-sm text-neutral-600 dark:text-neutral-400">
                      →
                    </span>
                  </div>
                </SafeLink>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {report.hasPrevWorkouts && report.regularGroupCount > 0 ? (
        <section aria-labelledby="frequency-heading" className={card}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 id="frequency-heading" className="font-semibold">
              Less frequent or absent
            </h3>
            <span className="text-xs text-neutral-600 tabular-nums dark:text-neutral-400">{countCompareText}</span>
          </div>
          {report.regularDrops.length === 0 ? (
            <p className={muted}>All regular exercises kept up.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-neutral-200 dark:divide-neutral-800">
              {report.regularDrops.map((drop) => {
                const statusText = drop.absent
                  ? `Absent (0 vs ${drop.prevCount})`
                  : `${drop.currentCount} vs ${drop.prevCount}`;
                if (drop.linkExerciseId) {
                  return (
                    <li key={drop.key}>
                      <SafeLink href={historyHref({ exercise: drop.linkExerciseId })} className={linkRow}>
                        <span className="min-w-0 font-medium wrap-anywhere">{drop.label}</span>
                        <div className="flex shrink-0 items-center gap-1.5 tabular-nums">
                          <span className="text-sm font-medium text-amber-800 dark:text-amber-300">{statusText}</span>
                          <span aria-hidden="true" className="text-sm text-neutral-600 dark:text-neutral-400">
                            →
                          </span>
                        </div>
                      </SafeLink>
                    </li>
                  );
                }
                return (
                  <li key={drop.key} className="flex min-h-[44px] items-center justify-between gap-3 py-1.5">
                    <span className="min-w-0 font-medium wrap-anywhere">{drop.label}</span>
                    <span className="shrink-0 text-sm font-medium text-amber-800 tabular-nums dark:text-amber-300">
                      {statusText}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      ) : null}

      <section aria-labelledby="body-heading" className={card}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 id="body-heading" className="font-semibold">
            Body metrics
          </h3>
          {report.bodyMetrics && (report.bodyMetrics.weight || report.bodyMetrics.waist) ? (
            <SafeLink
              href="/history#body-metrics"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md px-2 -my-2 -mr-2 text-xs font-medium underline underline-offset-4 hover:bg-neutral-100 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 dark:hover:bg-neutral-800 dark:focus-visible:outline-emerald-400"
            >
              Trends →
            </SafeLink>
          ) : null}
        </div>
        {report.bodyMetrics === null ? (
          <p className={muted}>Weigh-ins can&apos;t be loaded right now. Try again later.</p>
        ) : (
          <div className="flex flex-col gap-2">
            {report.bodyMetrics.weight ? (
              <MetricRow
                label="Weight"
                unit="kg"
                summary={report.bodyMetrics.weight}
                prevMonthShort={prevMonthShort}
              />
            ) : (
              <p className={muted}>No weight readings</p>
            )}
            {report.bodyMetrics.waist ? (
              <MetricRow
                label="Waist"
                unit="cm"
                summary={report.bodyMetrics.waist}
                prevMonthShort={prevMonthShort}
              />
            ) : null}
          </div>
        )}
      </section>
    </PageShell>
  );
}
