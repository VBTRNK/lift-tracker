"use client";

import { useEffect, type ReactNode } from "react";
import { Icon } from "@/components/icon";
import { SafeLink } from "@/components/move-guard";
import { NavLink } from "@/components/nav-link";
import { RetryButton } from "@/components/retry-button";
import { buttonSecondary, heading, iconButton } from "@/components/styles";
import { linearScale, pathWithGaps, px } from "@/domain/chart";
import type { WeeklySetRow } from "@/domain/progress";

/* ---------- Sets this week (P1–P4) ---------- */

const SETS_WIDTH = 380;
const BOX_LEFT = 98;
const BOX_SPAN = 148;
const ROW_H = 28;
const COL_DONE = 266;
const COL_PLAN = 309;
const COL_AVG = 357;
const KEY_X0 = 236;
const KEY_W = SETS_WIDTH - KEY_X0;

function formatOneDecimal(value: number): string {
  return value.toFixed(1).replace(".", ",");
}

/**
 * Sets per muscle group this week against this week's plan and the 4-week
 * average (P1–P4). All SVG elements live in one client component (ADR-009).
 */
export function SetsThisWeek({
  rows,
  hasPlan,
  ariaLabel,
  routinesError,
  invalidRoutines,
}: {
  rows: readonly WeeklySetRow[];
  hasPlan: boolean;
  ariaLabel: string;
  routinesError: boolean;
  invalidRoutines: readonly { key: string; title: string }[];
}) {
  const most = Math.max(10, ...rows.map((r) => Math.max(r.done, r.avg, r.plan ?? 0)));
  const pitch = Math.min(16, BOX_SPAN / most);
  const size = pitch - 2.6;
  const height = rows.length * ROW_H;

  return (
    <section aria-labelledby="sets-week-heading" className="flex flex-col border-t-3 border-ink">
      <div className="flex min-h-[46px] items-center justify-between gap-2">
        <h2 id="sets-week-heading" className={heading}>
          Sets this week
        </h2>
        <svg
          viewBox={`0 0 ${KEY_W} 38`}
          aria-hidden="true"
          className="h-auto w-[37.89%] shrink-0 overflow-visible"
        >
          <rect x={COL_DONE - KEY_X0 - 6} y={5} width={12} height={12} className="fill-ink" />
          <text
            x={COL_DONE - KEY_X0}
            y={31}
            fontSize={13}
            fontWeight={600}
            textAnchor="middle"
            className="fill-muted"
          >
            done
          </text>
          <rect
            x={COL_PLAN - KEY_X0 - 5.25}
            y={5.75}
            width={10.5}
            height={10.5}
            fill="none"
            strokeWidth={1.5}
            className="stroke-open"
          />
          <text
            x={COL_PLAN - KEY_X0}
            y={31}
            fontSize={13}
            fontWeight={600}
            textAnchor="middle"
            className="fill-muted"
          >
            plan
          </text>
          <rect x={COL_AVG - KEY_X0 - 1.25} y={2} width={2.5} height={17} className="fill-average" />
          <text
            x={COL_AVG - KEY_X0}
            y={31}
            fontSize={13}
            fontWeight={600}
            textAnchor="middle"
            className="fill-muted"
          >
            4w avg
          </text>
        </svg>
      </div>
      <svg
        viewBox={`0 0 ${SETS_WIDTH} ${height}`}
        role="img"
        aria-label={ariaLabel}
        className="h-auto w-full tabular-nums"
      >
        {rows.map((row, i) => {
          const y = i * ROW_H + ROW_H / 2;
          const totalBoxes = Math.max(row.done, row.plan ?? 0);
          const avgX = BOX_LEFT + row.avg * pitch - 1.3;
          return (
            <g key={row.group}>
              <text x={0} y={px(y + 5.5)} fontSize={16} className="fill-ink">
                {row.group}
              </text>
              {Array.from({ length: totalBoxes }, (_, k) =>
                k < row.done ? (
                  <rect
                    key={k}
                    x={px(BOX_LEFT + k * pitch)}
                    y={px(y - size / 2)}
                    width={px(size)}
                    height={px(size)}
                    className={!hasPlan || k < (row.plan ?? 0) ? "fill-ink" : "fill-extra"}
                  />
                ) : (
                  <rect
                    key={k}
                    x={px(BOX_LEFT + k * pitch + 0.75)}
                    y={px(y - size / 2 + 0.75)}
                    width={px(size - 1.5)}
                    height={px(size - 1.5)}
                    fill="none"
                    strokeWidth={1.5}
                    className="stroke-open"
                  />
                ),
              )}
              {row.avg > 0 ? (
                <>
                  <rect x={px(avgX - 2.5)} y={px(y - 11)} width={5} height={22} className="fill-paper" />
                  <rect x={px(avgX - 1.25)} y={px(y - 11)} width={2.5} height={22} className="fill-average" />
                </>
              ) : null}
              <text x={COL_DONE + 5} y={px(y + 6)} fontSize={16} fontWeight={700} textAnchor="end" className="fill-ink">
                {row.done}
              </text>
              <text x={COL_PLAN + 5} y={px(y + 6)} fontSize={16} fontWeight={400} textAnchor="end" className="fill-ink">
                {row.plan === null ? "–" : row.plan}
              </text>
              <text x={COL_AVG + 12} y={px(y + 6)} fontSize={16} fontWeight={400} textAnchor="end" className="fill-ink">
                {formatOneDecimal(row.avg)}
              </text>
            </g>
          );
        })}
      </svg>
      {routinesError ? (
        <div role="alert" className="mt-3 flex min-h-[62px] items-center gap-3 border-t border-line py-2">
          <p className="flex-1 font-semibold">Routines can&apos;t be loaded right now.</p>
          <div>
            <RetryButton />
          </div>
        </div>
      ) : null}
      {invalidRoutines.map((bad) => (
        <div key={bad.key} role="alert" className="mt-3 flex min-h-[62px] items-center gap-3 border-t border-line py-2">
          <p className="flex-1 font-semibold wrap-anywhere">{bad.title} couldn&apos;t be read.</p>
          <NavLink href="/routines" className={buttonSecondary} pendingLabel="Opening routines…">
            Edit routines
          </NavLink>
        </div>
      ))}
    </section>
  );
}

