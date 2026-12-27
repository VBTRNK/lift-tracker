import type { Metadata } from "next";
import { DataUnavailable, NotOwner } from "@/components/access-gate";
import { Icon } from "@/components/icon";
import { NavLink } from "@/components/nav-link";
import { PageShell } from "@/components/page-shell";
import {
  LiftSparkline,
  ProgressLiftLink,
  ProgressScrollRestore,
  SetsThisWeek,
} from "@/components/progress-charts";
import { heading, mutedText } from "@/components/styles";
import { localDate } from "@/domain/attendance";
import { formatMonthName } from "@/domain/format";
import { loggedExercises } from "@/domain/lift-graph";
import {
  liftOrder,
  liftPreview,
  liftRowText,
  sparkDomain,
  sparkPoints,
  weeklySetsLabel,
  weeklySetsRows,
  weekPlan,
} from "@/domain/progress";
import { summarizeWeeklyVolume } from "@/domain/volume";
import { readAsOwner } from "@/lib/access";
import { loadHistory } from "@/lib/history";
import { liftHref, reportHref } from "@/lib/history-navigation";
import { loadRoutines, usableRoutines, type RoutineReadItem, type RoutinesRead } from "@/lib/routines";

export const metadata: Metadata = { title: "Progress · Lift Tracker" };

/**
 * Reads history and routines in parallel, isolating routine read errors so
 * done sets, 4-week averages, and lifts still render (P4).
 */
async function readProgress(supabase: Parameters<typeof loadHistory>[0]) {
  const [historyResult, routinesResult] = await Promise.allSettled([
    loadHistory(supabase),
    loadRoutines(supabase),
  ]);
  if (historyResult.status === "rejected") throw historyResult.reason;
  const routines: RoutinesRead =
    routinesResult.status === "fulfilled" ? routinesResult.value : { status: "error" };
  return { history: historyResult.value, routines };
}

/**
 * Progress (`/progress`, #85, 2c–2d, P1–P5, L1–L2): sets per muscle group
 * against this week's plan and 4-week average, link to the monthly report, and
 * every logged lift with its 3-month value, change, and sparkline.
 */
export default async function ProgressPage() {
  const read = await readAsOwner(readProgress);
  if (read.state !== "owner") return <NotOwner access={read} />;

  const { history, routines } = read.data;
  if (!history.ok) return <DataUnavailable sessionId={read.sessionId} />;

  const { workouts } = history;
  const now = new Date();
  const today = localDate(now);
  const volume = summarizeWeeklyVolume(workouts, now);
  const plan = weekPlan(routines);
  const setsRows = weeklySetsRows(volume, plan);
  const setsAria = weeklySetsLabel(setsRows, plan !== null);
  const routinesError = routines.status === "error";
  const invalidInRotation =
    routines.status === "ok"
      ? routines.items
          .filter(
            (item): item is Extract<RoutineReadItem, { status: "invalid" }> =>
              item.status === "invalid" && item.inRotation,
          )
          .map(({ key, title }) => ({ key, title }))
      : [];

  const exercises = loggedExercises(workouts);
  const exerciseById = new Map(exercises.map((entry) => [entry.id, entry]));
  const groups = liftOrder(workouts, usableRoutines(routines));
  const xDomain = sparkDomain(now);

  const reportLink = (
    <NavLink
      href={reportHref()}
      pendingLabel="Opening report…"
      className="-mr-1 inline-flex min-h-[44px] items-center gap-2 font-semibold"
    >
      <span>{formatMonthName(today)} report</span>
      <Icon name="forward" className="size-5 text-muted" />
    </NavLink>
  );

  const mainLifts = groups.filter((g) => g.title === null).flatMap((g) => g.lifts);
  const otherGroups = groups.filter((g) => g.title !== null);

  function renderRow(item: { id: string; label: string }) {
    const def = exerciseById.get(item.id)!;
    const row = liftPreview(workouts, def.id, def.metric_type, now);
    const { value, change } = liftRowText(row, def.unit_label);
    const points = sparkPoints(row.trend);
    return (
      <li key={item.id}>
        <ProgressLiftLink
          href={liftHref(item.id)}
          className="grid min-h-[54px] grid-cols-[80px_minmax(0,1fr)_60px_28px] items-center py-1.5 text-left"
        >
          <span className="pr-1 text-meta leading-[19px] whitespace-nowrap tracking-[-0.02em] tabular-nums">
            {value === "–" ? (
              <>
                <span aria-hidden="true" className="block font-bold">
                  –
                </span>
                <span className="sr-only">No points yet</span>
              </>
            ) : (
              <span className={`block font-bold ${row.grey ? "text-muted" : ""}`}>
                {value}
                {row.grey ? <span className="sr-only"> (older than 3 months)</span> : null}
              </span>
            )}
            {change !== null ? (
              <span className={`block ${row.change === 0 ? "text-muted" : ""}`}>{change}</span>
            ) : null}
          </span>
          <span className="min-w-0 pr-2 wrap-anywhere">{item.label}</span>
          <LiftSparkline xDomain={xDomain} points={points} />
          <span className="flex justify-end text-muted">
            <Icon name="forward" className="size-5" />
          </span>
        </ProgressLiftLink>
      </li>
    );
  }

  return (
    <PageShell sessionId={read.sessionId} activeTab="progress" title="Progress" headerRight={reportLink}>
      <ProgressScrollRestore />
      <div className="flex flex-col gap-3">
        <SetsThisWeek
          rows={setsRows}
          hasPlan={plan !== null}
          ariaLabel={setsAria}
          routinesError={routinesError}
          invalidRoutines={invalidInRotation}
        />

        {groups.length === 0 ? (
          <section aria-labelledby="lifts-heading" className="flex flex-col border-t-3 border-ink">
            <div className="flex min-h-[46px] items-center justify-between gap-2">
              <h2 id="lifts-heading" className={heading}>
                Lifts
              </h2>
              <span className="text-small text-muted">kg e1RM, 3 months</span>
            </div>
            <p className={`border-t border-line py-4 ${mutedText}`}>No finished workouts yet.</p>
          </section>
        ) : (
          <>
            {mainLifts.length > 0 ? (
              <section aria-labelledby="lifts-heading" className="flex flex-col border-t-3 border-ink">
                <div className="flex min-h-[46px] items-center justify-between gap-2">
                  <h2 id="lifts-heading" className={heading}>
                    Lifts
                  </h2>
                  <span className="text-small text-muted">kg e1RM, 3 months</span>
                </div>
                <ul className="flex flex-col divide-y divide-line border-t border-line">
                  {mainLifts.map(renderRow)}
                </ul>
              </section>
            ) : null}

            {otherGroups.map((group) => (
              <section
                key={group.title}
                aria-labelledby="other-lifts-heading"
                className="flex flex-col border-t-3 border-ink"
              >
                <div className="flex min-h-[46px] items-center justify-between gap-2">
                  <h2 id="other-lifts-heading" className={heading}>
                    {group.title}
                  </h2>
                  {mainLifts.length === 0 ? (
                    <span className="text-small text-muted">kg e1RM, 3 months</span>
                  ) : null}
                </div>
                <ul className="flex flex-col divide-y divide-line border-t border-line">
                  {group.lifts.map(renderRow)}
                </ul>
              </section>
            ))}
          </>
        )}
      </div>
    </PageShell>
  );
}
