"use client";

import { useId, useRef, useState, useTransition, type FormEvent } from "react";
import { clearWeighInMetric, saveWeighIn } from "@/app/actions/body-metrics";
import { NavLink } from "@/components/nav-link";
import { useSession } from "@/components/session-gate";
import { buttonPrimary, buttonQuiet, errorText, field, mutedText, part } from "@/components/styles";
import type { BodyMetricKind, WeighInErrors } from "@/domain/body-metrics";
import { formatCalendarDate, formatDay, formatDecimal } from "@/domain/format";
import type { BodyMetric } from "@/domain/types";
import { rollingAverage, roundWeight } from "@/domain/weight";
import {
  canClearStoredMetric,
  clearMetricFeedback,
  isWeighInFormLocked,
  type PendingWeighInAction,
} from "@/lib/body-metrics-actions";

const input = `${field} w-full tabular-nums`;

function describe(metric: BodyMetric): string {
  const parts: string[] = [];
  if (metric.weight_kg !== null) parts.push(`${formatDecimal(roundWeight(metric.weight_kg))} kg`);
  if (metric.waist_cm !== null) parts.push(`waist ${formatDecimal(metric.waist_cm)} cm`);
  return parts.join(" · ");
}

/**
 * Fast weigh-in check-in on `/weight` (#16, F6, Decisions 1b-A & 1c-B,
 * ADR-015): latest summary, quick blank-means-keep form staying on `/weight`
 * after save, race-safe clear-one-metric buttons when both metrics are stored
 * on the selected date, and a direct link to `/history#body-metrics`.
 */
export function WeightCheckIn({ today, metrics }: { today: string; metrics: BodyMetric[] }) {
  const session = useSession();
  const [date, setDate] = useState(today);
  const [weight, setWeight] = useState("");
  const [waist, setWaist] = useState("");
  const [errors, setErrors] = useState<WeighInErrors>({});
  const [message, setMessage] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<PendingWeighInAction>(null);
  const [transitionPending, startTransition] = useTransition();
  const inFlightRef = useRef(false);
  const ids = useId();

  const busy = isWeighInFormLocked(pendingAction, transitionPending);
  const stored = metrics.find((metric) => metric.logged_date === date);
  const canClearBoth = canClearStoredMetric(stored);
  const latest = [...metrics].reverse().find((metric) => metric.weight_kg !== null);
  const [todayTrend] = rollingAverage(metrics, today, today);

  // Date, value inputs, Save, and Clear buttons stay locked while either a
  // save or a clear is in flight so responses always match the shown date (R1-4).
  function save(event: FormEvent) {
    event.preventDefault();
    if (inFlightRef.current || busy) return;
    inFlightRef.current = true;
    const sent = { date, weight, waist };
    setMessage(null);
    setPendingAction("save");
    startTransition(async () => {
      try {
        let result: Awaited<ReturnType<typeof saveWeighIn>>;
        try {
          result = await saveWeighIn(sent, session.id);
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
          session.end();
        } else {
          setErrors({ form: "Couldn't save it. Check the connection and try again." });
        }
      } finally {
        inFlightRef.current = false;
        setPendingAction(null);
      }
    });
  }

  function clear(metric: BodyMetricKind, expectedValue: number) {
    if (inFlightRef.current || busy) return;
    inFlightRef.current = true;
    const sentDate = date;
    setMessage(null);
    setPendingAction(metric === "weight" ? "clear-weight" : "clear-waist");
    startTransition(async () => {
      try {
        let result: Awaited<ReturnType<typeof clearWeighInMetric>>;
        try {
          result = await clearWeighInMetric(sentDate, metric, expectedValue, session.id);
        } catch {
          result = { status: "error" };
        }
        if (result.status === "denied") return session.end();
        const feedback = clearMetricFeedback(result);
        if (feedback.clearErrors) setErrors({});
        else if (feedback.formError) setErrors({ form: feedback.formError });
        setMessage(feedback.message);
      } finally {
        inFlightRef.current = false;
        setPendingAction(null);
      }
    });
  }

  return (
    <section aria-label="Weight" className="flex flex-col gap-3">
      {latest ? (
        <p className="tabular-nums">
          Latest {formatDecimal(roundWeight(latest.weight_kg!))} kg on {formatDay(latest.logged_date)}
          {todayTrend.average !== null ? ` · 7-day average ${formatDecimal(roundWeight(todayTrend.average))} kg` : ""}
        </p>
      ) : null}
      <form onSubmit={save} noValidate className={`flex flex-col gap-3 ${part}`}>
        <fieldset disabled={busy} className="m-0 grid min-w-0 grid-cols-[1.4fr_1fr_1fr] gap-2 border-0 p-0">
          <label className="flex flex-col gap-1">
            <span className="text-meta font-medium">Date</span>
            <input
              type="date"
              className={input}
              value={date}
              max={today}
              required
              aria-invalid={errors.date ? true : undefined}
              aria-describedby={`${ids}-date-error${stored ? ` ${ids}-stored` : ""}`}
              onChange={(event) => {
                setDate(event.target.value);
                setMessage(null);
                setErrors((current) =>
                  current.date || current.form ? { ...current, date: undefined, form: undefined } : current,
                );
              }}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-meta font-medium">Weight kg</span>
            <input
              className={input}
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
            <span className="text-meta font-medium">Waist cm</span>
            <input
              className={input}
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
          <div className="flex flex-col gap-1">
            <p id={`${ids}-stored`} className={mutedText}>
              {formatCalendarDate(date)} has {describe(stored)}. A blank field keeps it.
            </p>
            {canClearBoth ? (
              <div className="flex flex-wrap gap-x-5">
                <button
                  type="button"
                  className={`${buttonQuiet} text-meta`}
                  disabled={busy}
                  onClick={() => clear("weight", stored.weight_kg!)}
                >
                  {pendingAction === "clear-weight" ? "Clearing weight…" : "Clear weight"}
                </button>
                <button
                  type="button"
                  className={`${buttonQuiet} text-meta`}
                  disabled={busy}
                  onClick={() => clear("waist", stored.waist_cm!)}
                >
                  {pendingAction === "clear-waist" ? "Clearing waist…" : "Clear waist"}
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
        {errors.form ? (
          <p role="alert" className={errorText}>
            {errors.form}
          </p>
        ) : null}
        {message ? (
          <p role="status" className="font-semibold">
            {message}
          </p>
        ) : null}
        <button type="submit" className={`${buttonPrimary} self-start`} disabled={busy}>
          {pendingAction === "save" ? "Saving…" : "Save weigh-in"}
        </button>
      </form>
      <NavLink href="/history#body-metrics" className={`${buttonQuiet} self-start`} pendingLabel="Opening History…">
        View trends and weigh-ins
      </NavLink>
    </section>
  );
}
