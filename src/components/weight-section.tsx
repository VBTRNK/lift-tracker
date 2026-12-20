"use client";

import { useId, useState, useTransition, type FormEvent } from "react";
import { saveWeighIn } from "@/app/actions/body-metrics";
import { NavLink } from "@/components/nav-link";
import { buttonPrimary, buttonQuiet } from "@/components/styles";
import type { WeighInErrors } from "@/domain/body-metrics";
import { formatCalendarDate, formatDay, formatDecimal } from "@/domain/format";
import type { BodyMetric } from "@/domain/types";
import { rollingAverage, roundWeight } from "@/domain/weight";

// focus-within: a date input passes focus to an inner field, so neither
// :focus nor :focus-visible matches it in Chromium.
const field =
  "min-h-[44px] w-full rounded-md border border-neutral-400 bg-white px-2 tabular-nums disabled:opacity-60 placeholder:text-neutral-500 focus-within:outline-3 focus-within:outline-emerald-500 aria-invalid:border-2 aria-invalid:border-red-700 dark:border-neutral-600 dark:bg-neutral-900 dark:aria-invalid:border-red-400";
const muted = "text-sm text-neutral-600 dark:text-neutral-400";
const errorText = "text-sm font-medium text-red-700 dark:text-red-400";

function describe(metric: BodyMetric): string {
  const parts: string[] = [];
  if (metric.weight_kg !== null) parts.push(`${formatDecimal(roundWeight(metric.weight_kg))} kg`);
  if (metric.waist_cm !== null) parts.push(`waist ${formatDecimal(metric.waist_cm)} cm`);
  return parts.join(" · ");
}

/**
 * Fast weigh-in check-in on `/weight` (#16, Decisions 1b-A & 1c-B, ADR-015):
 * latest summary, quick blank-means-keep form staying on `/weight` after save,
 * and a direct link to `/history#body-metrics` for trend & readings review.
 */
export function WeightCheckIn({ today, metrics }: { today: string; metrics: BodyMetric[] }) {
  const [date, setDate] = useState(today);
  const [weight, setWeight] = useState("");
  const [waist, setWaist] = useState("");
  const [errors, setErrors] = useState<WeighInErrors>({});
  const [message, setMessage] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();
  const ids = useId();

  const stored = metrics.find((metric) => metric.logged_date === date);
  const latest = [...metrics].reverse().find((metric) => metric.weight_kg !== null);
  const [todayTrend] = rollingAverage(metrics, today, today);

  // The form is locked while a save is pending (S5-R2). Clearing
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

  return (
    <section aria-labelledby="weight-heading" className="flex flex-col gap-3">
      <h2 id="weight-heading" className="text-lg font-semibold">
        Weight
      </h2>
      {latest ? (
        <p className="tabular-nums">
          Latest {formatDecimal(roundWeight(latest.weight_kg!))} kg on {formatDay(latest.logged_date)}
          {todayTrend.average !== null ? ` · 7-day average ${formatDecimal(roundWeight(todayTrend.average))} kg` : ""}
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
              aria-describedby={`${ids}-date-error${stored ? ` ${ids}-stored` : ""}`}
              onChange={(event) => {
                setDate(event.target.value);
                setMessage(null);
              }}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium">Weight kg</span>
            <input
              className={field}
              inputMode="decimal"
              autoComplete="off"
              enterKeyHint="next"
              value={weight}
              placeholder={stored?.weight_kg != null ? formatDecimal(roundWeight(stored.weight_kg)) : undefined}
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
        {/* A save names only the fields typed, so a blank one keeps that day's value (B7). */}
        {stored ? (
          <p id={`${ids}-stored`} className={muted}>
            {formatCalendarDate(date)} has {describe(stored)}. A blank field keeps it.
          </p>
        ) : null}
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
      <NavLink href="/history#body-metrics" className={`${buttonQuiet} self-start`} pendingLabel="Opening History…">
        View trends and weigh-ins
      </NavLink>
    </section>
  );
}
