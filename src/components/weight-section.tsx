"use client";

import { useId, useRef, useState, useTransition, type FormEvent } from "react";
import { deleteWeighIn, saveWeighIn } from "@/app/actions/body-metrics";
import { LineChart } from "@/components/charts";
import { buttonPrimary, buttonQuiet } from "@/components/styles";
import { ConfirmPanel } from "@/components/ui";
import { addDays } from "@/domain/attendance";
import { rangeStart, WEIGHT_RANGES, type WeighInErrors, type WeightRange } from "@/domain/body-metrics";
import { niceTicks } from "@/domain/chart";
import { formatCalendarDate, formatDay, formatDayYear, formatDecimal } from "@/domain/format";
import type { BodyMetric } from "@/domain/types";
import { rollingAverage } from "@/domain/weight";

const field =
  "min-h-[44px] w-full rounded-md border border-neutral-400 bg-white px-2 tabular-nums disabled:opacity-60 placeholder:text-neutral-500 focus-visible:outline-3 focus-visible:outline-emerald-500 aria-invalid:border-2 aria-invalid:border-red-700 dark:border-neutral-600 dark:bg-neutral-900 dark:aria-invalid:border-red-400";
const muted = "text-sm text-neutral-600 dark:text-neutral-400";
const errorText = "text-sm font-medium text-red-700 dark:text-red-400";

/** How many readings the list shows before "Show all". */
const READINGS_PREVIEW = 10;

function describe(metric: BodyMetric): string {
  const parts: string[] = [];
  if (metric.weight_kg !== null) parts.push(`${formatDecimal(metric.weight_kg)} kg`);
  if (metric.waist_cm !== null) parts.push(`waist ${formatDecimal(metric.waist_cm)} cm`);
  return parts.join(" · ");
}

function dayNumber(date: string): number {
  return Date.parse(`${date}T00:00:00Z`) / 86_400_000;
}

/**
 * Weight and waist (§4 "Weight", ADR-015): a quick weigh-in near the top of
 * Home, and the trend and readings behind one disclosure. `metrics` is null
 * when they couldn't be read.
 */
