import type { Metadata } from "next";
import { DataUnavailable, NotOwner } from "@/components/access-gate";
import { Icon } from "@/components/icon";
import { SafeLink } from "@/components/move-guard";
import { PageShell } from "@/components/page-shell";
import { ReportMonthPicker, ReportPendingBody } from "@/components/report-month-picker";
import { heading, mutedText } from "@/components/styles";
import { localDate } from "@/domain/attendance";
import { toHundredths } from "@/domain/decimal";
import {
  formatDecimal,
  formatMonth,
  formatMonthHeading,
  formatMonthShort,
  formatWeekday,
} from "@/domain/format";
import {
  availableReportMonths,
  buildMonthlyReport,
  liftRows,
  nextMonth,
  parseReportMonth,
  previousMonth,
  type BodyMetricMonthlySummary,
  type ReportCountMetric,
  type ReportRow,
} from "@/domain/monthly-report";
import { readAsOwner } from "@/lib/access";
import { loadBodyMetrics, loadHistory, loadHistoryPageData } from "@/lib/history";
import { liftHref, workoutHref } from "@/lib/history-navigation";
import { loadRoutinesBestEffort } from "@/lib/routines";

export const metadata: Metadata = { title: "Monthly report · Lift Tracker" };

function param(value: string | string[] | undefined): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function formatDaySpan(start: string, end: string, monthShort: string): string {
  const startDay = Number(start.slice(8, 10));
  const endDay = Number(end.slice(8, 10));
  return startDay === endDay ? `${startDay} ${monthShort}` : `${startDay}–${endDay} ${monthShort}`;
}

/** Signed delta without unit, using `±0` for zero (4b, `report` / `prs`). */
function formatSignedNumber(delta: number): string {
  const value = toHundredths(delta);
  if (value === 0) return "±0";
  const sign = value > 0 ? "+" : "−";
  return `${sign}${formatDecimal(Math.abs(value))}`;
}

function OverviewFigure({ label, metric }: { label: string; metric: ReportCountMetric }) {
  return (
    <div>
      <div className="text-figure font-extrabold tracking-[-0.02em]">{metric.value}</div>
      <div className="mt-1.5 text-meta text-muted">
        {label}
        {metric.delta !== null ? (
          <>
            {" "}
            <span className="font-semibold text-ink tabular-nums">
              {formatSignedNumber(metric.delta)}
            </span>
          </>
        ) : null}
      </div>
    </div>
  );
}

function LiftReportRow({ row }: { row: ReportRow }) {
  const changeText = row.change ? row.change.replace(" e1RM", "") : "";

  if (row.prs.length === 0) {
    return (
      <li className="[&:has(>details[open])+li>*]:border-t-0">
        <SafeLink
          href={liftHref(row.id)}
          className="grid min-h-[56px] grid-cols-[80px_minmax(0,1fr)_28px] items-center border-t border-line py-2 text-left"
        >
          <span className="pr-1.5 text-meta font-bold whitespace-nowrap tracking-[-0.01em] tabular-nums">
            {changeText}
          </span>
          <span className="min-w-0 pr-2">
            <span className="block wrap-anywhere">{row.label}</span>
            <span className="mt-0.5 block text-meta text-muted">{row.below}</span>
          </span>
          <span className="flex justify-end text-muted">
            <Icon name="forward" className="size-5" />
          </span>
        </SafeLink>
      </li>
    );
  }

  return (
    <li className="[&:has(>details[open])+li>*]:border-t-0">
      <details className="group border-t border-line open:border-t-3 open:border-b-3 open:border-ink">
        <summary className="grid min-h-[56px] cursor-pointer list-none grid-cols-[80px_minmax(0,1fr)_auto_28px] items-center py-2 text-left [&::-webkit-details-marker]:hidden">
          <span className="pr-1.5 text-meta font-bold whitespace-nowrap tracking-[-0.01em] tabular-nums">
            {changeText}
          </span>
          <span className="min-w-0 pr-2">
            <span className="block group-open:font-bold wrap-anywhere">{row.label}</span>
            <span className="mt-0.5 block text-meta text-muted">{row.below}</span>
          </span>
          <span className="text-meta whitespace-nowrap tabular-nums">
            {row.prs.length} {row.prs.length === 1 ? "PR" : "PRs"}
          </span>
          <span className="flex justify-end text-muted">
            <Icon name="open" className="size-5 group-open:rotate-180" strokeWidth={2.4} />
          </span>
        </summary>
        <ul className="flex flex-col pb-2">
          {row.prs.map((pr, index) => (
            <li key={`${pr.workoutId}-${index}`}>
              <SafeLink
                href={workoutHref(pr.workoutId)}
                className="grid min-h-[44px] grid-cols-[80px_minmax(0,1fr)_28px] items-center py-1.5 text-left"
              >
                <span className="pr-2 font-semibold whitespace-nowrap tabular-nums">
                  {formatWeekday(pr.date)}
                </span>
                <span className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 pr-1">
                  <span className="tabular-nums wrap-anywhere">{pr.setText}</span>
                  <span className="text-meta text-muted wrap-anywhere">{pr.workoutTitle}</span>
                </span>
                <span className="flex justify-end text-muted">
                  <Icon name="forward" className="size-5" />
                </span>
              </SafeLink>
            </li>
          ))}
          <li>
            <SafeLink
              href={liftHref(row.id)}
              className="grid min-h-[44px] grid-cols-[80px_minmax(0,1fr)_28px] items-center py-1.5 text-left"
            >
              <span aria-hidden="true" />
              <span>Chart</span>
              <span className="flex justify-end text-muted">
                <Icon name="forward" className="size-5" />
              </span>
            </SafeLink>
          </li>
        </ul>
      </details>
    </li>
  );
}

