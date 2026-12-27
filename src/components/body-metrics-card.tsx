"use client";

import { useState, useTransition } from "react";
import { deleteWeighIn } from "@/app/actions/body-metrics";
import { LineChart } from "@/components/charts";
import { NavLink } from "@/components/nav-link";
import { useSession } from "@/components/session-gate";
import {
  buttonQuiet,
  errorText,
  heading,
  mutedText,
  part,
  switchButton,
  switchGroup,
} from "@/components/styles";
import {
  BODY_METRIC_KINDS,
  WEIGHT_RANGES,
  type BodyMetricKind,
  type WeightRange,
} from "@/domain/body-metrics";
import { buildBodyMetricSeries } from "@/domain/body-metrics-chart";
import { formatCalendarDate, formatDecimal } from "@/domain/format";
import type { BodyMetric } from "@/domain/types";
import { roundWeight } from "@/domain/weight";


/** How many readings the list shows before "Show all". */
const READINGS_PREVIEW = 10;

function describe(metric: BodyMetric): string {
  const parts: string[] = [];
  if (metric.weight_kg !== null) parts.push(`${formatDecimal(roundWeight(metric.weight_kg))} kg`);
  if (metric.waist_cm !== null) parts.push(`waist ${formatDecimal(metric.waist_cm)} cm`);
  return parts.join(" · ");
}

/**
 * Body metrics on `/history` (#16, #40, F11, Decision 1c-B, ADR-015):
 * `Weight | Waist` toggle, dated latest summary, trend chart directly visible
 * across shared `30D | 90D | 6M | All` ranges, and swipe + keyboard Delete
 * readings list. `metrics` is null when the metrics read failed.
 */
export function BodyMetricsCard({ today, metrics }: { today: string; metrics: BodyMetric[] | null }) {
  const [metric, setMetric] = useState<BodyMetricKind>("weight");
  const [range, setRange] = useState<WeightRange>("30d");

  if (metrics === null) {
    return (
      <section id="body-metrics" aria-labelledby="body-metrics-heading" className={`flex scroll-mt-4 flex-col gap-3 ${part}`}>
        <h2 id="body-metrics-heading" className={heading}>
          Body metrics
        </h2>
        <p>Weigh-ins can&apos;t be loaded right now. Try again later.</p>
      </section>
    );
  }

  const series = metrics.length > 0 ? buildBodyMetricSeries(metric, range, today, metrics) : null;

  return (
    <section id="body-metrics" aria-labelledby="body-metrics-heading" className={`flex scroll-mt-4 flex-col gap-3 ${part}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="body-metrics-heading" className={heading}>
          Body metrics
        </h2>
        {metrics.length === 0 ? null : (
          <div role="group" aria-label="Metric" className={switchGroup}>
            {BODY_METRIC_KINDS.map((option) => (
              <button
                key={option.id}
                type="button"
                aria-pressed={metric === option.id}
                onClick={() => setMetric(option.id)}
                className={switchButton}
              >
                {option.label}
              </button>
            ))}
          </div>
        )}
      </div>
      {series?.latestSummary ? <p className="tabular-nums">{series.latestSummary}</p> : null}
      {metrics.length === 0 ? (
        <div className="flex flex-col gap-2">
          <p className={mutedText}>No weigh-ins yet.</p>
          <NavLink href="/weight" className={`${buttonQuiet} self-start`} pendingLabel="Opening Weight…">
            Log a weigh-in
          </NavLink>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <div role="group" aria-label="Range" className={switchGroup}>
              {WEIGHT_RANGES.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={range === option.id}
                  onClick={() => setRange(option.id)}
                  className={switchButton}
                >
                  {option.label}
                </button>
              ))}
            </div>
            {series?.chart ? (
              <LineChart
                label={series.chart.label}
                xDomain={series.chart.xDomain}
                yTicks={series.chart.yTicks}
                formatY={formatDecimal}
                yUnit={series.chart.yUnit}
                xLabels={series.chart.xLabels}
                dots={series.chart.dots}
                line={series.chart.line}
                dotRadius={series.chart.dotRadius}
              />
            ) : (
              <p className={mutedText}>{series?.emptyMessage ?? "No weight data."}</p>
            )}
          </div>
          <Readings metrics={metrics} />
        </div>
      )}
    </section>
  );
}

function Readings({ metrics }: { metrics: BodyMetric[] }) {
  const [showAll, setShowAll] = useState(false);
  const newestFirst = [...metrics].reverse();
  const shown = showAll ? newestFirst : newestFirst.slice(0, READINGS_PREVIEW);
  return (
    <div className="flex flex-col gap-2">
      <h3 className="font-bold">Weigh-ins</h3>
      <ul className="flex flex-col divide-y divide-line">
        {shown.map((metric) => (
          <Reading key={metric.logged_date} metric={metric} />
        ))}
      </ul>
      {!showAll && newestFirst.length > READINGS_PREVIEW ? (
        <button type="button" className={`${buttonQuiet} self-start`} onClick={() => setShowAll(true)}>
          Show all {newestFirst.length} weigh-ins
        </button>
      ) : null}
    </div>
  );
}

/**
 * A reading that swipes left to show Delete (ADR-015): the row scrolls
 * sideways and snaps, so the gesture needs no script or inline style, and
 * Tab reaches Delete and scrolls it into view.
 */
function Reading({ metric }: { metric: BodyMetric }) {
  const session = useSession();
  const [message, setMessage] = useState<string | null>(null);
  const [busy, startTransition] = useTransition();
  const date = formatCalendarDate(metric.logged_date);

  function remove() {
    setMessage(null);
    startTransition(async () => {
      let result: Awaited<ReturnType<typeof deleteWeighIn>>;
      try {
        result = await deleteWeighIn(metric.logged_date, session.id);
      } catch {
        result = { status: "error" };
      }
      // On success the refreshed list no longer has this reading.
      if (result.status === "deleted") return;
      if (result.status === "denied") return session.end();
      if (result.status === "missing") setMessage("This weigh-in was already deleted. Reload to update the list.");
      else setMessage("Couldn't delete it. Check the connection and try again.");
    });
  }

  return (
    <li className="flex flex-col gap-1">
      <div className="flex snap-x snap-mandatory overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <p className="flex min-h-[48px] w-full shrink-0 snap-start items-center gap-3 py-2 tabular-nums">
          <span className="font-medium">{date}</span>
          <span>{describe(metric)}</span>
        </p>
        <button
          type="button"
          className="w-24 shrink-0 snap-end on-dark bg-now font-bold text-on-now focus-visible:-outline-offset-4 disabled:opacity-70"
          aria-label={`Delete the weigh-in of ${date}`}
          onClick={remove}
          disabled={busy}
        >
          {busy ? "Deleting…" : "Delete"}
        </button>
      </div>
      {message ? (
        <p role="alert" className={`${errorText} pb-2`}>
          {message}
        </p>
      ) : null}
    </li>
  );
}