/* ---------- 3-month sparkline on Progress rows (L2, T3) ---------- */

const SPARK_W = 60;
const SPARK_H = 26;

/** A lift's 3-month trend on Progress. Ends in a black square (T3). */
export function LiftSparkline({
  xDomain,
  points,
}: {
  xDomain: readonly [number, number];
  points: readonly { x: number; y: number }[];
}) {
  if (points.length === 0) return <span aria-hidden="true" />;
  const values = points.map((p) => p.y);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const mid = (min + max) / 2;
  const half = Math.max((max - min) / 2, Math.abs(mid) * 0.06, 0.5);
  const x = linearScale(xDomain, [0, SPARK_W - 8]);
  const y = linearScale([mid - half, mid + half], [SPARK_H - 8, 0]);
  const mapped = points.map((p) => ({ x: x(p.x), y: y(p.y) }));
  const last = mapped[mapped.length - 1];
  const d = pathWithGaps(mapped);
  return (
    <svg
      width={SPARK_W}
      height={SPARK_H}
      viewBox={`-4 -4 ${SPARK_W} ${SPARK_H}`}
      aria-hidden="true"
      className="block shrink-0"
    >
      {d !== "" ? <path d={d} fill="none" strokeWidth={2} className="stroke-ink" /> : null}
      <rect x={px(last.x - 3)} y={px(last.y - 3)} width={6} height={6} className="fill-ink" />
    </svg>
  );
}

/* ---------- Back from a lift to the same place in Progress ---------- */

const SCROLL_KEY = "lift-tracker:progress-scroll";

function readSavedScroll(): { y: number; restore: boolean } | null {
  try {
    const raw = sessionStorage.getItem(SCROLL_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      typeof (parsed as { y?: unknown }).y === "number" &&
      typeof (parsed as { restore?: unknown }).restore === "boolean"
    ) {
      return parsed as { y: number; restore: boolean };
    }
    return null;
  } catch {
    return null;
  }
}

function writeSavedScroll(value: { y: number; restore: boolean } | null) {
  try {
    if (value === null) sessionStorage.removeItem(SCROLL_KEY);
    else sessionStorage.setItem(SCROLL_KEY, JSON.stringify(value));
  } catch {
    // Ignore restricted storage.
  }
}

/** Restores the list scroll position on `/progress` when returning from a lift. */
export function ProgressScrollRestore() {
  useEffect(() => {
    const saved = readSavedScroll();
    if (!saved) return;
    if (!saved.restore) {
      writeSavedScroll(null);
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      window.scrollTo({ top: saved.y, behavior: "instant" });
      writeSavedScroll(null);
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);
  return null;
}

/** Link to a lift from Progress; remembers scroll position so Back lands in the same place. */
export function ProgressLiftLink({
  href,
  className,
  children,
}: {
  href: string;
  className: string;
  children: ReactNode;
}) {
  return (
    <SafeLink
      href={href}
      className={className}
      onClick={() => writeSavedScroll({ y: window.scrollY, restore: false })}
    >
      {children}
    </SafeLink>
  );
}

/**
 * Back button on `/progress/lift`: returns to the same scroll position when
 * opened from `/progress`, or opens `/progress` at the top otherwise.
 */
export function BackToProgress() {
  return (
    <SafeLink
      href="/progress"
      scroll={false}
      aria-label="Back"
      className={`${iconButton} -ml-2.5`}
      onClick={() => {
        const saved = readSavedScroll();
        if (saved) writeSavedScroll({ y: saved.y, restore: true });
      }}
    >
      <Icon name="back" className="size-[26px]" strokeWidth={2.2} />
    </SafeLink>
  );
}