function MetricRow({
  label,
  unit,
  summary,
}: {
  label: string;
  unit: string;
  summary: BodyMetricMonthlySummary;
}) {
  return (
    <li className="grid min-h-[46px] grid-cols-[80px_minmax(0,1fr)_auto] items-center border-t border-line py-2 tabular-nums">
      <span className="pr-1.5 text-meta font-bold whitespace-nowrap tracking-[-0.01em]">
        {formatDecimal(summary.mean)} {unit}
      </span>
      <span>{label}</span>
      <span>{summary.delta !== null ? formatSignedNumber(summary.delta) : ""}</span>
    </li>
  );
}

/**
 * On-demand monthly training report (`/history/report?month=YYYY-MM`, #50,
 * #85, 4a–4d, ADR-012, ADR-015). Live-only; isolates body-metrics and routines
 * read failures so workouts always render cleanly.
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
  const rows = liftRows(report);
  const monthList = availableReportMonths(history.workouts, metricRows, today, report.month);
  const earliestListed = monthList[monthList.length - 1] ?? report.month;
  const prevTarget = report.month > earliestListed ? previousMonth(report.month) : null;
  const nextTarget = report.month < currentMonth ? nextMonth(report.month) : null;

  const prevMonthHeading = formatMonthHeading(report.prevMonth, `${report.month}-01`);
  const prevMonthShortBase = formatMonthShort(`${report.prevMonth}-01`);
  const prevMonthShort =
    report.prevMonth.slice(0, 4) !== report.month.slice(0, 4)
      ? `${prevMonthShortBase} ${report.prevMonth.slice(0, 4)}`
      : prevMonthShortBase;
  const countCompareText = report.inProgress
    ? `vs ${formatDaySpan(report.prevCountStart, report.prevCountEnd, prevMonthShort)}`
    : `vs ${prevMonthHeading}`;

  const showBody =
    report.bodyMetrics === null ||
    report.bodyMetrics.weight !== null ||
    report.bodyMetrics.waist !== null;

  return (
    <PageShell
      sessionId={read.sessionId}
      activeTab="progress"
      title="Monthly report"
      sub
      back={{ href: "/progress", pending: "Opening Progress…" }}
      gatedHeader={
        <ReportMonthPicker
          selectedMonth={report.month}
          prevMonth={
            prevTarget ? { value: prevTarget, label: formatMonth(`${prevTarget}-01`) } : null
          }
          nextMonth={
            nextTarget ? { value: nextTarget, label: formatMonth(`${nextTarget}-01`) } : null
          }
          options={monthList.map((m) => ({
            value: m,
            label: formatMonth(`${m}-01`),
            headingLabel: formatMonthHeading(m, today),
          }))}
        />
      }
    >
      <ReportPendingBody>
        <section aria-label="Overview" className="border-t-3 border-ink">
          <div
            className={`grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-x-2 pt-[18px] ${
              report.hasPrevWorkouts ? "pb-2" : "pb-[18px]"
            }`}
          >
            <OverviewFigure label="workouts" metric={report.overview.workouts} />
            <OverviewFigure label="sets" metric={report.overview.workingSets} />
            <OverviewFigure label="PRs" metric={report.overview.prs} />
          </div>
          {report.hasPrevWorkouts ? (
            <p className="pb-[18px] text-small text-muted tabular-nums">{countCompareText}</p>
          ) : null}
        </section>

        {rows.length > 0 ? (
          <section
            aria-labelledby="lifts-heading"
            className="border-t-3 border-ink pb-2 [&:has(>ul>li:last-child>details[open])]:pb-0 [&:has(>ul>li:last-child>details[open])+section]:border-t-0"
          >
            <div className="flex min-h-[46px] items-center justify-between gap-2">
              <h2 id="lifts-heading" className={heading}>
                Lifts
              </h2>
              {report.improvedLifts.length > 0 ? (
                <span className="text-small text-muted">vs {prevMonthHeading}</span>
              ) : null}
            </div>
            <ul key={report.month} className="flex flex-col">
              {rows.map((row) => (
                <LiftReportRow key={row.id} row={row} />
              ))}
            </ul>
          </section>
        ) : null}

        {report.regularDrops.length > 0 ? (
          <section aria-labelledby="less-often-heading" className="border-t-3 border-ink pb-2">
            <div className="flex min-h-[46px] items-center justify-between gap-2">
              <h2 id="less-often-heading" className={heading}>
                Less often
              </h2>
              <span className="text-small text-muted tabular-nums">{countCompareText}</span>
            </div>
            <ul className="flex flex-col">
              {report.regularDrops.map((drop) => {
                const counts = `${drop.currentCount} vs ${drop.prevCount}`;
                return (
                  <li key={drop.key}>
                    {drop.linkExerciseId ? (
                      <SafeLink
                        href={liftHref(drop.linkExerciseId)}
                        className="grid min-h-[46px] grid-cols-[80px_minmax(0,1fr)_28px] items-center border-t border-line py-2 text-left"
                      >
                        <span className="pr-2 font-bold whitespace-nowrap tabular-nums">
                          {counts}
                        </span>
                        <span className="min-w-0 pr-2 wrap-anywhere">{drop.label}</span>
                        <span className="flex justify-end text-muted">
                          <Icon name="forward" className="size-5" />
                        </span>
                      </SafeLink>
                    ) : (
                      <div className="grid min-h-[46px] grid-cols-[80px_minmax(0,1fr)] items-center border-t border-line py-2">
                        <span className="pr-2 font-bold whitespace-nowrap tabular-nums">
                          {counts}
                        </span>
                        <span className="min-w-0 wrap-anywhere">{drop.label}</span>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}

        {showBody ? (
          <section aria-labelledby="body-heading" className="border-t-3 border-ink">
            <div className="flex min-h-[46px] items-center justify-between gap-2">
              <h2 id="body-heading" className={heading}>
                Body
              </h2>
            </div>
            {report.bodyMetrics === null ? (
              <p className={`border-t border-line py-3 ${mutedText}`}>
                Weigh-ins can&apos;t be loaded right now. Try again later.
              </p>
            ) : (
              <ul className="flex flex-col">
                {report.bodyMetrics.weight ? (
                  <MetricRow label="Weight" unit="kg" summary={report.bodyMetrics.weight} />
                ) : null}
                {report.bodyMetrics.waist ? (
                  <MetricRow label="Waist" unit="cm" summary={report.bodyMetrics.waist} />
                ) : null}
              </ul>
            )}
          </section>
        ) : null}
      </ReportPendingBody>
    </PageShell>
  );
}
