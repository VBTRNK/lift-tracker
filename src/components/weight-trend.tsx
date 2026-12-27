"use client";

import { useState, useTransition } from "react";
import { deleteWeighIn } from "@/app/actions/body-metrics";
import { Icon } from "@/components/icon";
import { useSession } from "@/components/session-gate";
import { buttonQuiet, errorText, mutedText, switchButton, switchGroup } from "@/components/styles";
import { TrendChart } from "@/components/trend-chart";
import { WEIGHT_RANGES, type BodyMetricKind, type WeightRange } from "@/domain/body-metrics";
import { buildBodyMetricSeries, metricHead } from "@/domain/body-metrics-chart";
import { formatCalendarDate, formatDecimal, formatMonthIn, formatWeekday } from "@/domain/format";
import type { BodyMetric } from "@/domain/types";
import { roundWeight } from "@/domain/weight";

/** How many weigh-ins the list shows before "Show all". */
const PREVIEW = 10;

/** The weight or the waist over a range, headed by its figure (#40, #85, ADR-015). */
export function WeightTrend({ today, metrics }: { today: string; metrics: readonly BodyMetric[] }) {
  const [metric, setMetric] = useState<BodyMetricKind>("weight");
  const [range, setRange] = useState<WeightRange>("30d");
  const head = metricHead(metric, today, metrics);
  const { chart, emptyMessage } = buildBodyMetricSeries(metric, range, today, metrics);

  return (
    <section aria-label="Trend" className="flex flex-col">
      <div className="flex min-h-11 items-center justify-between gap-3">
        <p>
          {head ? (
            <>
              <span className="text-heading font-extrabold tabular-nums">{head.value}</span>{" "}
              <span className={mutedText}>{head.text}</span>
            </>
          ) : null}
        </p>
        <button
          type="button"
          className="-mr-2 flex min-h-11 items-center gap-2 px-2 font-semibold"
          onClick={() => setMetric(metric === "weight" ? "waist" : "weight")}
        >
          <Icon name="swap" className="size-[22px]" />
          <span className="sr-only">Show </span>
          {metric === "weight" ? "Waist" : "Weight"}
        </button>
      </div>
      <div className="pt-1 pb-3">
        {chart ? (
          <TrendChart {...chart} />
        ) : (
          // As tall as the chart, so the ranges stay where they were tapped.
          <p className={`aspect-[380/186] ${mutedText}`}>{emptyMessage}</p>
        )}
      </div>
      <div role="group" aria-label="Range" className={`${switchGroup} *:basis-0`}>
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
    </section>
  );
}

/** Every weigh-in, newest first. */
export function WeighIns({ today, metrics }: { today: string; metrics: readonly BodyMetric[] }) {
  const [showAll, setShowAll] = useState(false);
  const newestFirst = [...metrics].reverse();
  const shown = showAll ? newestFirst : newestFirst.slice(0, PREVIEW);
  const sameYear = shown.every((metric) => metric.logged_date.slice(0, 4) === today.slice(0, 4));
  return (
    <section aria-labelledby="weigh-ins-heading" className="-mt-2.5 flex flex-col border-t-3 border-ink">
      <h2 id="weigh-ins-heading" className="sr-only">
        Weigh-ins
      </h2>
      <ul className="flex flex-col divide-y divide-line">
        {shown.map((metric) => (
          <WeighIn
            key={metric.logged_date}
            metric={metric}
            today={today}
            columns={sameYear ? "grid-cols-[80px_60px_minmax(0,1fr)_auto]" : "grid-cols-[80px_92px_minmax(0,1fr)_auto]"}
          />
        ))}
      </ul>
      {!showAll && newestFirst.length > PREVIEW ? (
        <button type="button" className={`${buttonQuiet} self-start`} onClick={() => setShowAll(true)}>
          Show all {newestFirst.length} weigh-ins
        </button>
      ) : null}
    </section>
  );
}

/** A weigh-in in words, for a screen reader: the row itself has no units or labels. */
function describe(metric: BodyMetric): string {
  const parts: string[] = [];
  if (metric.weight_kg !== null) parts.push(`${formatDecimal(roundWeight(metric.weight_kg))} kg`);
  if (metric.waist_cm !== null) parts.push(`waist ${formatDecimal(metric.waist_cm)} cm`);
  return parts.join(", ");
}

/**
 * A weigh-in that swipes left to show Delete (ADR-015): the row scrolls
 * sideways and snaps, so the gesture needs no script or inline style, and
 * Tab reaches Delete and scrolls it into view.
 */
function WeighIn({ metric, today, columns }: { metric: BodyMetric; today: string; columns: string }) {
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
      // On success the refreshed list no longer has this weigh-in.
      if (result.status === "deleted") return;
      if (result.status === "denied") return session.end();
      if (result.status === "missing") setMessage("This weigh-in was already deleted. Reload to update the list.");
      else setMessage("Couldn't delete it. Check the connection and try again.");
    });
  }

  return (
    <li className="flex flex-col">
      <div className="flex gap-3 snap-x snap-mandatory overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <p className="w-full shrink-0 snap-start">
          <span className="sr-only">
            {date}: {describe(metric)}
          </span>
          <span aria-hidden="true" className={`grid min-h-[46px] items-center tabular-nums ${columns}`}>
            <span className="font-bold">{formatWeekday(metric.logged_date)}</span>
            <span className="text-muted">{formatMonthIn(metric.logged_date, today)}</span>
            <span className="font-semibold">
              {metric.weight_kg === null ? null : formatDecimal(roundWeight(metric.weight_kg))}
            </span>
            <span className={mutedText}>{metric.waist_cm === null ? null : `${formatDecimal(metric.waist_cm)} cm`}</span>
          </span>
        </p>
        <button
          type="button"
          className="w-24 shrink-0 snap-end bg-ink font-bold text-paper focus-visible:-outline-offset-4 focus-visible:outline-paper disabled:opacity-70"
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
