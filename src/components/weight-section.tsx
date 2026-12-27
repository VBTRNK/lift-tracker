"use client";

import { useId, useRef, useState, useTransition, type FormEvent } from "react";
import { clearWeighInMetric, saveWeighIn } from "@/app/actions/body-metrics";
import { useToday } from "@/components/home-week";
import { Icon } from "@/components/icon";
import { useSession } from "@/components/session-gate";
import { buttonQuiet, errorText, mutedText, part } from "@/components/styles";
import { WeighIns, WeightTrend } from "@/components/weight-trend";
import type { BodyMetricKind, WeighInErrors } from "@/domain/body-metrics";
import { formatCalendarDate, formatDecimal, formatMonthShort, formatWeekday } from "@/domain/format";
import type { BodyMetric } from "@/domain/types";
import { roundWeight } from "@/domain/weight";
import {
  canClearStoredMetric,
  clearMetricFeedback,
  isWeighInFormLocked,
  type PendingWeighInAction,
} from "@/lib/body-metrics-actions";

/** The page's large figure and the waist beside it stand on a line, not on grey (ADR-016). */
const lineField =
  "h-[70px] w-full min-w-0 border-ink bg-transparent tabular-nums placeholder:text-muted disabled:opacity-70 aria-invalid:border-now";

/** The day a weigh-in is for: "Today", or its date. Empty only while a date is being typed. */
function dayText(date: string, today: string): string {
  if (date === "") return "Date";
  if (date === today) return "Today";
  return date.slice(0, 4) === today.slice(0, 4)
    ? `${formatWeekday(date)} ${formatMonthShort(date)}`
    : formatCalendarDate(date);
}

/**
 * `/weight` (#16, #40, #85, ADR-015): the weigh-in's fields, then the trend
 * and every weigh-in. `rendered` is the server's day.
 */
export function WeightSection({ rendered, metrics }: { rendered: string; metrics: readonly BodyMetric[] }) {
  const today = useToday(rendered);
  return (
    <>
      <WeighInForm today={today} metrics={metrics} />
      {metrics.length === 0 ? (
        <p className={mutedText}>No weigh-ins yet.</p>
      ) : (
        <>
          <WeightTrend today={today} metrics={metrics} />
          <WeighIns today={today} metrics={metrics} />
        </>
      )}
    </>
  );
}

/**
 * Weight, waist or both for one day. A blank field keeps that day's value,
 * shown in grey, and a day with both can clear one of them, race-safe (F6).
 */
function WeighInForm({ today, metrics }: { today: string; metrics: readonly BodyMetric[] }) {
  const session = useSession();
  /** The day picked; null follows the clock, because the app can stay open overnight. */
  const [picked, setPicked] = useState<string | null>(null);
  const date = picked ?? today;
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
  const typed = weight.trim() !== "" || waist.trim() !== "";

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
    <form onSubmit={save} noValidate aria-label="Weigh-in" className={`flex flex-col gap-3 ${part}`}>
      <fieldset disabled={busy} className="m-0 flex min-w-0 items-end gap-3.5 border-0 p-0">
        {/* Stands in the page's header, at the right of its title. The field
            itself is invisible over its words, so a tap opens the phone's picker. */}
        <label
          className={`absolute top-[9px] right-4 flex h-11 items-center gap-2 font-semibold outline-offset-2 outline-ink focus-within:outline-3 ${
            busy ? "opacity-70" : ""
          } ${errors.date ? "text-now-text" : ""}`}
        >
          <Icon name="history" className="size-5" />
          <span className="sr-only">Date</span>
          <span aria-hidden="true">{dayText(date, today)}</span>
          <input
            type="date"
            className="absolute inset-0 size-full opacity-0 [&::-webkit-calendar-picker-indicator]:absolute [&::-webkit-calendar-picker-indicator]:inset-0 [&::-webkit-calendar-picker-indicator]:size-full"
            value={date}
            max={today}
            required
            aria-invalid={errors.date ? true : undefined}
            aria-describedby={`${ids}-date-error`}
            onChange={(event) => {
              setPicked(event.target.value === today ? null : event.target.value);
              setMessage(null);
              setErrors((current) =>
                current.date || current.form ? { ...current, date: undefined, form: undefined } : current,
              );
            }}
          />
        </label>
        <label className="min-w-0 flex-1">
          <span className="text-meta font-semibold text-muted">
            <span className="sr-only">Weight </span>kg
          </span>
          <input
            className={`${lineField} block max-w-[176px] border-b-3 pb-2.5 text-weight font-extrabold tracking-[-0.03em]`}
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
        <label className="w-[72px] shrink-0">
          <span className="text-meta font-semibold whitespace-nowrap text-muted">Waist cm</span>
          <input
            className={`${lineField} block border-b pt-6 pb-1 text-subtitle font-bold`}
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
        <button
          type="submit"
          className={`h-[70px] w-24 shrink-0 text-heading font-bold disabled:opacity-60 ${
            typed ? "bg-now text-on-now" : "bg-fill text-muted"
          }`}
        >
          {pendingAction === "save" ? "Saving…" : "Save"}
        </button>
      </fieldset>
      {(["date", "weight", "waist"] as const).map((name) =>
        errors[name] ? (
          <p key={name} id={`${ids}-${name}-error`} className={errorText}>
            {errors[name]}
          </p>
        ) : null,
      )}
      {stored && canClearBoth ? (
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
    </form>
  );
}