export function WeightSection({ today, metrics }: { today: string; metrics: BodyMetric[] | null }) {
  const [date, setDate] = useState(today);
  const [weight, setWeight] = useState("");
  const [waist, setWaist] = useState("");
  const [errors, setErrors] = useState<WeighInErrors>({});
  const [message, setMessage] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();
  const weightInput = useRef<HTMLInputElement>(null);
  const ids = useId();

  if (metrics === null) {
    return (
      <section aria-labelledby="weight-heading" className="flex flex-col gap-3">
        <h2 id="weight-heading" className="text-lg font-semibold">
          Weight
        </h2>
        <p>Weigh-ins can&apos;t be loaded right now. Try again later.</p>
      </section>
    );
  }

  const stored = metrics.find((metric) => metric.logged_date === date);
  const latest = [...metrics].reverse().find((metric) => metric.weight_kg !== null);
  const [todayTrend] = rollingAverage(metrics, today, today);

  // The form and Edit are locked while a save is pending (S5-R2). Clearing
  // after success still only empties a field that holds what was sent.
  function save(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    const sent = { date, weight, waist };
    setMessage(null);
    startSaving(async () => {
      let result: Awaited<ReturnType<typeof saveWeighIn>>;
      try {
        result = await saveWeighIn(sent);
      } catch {
        result = { status: "error" };
      }
      if (result.status === "saved") {
        setErrors({});
        setWeight((current) => (current === sent.weight ? "" : current));
        setWaist((current) => (current === sent.waist ? "" : current));
        setMessage(`Saved for ${formatCalendarDate(result.date)}.`);
      } else if (result.status === "invalid") {
        setErrors(result.errors);
      } else if (result.status === "denied") {
        setErrors({ form: "Sign in again to save this weigh-in." });
      } else {
        setErrors({ form: "Couldn't save it. Check the connection and try again." });
      }
    });
  }

  // Edit picks the date and leaves both fields blank, so a save names only
  // what the owner types and never writes back a stored value another tab
  // may have changed since (B7, S5-R1). The stored values show as
  // placeholders and in the hint.
  function edit(metric: BodyMetric) {
    if (saving) return;
    setDate(metric.logged_date);
    setWeight("");
    setWaist("");
    setErrors({});
    setMessage(null);
    weightInput.current?.focus();
  }

  return (
    <section aria-labelledby="weight-heading" className="flex flex-col gap-3">
      <h2 id="weight-heading" className="text-lg font-semibold">
        Weight
      </h2>
      {latest ? (
        <p>
          Latest {formatDecimal(latest.weight_kg!)} kg on {formatDay(latest.logged_date)}
          {todayTrend.average !== null ? ` · 7-day average ${formatDecimal(todayTrend.average)} kg` : ""}
        </p>
      ) : null}
      <form onSubmit={save} noValidate className="flex flex-col gap-3 rounded-xl border border-neutral-300 p-3 dark:border-neutral-700">
        <fieldset disabled={saving} className="m-0 grid min-w-0 grid-cols-[1.4fr_1fr_1fr] gap-2 border-0 p-0">
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium">Date</span>
            <input
              type="date"
              className={field}
              value={date}
              max={today}
              required
              aria-invalid={errors.date ? true : undefined}
              aria-describedby={`${ids}-date-error ${ids}-stored`}
              onChange={(event) => {
                setDate(event.target.value);
                setMessage(null);
              }}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium">Weight kg</span>
            <input
              ref={weightInput}
              className={field}
              inputMode="decimal"
              autoComplete="off"
              enterKeyHint="next"
              value={weight}
              placeholder={stored?.weight_kg != null ? formatDecimal(stored.weight_kg) : undefined}
              aria-invalid={errors.weight ? true : undefined}
              aria-describedby={`${ids}-weight-error`}
              onChange={(event) => setWeight(event.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium">Waist cm</span>
            <input
              className={field}
              inputMode="decimal"
              autoComplete="off"
              enterKeyHint="done"
              value={waist}
              aria-invalid={errors.waist ? true : undefined}
              aria-describedby={`${ids}-waist-error`}
              placeholder={stored?.waist_cm != null ? formatDecimal(stored.waist_cm) : undefined}
              onChange={(event) => setWaist(event.target.value)}
            />
          </label>
        </fieldset>
        {(["date", "weight", "waist"] as const).map((name) =>
          errors[name] ? (
            <p key={name} id={`${ids}-${name}-error`} className={errorText}>
              {errors[name]}
            </p>
          ) : null,
        )}
        <p id={`${ids}-stored`} className={muted}>
          {stored
            ? `${formatCalendarDate(date)} already has ${describe(stored)}. Type only what changes: a value you type replaces that one, and a blank field keeps it.`
            : "Fill in weight, waist or both. Waist is optional."}
        </p>
        {errors.form ? (
          <p role="alert" className={errorText}>
            {errors.form}
          </p>
        ) : null}
        {message ? (
          <p role="status" className="font-medium text-emerald-800 dark:text-emerald-300">
            {message}
          </p>
        ) : null}
        <button type="submit" className={`${buttonPrimary} self-start`} disabled={saving}>
          {saving ? "Saving…" : "Save weigh-in"}
        </button>
      </form>
      <details className="group rounded-xl border border-neutral-300 dark:border-neutral-700">
        <summary className="flex min-h-[48px] cursor-pointer list-none items-center justify-between gap-3 px-3 font-medium focus-visible:outline-3 focus-visible:outline-emerald-500 [&::-webkit-details-marker]:hidden">
          Trend and weigh-ins
          <span aria-hidden="true" className="text-neutral-600 transition-transform group-open:rotate-180 dark:text-neutral-400">
            ▾
          </span>
        </summary>
        <div className="flex flex-col gap-4 border-t border-neutral-300 p-3 dark:border-neutral-700">
          {metrics.length === 0 ? (
            <p className={muted}>No weigh-ins yet. Save one above and the trend shows here.</p>
          ) : (
            <>
              <WeightTrend today={today} metrics={metrics} />
              <Readings metrics={metrics} onEdit={edit} locked={saving} />
            </>
          )}
        </div>
      </details>
    </section>
  );
}

/** First, middle and last date; one centred label when the range is one day (S5-N1). */
function xLabels(from: string, to: string, days: number, format: (date: string) => string) {
  if (days <= 1) return [{ x: dayNumber(to), text: format(to) }];
  const middle = addDays(from, Math.floor((days - 1) / 2));
  return [
    { x: dayNumber(from), text: format(from) },
    ...(days > 2 ? [{ x: dayNumber(middle), text: format(middle) }] : []),
    { x: dayNumber(to), text: format(to) },
  ];
}

function WeightTrend({ today, metrics }: { today: string; metrics: BodyMetric[] }) {
  const [range, setRange] = useState<WeightRange>("30d");
  const from = rangeStart(range, today, metrics);
  const trend = rollingAverage(metrics, from, today);
  const dots = metrics
    .filter((metric) => metric.weight_kg !== null && metric.logged_date >= from && metric.logged_date <= today)
    .map((metric) => ({ x: dayNumber(metric.logged_date), y: metric.weight_kg! }));
  const line = trend.map((point) => ({ x: dayNumber(point.date), y: point.average }));
  const values = [...dots.map((dot) => dot.y), ...trend.flatMap((point) => (point.average === null ? [] : [point.average]))];
  const days = trend.length;
  const label = WEIGHT_RANGES.find((option) => option.id === range)!.label;
  const formatX = days > 300 ? formatDayYear : formatDay;

  return (
    <div className="flex flex-col gap-2">
      <div role="group" aria-label="Range" className="flex gap-1">
        {WEIGHT_RANGES.map((option) => (
          <button
            key={option.id}
            type="button"
            aria-pressed={range === option.id}
            onClick={() => setRange(option.id)}
            className="min-h-[44px] min-w-[52px] rounded-lg border border-neutral-400 px-3 font-medium aria-pressed:border-2 aria-pressed:border-emerald-700 aria-pressed:bg-emerald-50 focus-visible:outline-3 focus-visible:outline-emerald-500 dark:border-neutral-600 dark:aria-pressed:border-emerald-400 dark:aria-pressed:bg-emerald-950"
          >
            {option.label}
          </button>
        ))}
      </div>
      {values.length === 0 ? (
        <p className={muted}>No weigh-ins in this range yet. Save one above and it shows here.</p>
      ) : (
        <>
          <LineChart
            label={`Weight over ${label}: ${dots.length} ${dots.length === 1 ? "weigh-in" : "weigh-ins"} from ${formatDayYear(from)} to ${formatDayYear(today)}${
              trend[trend.length - 1].average !== null ? `, 7-day average today ${formatDecimal(trend[trend.length - 1].average!)} kg` : ""
            }.`}
            xDomain={[dayNumber(from), dayNumber(today)]}
            yTicks={niceTicks(Math.min(...values), Math.max(...values), 4, 0.5)}
            formatY={formatDecimal}
            yUnit="kg"
            xLabels={xLabels(from, today, days, formatX)}
            dots={dots}
            line={line}
            dotRadius={days > 120 ? 2 : 3}
          />
          <p className={muted}>
            Dots are weigh-ins; the line is the average of each day and the six before it. The line breaks where a
            week has no weigh-in.
          </p>
        </>
      )}
    </div>
  );
}

function Readings({
  metrics,
  onEdit,
  locked,
}: {
  metrics: BodyMetric[];
  onEdit: (metric: BodyMetric) => void;
  /** A save is pending: Edit waits (S5-R2). */
  locked: boolean;
}) {
  const [showAll, setShowAll] = useState(false);
  const newestFirst = [...metrics].reverse();
  const shown = showAll ? newestFirst : newestFirst.slice(0, READINGS_PREVIEW);
  return (
    <div className="flex flex-col gap-2">
      <h3 className="font-semibold">Weigh-ins</h3>
      <ul className="flex flex-col divide-y divide-neutral-300 dark:divide-neutral-700">
        {shown.map((metric) => (
          <Reading key={metric.logged_date} metric={metric} onEdit={onEdit} locked={locked} />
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

function Reading({
  metric,
  onEdit,
  locked,
}: {
  metric: BodyMetric;
  onEdit: (metric: BodyMetric) => void;
  locked: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, startTransition] = useTransition();
  const date = formatCalendarDate(metric.logged_date);

  function remove() {
    startTransition(async () => {
      let result: Awaited<ReturnType<typeof deleteWeighIn>>;
      try {
        result = await deleteWeighIn(metric.logged_date);
      } catch {
        result = { status: "error" };
      }
      // On success the refreshed list no longer has this reading.
      if (result.status === "deleted") return;
      setConfirming(false);
      if (result.status === "missing") setMessage("This weigh-in was already deleted. Reload to update the list.");
      else if (result.status === "denied") setMessage("Sign in again to delete this weigh-in.");
      else setMessage("Couldn't delete it. Check the connection and try again.");
    });
  }

  return (
    <li className="flex flex-col gap-2 py-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-medium tabular-nums">{date}</span>
        <span className="tabular-nums">{describe(metric)}</span>
        <span className="ml-auto flex gap-1">
          <button type="button" className={buttonQuiet} onClick={() => onEdit(metric)} disabled={locked} aria-label={`Edit the weigh-in of ${date}`}>
            Edit
          </button>
          <button
            type="button"
            className={`${buttonQuiet} text-red-700 dark:text-red-400`}
            aria-label={`Delete the weigh-in of ${date}`}
            onClick={() => {
              setMessage(null);
              setConfirming(true);
            }}
          >
            Delete…
          </button>
        </span>
      </div>
      {message ? (
        <p role="alert" className={errorText}>
          {message}
        </p>
      ) : null}
      {confirming ? (
        <ConfirmPanel
          confirmLabel={busy ? "Deleting…" : "Delete weigh-in"}
          onConfirm={remove}
          onCancel={() => setConfirming(false)}
          busy={busy}
        >
          <p className="font-semibold">Delete the weigh-in of {date}?</p>
          <p>Its weight and waist are removed, and the 7-day average is worked out again without them. This can&apos;t be undone.</p>
        </ConfirmPanel>
      ) : null}
    </li>
  );
}
