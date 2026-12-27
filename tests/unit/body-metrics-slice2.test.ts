// Wave 2 Slice 2 (#40 + F6) unit tests: metric-scoped rangeStart, Weight &
// Waist series, R2-2 isolated 6-day carry-in hollow marker vs 5-day 2-point
// segment, waist lone-dot domain alignment, concise empty states, and F6
// clearWeighInMetric validation, query contract, statuses, and UI lock state.
// Invented data only.

import assert from "node:assert/strict";
import { test } from "node:test";
import { AuthSessionMissingError } from "@supabase/supabase-js";
import { parseClearMetricRequest, rangeStart } from "../../src/domain/body-metrics.ts";
import { buildBodyMetricSeries, calendarDayNumber, metricHead } from "../../src/domain/body-metrics-chart.ts";
import { formatMonthIn, formatWeekday } from "../../src/domain/format.ts";
import { isolatedLinePoints, linearScale, pathWithGaps } from "../../src/domain/chart.ts";
import type { BodyMetric } from "../../src/domain/types.ts";
import { resolveAccess, type AccessClient } from "../../src/lib/access-core.ts";
import {
  canClearStoredMetric,
  clearMetricFeedback,
  clearWeighInMetricWith,
  deleteWeighInWith,
  isWeighInFormLocked,
  saveWeighInWith,
  type BodyMetricsDbClient,
} from "../../src/lib/body-metrics-actions.ts";

const TODAY = "2026-12-20";

test("#40 (F11): rangeStart scopes All to the selected metric and preserves Europe/Amsterdam inclusive ranges", () => {
  const metrics: BodyMetric[] = [
    { logged_date: "2025-04-01", weight_kg: null, waist_cm: 86 },
    { logged_date: "2025-07-15", weight_kg: 82.4, waist_cm: null },
    { logged_date: "2026-12-19", weight_kg: 80.2, waist_cm: 84.5 },
  ];

  // 30D, 90D, and 6M share the same inclusive calendar range across both metrics.
  assert.equal(rangeStart("30d", TODAY, metrics, "weight"), "2026-11-21");
  assert.equal(rangeStart("30d", TODAY, metrics, "waist"), "2026-11-21");
  assert.equal(rangeStart("90d", TODAY, metrics, "weight"), "2026-09-22");
  assert.equal(rangeStart("90d", TODAY, metrics, "waist"), "2026-09-22");
  assert.equal(rangeStart("6m", TODAY, metrics, "weight"), "2026-06-21");
  assert.equal(rangeStart("6m", TODAY, metrics, "waist"), "2026-06-21");

  // All starts at the earliest reading for the selected metric.
  assert.equal(rangeStart("all", TODAY, metrics), "2025-07-15", "default metric remains weight");
  assert.equal(rangeStart("all", TODAY, metrics, "weight"), "2025-07-15");
  assert.equal(rangeStart("all", TODAY, metrics, "waist"), "2025-04-01");

  // Opposite ordering: weight older than waist.
  const weightOlder: BodyMetric[] = [
    { logged_date: "2025-01-10", weight_kg: 83, waist_cm: null },
    { logged_date: "2026-11-01", weight_kg: null, waist_cm: 85 },
  ];
  assert.equal(rangeStart("all", TODAY, weightOlder, "weight"), "2025-01-10");
  assert.equal(rangeStart("all", TODAY, weightOlder, "waist"), "2026-11-01");

  // Missing metric or future-only rows fall back to today.
  const weightOnly: BodyMetric[] = [{ logged_date: "2026-12-01", weight_kg: 80, waist_cm: null }];
  assert.equal(rangeStart("all", TODAY, weightOnly, "waist"), TODAY);
  assert.equal(
    rangeStart("all", TODAY, [{ logged_date: "2026-12-25", weight_kg: null, waist_cm: 84 }], "waist"),
    TODAY,
  );
});

test("#40 (R2-2): exact 6-day carry-in produces isolated hollow marker, gap after, and explicit carried-in aria-label", () => {
  const sixDayCarry: BodyMetric[] = [{ logged_date: "2026-11-15", weight_kg: 80, waist_cm: null }];
  const series = buildBodyMetricSeries("weight", "30d", TODAY, sixDayCarry);

  assert.equal(series.from, "2026-11-21");
  assert.equal(series.to, TODAY);
  assert.ok(series.chart !== null, "carry-in keeps the chart visible");

  const { chart } = series;
  assert.deepEqual(chart.dots, [], "zero observed daily dots inside [2026-11-21, 2026-12-20]");
  assert.equal(chart.line.length, 30);
  assert.equal(chart.line[0].x, calendarDayNumber("2026-11-21"));
  assert.equal(chart.line[0].y, 80);
  assert.ok(
    chart.line.slice(1).every((point) => point.y === null),
    "days after 2026-11-21 remain null gaps",
  );
  assert.deepEqual(
    chart.isolated,
    [{ x: calendarDayNumber("2026-11-21"), y: 80 }],
    "isolated 1-point rolling average gets one hollow marker at 2026-11-21",
  );
  assert.equal(pathWithGaps(chart.line), "", "1-point segment draws no stray SVG path");
  assert.equal(
    chart.label,
    "Weight over 30D: 0 weigh-ins from 21 Nov 2026 to 20 Dec 2026, carried-in 7-day average 80 kg on 21 Nov 2026.",
  );

  // 5-day carry-in (2026-11-16) produces a 2-day line segment and zero hollow markers.
  const fiveDayCarry: BodyMetric[] = [{ logged_date: "2026-11-16", weight_kg: 80, waist_cm: null }];
  const fiveSeries = buildBodyMetricSeries("weight", "30d", TODAY, fiveDayCarry);
  assert.ok(fiveSeries.chart !== null);
  assert.deepEqual(fiveSeries.chart.dots, []);
  assert.equal(fiveSeries.chart.line[0].y, 80);
  assert.equal(fiveSeries.chart.line[1].y, 80);
  assert.ok(fiveSeries.chart.line.slice(2).every((point) => point.y === null));
  assert.deepEqual(fiveSeries.chart.isolated, [], "2-day carried-in line needs no hollow marker");
  const x = linearScale(fiveSeries.chart.xDomain, [40, 348]);
  const y = linearScale([fiveSeries.chart.yTicks[0], fiveSeries.chart.yTicks[fiveSeries.chart.yTicks.length - 1]], [166, 22]);
  const d = pathWithGaps(
    fiveSeries.chart.line.map((point) => ({ x: x(point.x), y: point.y === null ? null : y(point.y) })),
  );
  assert.match(d, /^M40 \d+(?:\.\d+)? L50\.6 \d+(?:\.\d+)?$/, "draws a 2-day line segment with gap afterward");
  assert.equal(
    fiveSeries.chart.label,
    "Weight over 30D: 0 weigh-ins from 21 Nov 2026 to 20 Dec 2026, carried-in 7-day average 80 kg from 21 Nov 2026 to 22 Nov 2026.",
  );

  // 7 days prior (2026-11-14) has no carry-in and renders the concise empty state.
  const sevenDaysPrior = buildBodyMetricSeries("weight", "30d", TODAY, [
    { logged_date: "2026-11-14", weight_kg: 80, waist_cm: null },
  ]);
  assert.equal(sevenDaysPrior.chart, null);
  assert.equal(sevenDaysPrior.emptyMessage, "No points in this range.");

  // 6-day carry-in combined with a later observed reading keeps both the hollow marker and the gap.
  const mixed = buildBodyMetricSeries("weight", "30d", TODAY, [
    { logged_date: "2026-11-15", weight_kg: 80, waist_cm: null },
    { logged_date: "2026-12-10", weight_kg: 81, waist_cm: null },
  ]);
  assert.ok(mixed.chart !== null);
  assert.deepEqual(mixed.chart.dots, [{ x: calendarDayNumber("2026-12-10"), y: 81 }]);
  assert.deepEqual(mixed.chart.isolated, [{ x: calendarDayNumber("2026-11-21"), y: 80 }]);
  assert.equal(
    mixed.chart.label,
    "Weight over 30D: 1 weigh-in from 21 Nov 2026 to 20 Dec 2026, carried-in 7-day average 80 kg on 21 Nov 2026.",
  );
});

test("#40 (R2-2): isolatedLinePoints skips points that share an x with an observed dot or belong to a 2+ segment", () => {
  assert.deepEqual(
    isolatedLinePoints(
      [
        { x: 1, y: 80 },
        { x: 2, y: null },
        { x: 3, y: 81 },
        { x: 4, y: 81.5 },
        { x: 5, y: null },
        { x: 6, y: 82 },
      ],
      [{ x: 6, y: 82 }],
    ),
    [{ x: 1, y: 80 }],
  );
});

test("#40 (F11): Waist series plots actual cm readings, aligns lone dots with domain, and uses concise empty states", () => {
  // Lone waist reading on today: aligns at right edge on 30D/90D/6M, centers on All when from === today.
  const loneToday: BodyMetric[] = [{ logged_date: TODAY, weight_kg: null, waist_cm: 84.5 }];
  const waist30 = buildBodyMetricSeries("waist", "30d", TODAY, loneToday);
  assert.ok(waist30.chart !== null);
  assert.deepEqual(waist30.chart.yTicks, [84, 84.5, 85]);
  assert.deepEqual(waist30.chart.xLabels.map((label) => label.text), ["21 Nov", "20 Dec"]);
  assert.deepEqual(waist30.chart.xDomain, [calendarDayNumber("2026-11-21"), calendarDayNumber(TODAY)]);
  assert.deepEqual(waist30.chart.dots, [{ x: calendarDayNumber(TODAY), y: 84.5 }]);
  assert.deepEqual(waist30.chart.isolated, [], "observed dot never doubles as hollow marker");
  assert.equal(
    linearScale(waist30.chart.xDomain, [40, 348])(waist30.chart.dots[0].x),
    348,
    "aligns with the 30D right edge",
  );

  const waistAll = buildBodyMetricSeries("waist", "all", TODAY, loneToday);
  assert.ok(waistAll.chart !== null);
  assert.equal(waistAll.from, TODAY);
  assert.deepEqual(waistAll.chart.xDomain, [calendarDayNumber(TODAY), calendarDayNumber(TODAY)]);
  assert.deepEqual(waistAll.chart.xLabels, [{ x: calendarDayNumber(TODAY), text: "20 Dec" }]);
  assert.equal(
    linearScale(waistAll.chart.xDomain, [40, 348])(waistAll.chart.dots[0].x),
    194,
    "centers lone reading when All collapses from === today",
  );

  // Sparse weekly waist readings mixed with weight-only days connect directly without zero values.
  const weekly: BodyMetric[] = [
    { logged_date: "2026-11-22", weight_kg: 80.5, waist_cm: 86 },
    { logged_date: "2026-11-25", weight_kg: 80.4, waist_cm: null },
    { logged_date: "2026-12-06", weight_kg: null, waist_cm: 85 },
    { logged_date: "2026-12-19", weight_kg: 79.9, waist_cm: 84.5 },
  ];
  const weeklySeries = buildBodyMetricSeries("waist", "30d", TODAY, weekly);
  assert.ok(weeklySeries.chart !== null);
  assert.deepEqual(
    weeklySeries.chart.dots.map((d) => d.y),
    [86, 85, 84.5],
    "weight-only day is skipped, never plotted as zero",
  );
  assert.equal(weeklySeries.chart.line.length, 3);
  assert.equal(
    weeklySeries.chart.label,
    "Waist over 30D: 3 readings from 21 Nov 2026 to 20 Dec 2026, latest 84,5 cm on 19 Dec 2026.",
  );

  // Concise metric-specific empty states.
  const weightOnlySeries = buildBodyMetricSeries("waist", "30d", TODAY, [
    { logged_date: "2026-12-19", weight_kg: 80, waist_cm: null },
  ]);
  assert.equal(weightOnlySeries.chart, null);
  assert.equal(weightOnlySeries.emptyMessage, "No waist data.");

  const waistOnlyWeightSeries = buildBodyMetricSeries("weight", "30d", TODAY, loneToday);
  assert.equal(waistOnlyWeightSeries.chart, null);
  assert.equal(waistOnlyWeightSeries.emptyMessage, "No weight data.");
});

const row = (logged_date: string, weight_kg: number | null, waist_cm: number | null = null): BodyMetric => ({
  logged_date,
  weight_kg,
  waist_cm,
});

test("#85 (3c): the chart is headed by today's average, else by the latest reading and its date", () => {
  const today = "2026-12-27";
  const both = [row("2026-12-17", 80.4), row(today, null, 86.5)];
  assert.deepEqual(metricHead("weight", today, both), { value: "80,4", text: "17 Dec" });
  assert.deepEqual(metricHead("waist", today, both), { value: "86,5 cm", text: "27 Dec" });

  // Six days back still counts for today's average, seven doesn't.
  for (let gap = 0; gap < 40; gap++) {
    const date = new Date(Date.UTC(2026, 11, 27 - gap));
    const head = metricHead("weight", today, [row("2026-11-01", 90), row(date.toISOString().slice(0, 10), 80.25)]);
    const day = `${date.getUTCDate()} ${date.getUTCMonth() === 11 ? "Dec" : "Nov"}`;
    assert.deepEqual(head, { value: "80,3", text: gap < 7 ? "7-day average" : day }, `${gap} days ago`);
  }
  assert.equal(metricHead("weight", today, [row("2026-12-21", 80), row("2026-12-26", 81)])?.value, "80,5", "a mean");
});

test("#85 (3c): a reading of another year has its year, and nothing measured has no headline", () => {
  const today = "2026-12-27";
  assert.deepEqual(metricHead("waist", today, [row("2025-12-17", 80, 86)]), { value: "86 cm", text: "17 Dec 2025" });
  assert.equal(metricHead("weight", today, []), null);
  assert.equal(metricHead("waist", today, []), null);

  const waistOnly = [row(today, null, 86.5)];
  assert.equal(metricHead("weight", today, waistOnly), null);
  const weight = buildBodyMetricSeries("weight", "30d", today, waistOnly);
  assert.deepEqual([weight.chart, weight.emptyMessage], [null, "No weight data."]);
  assert.ok(buildBodyMetricSeries("waist", "30d", today, waistOnly).chart !== null);

  // Measured before the range: the headline stays, and a longer range has the point.
  const old = [row("2026-10-20", 80.4)];
  const month = buildBodyMetricSeries("weight", "30d", today, old);
  assert.deepEqual([month.chart, month.emptyMessage], [null, "No points in this range."]);
  assert.equal(metricHead("weight", today, old)?.text, "20 Oct");
  assert.ok(buildBodyMetricSeries("weight", "90d", today, old).chart !== null);
});

test("#85: a weigh-in's row names its day and month, and its year only when it isn't this one", () => {
  assert.equal(formatWeekday("2026-12-05"), "Sat 5");
  assert.equal(formatMonthIn("2026-12-05", "2026-12-27"), "Dec");
  assert.equal(formatMonthIn("2025-12-05", "2026-12-27"), "Dec 2025");
});

test("F6 (R1-4): parseClearMetricRequest validates date, metric, range, and raw decimal precision", () => {
  // Valid raw values including legacy two-decimal weights (e.g. 80.25, 80.29) and one-decimal waist.
  assert.deepEqual(parseClearMetricRequest("2026-12-19", "weight", 80.25), {
    date: "2026-12-19",
    metric: "weight",
    expectedValue: 80.25,
  });
  assert.deepEqual(parseClearMetricRequest("2026-12-19", "weight", 80.29), {
    date: "2026-12-19",
    metric: "weight",
    expectedValue: 80.29,
  });
  assert.deepEqual(parseClearMetricRequest("2026-12-19", "weight", 500), {
    date: "2026-12-19",
    metric: "weight",
    expectedValue: 500,
  });
  assert.deepEqual(parseClearMetricRequest("2026-12-19", "waist", 84.5), {
    date: "2026-12-19",
    metric: "waist",
    expectedValue: 84.5,
  });
  assert.deepEqual(parseClearMetricRequest("2026-12-19", "waist", 300), {
    date: "2026-12-19",
    metric: "waist",
    expectedValue: 300,
  });

  // Rejects bad dates, metrics, types, bounds, and excess decimal places.
  assert.equal(parseClearMetricRequest("2026-02-30", "weight", 80), null);
  assert.equal(parseClearMetricRequest("", "weight", 80), null);
  assert.equal(parseClearMetricRequest("2026-12-19", "height", 80), null);
  assert.equal(parseClearMetricRequest("2026-12-19", "weight", "80.25"), null);
  assert.equal(parseClearMetricRequest("2026-12-19", "weight", Number.NaN), null);
  assert.equal(parseClearMetricRequest("2026-12-19", "weight", Number.POSITIVE_INFINITY), null);
  assert.equal(parseClearMetricRequest("2026-12-19", "weight", 0), null);
  assert.equal(parseClearMetricRequest("2026-12-19", "weight", -80), null);
  assert.equal(parseClearMetricRequest("2026-12-19", "weight", 500.01), null);
  assert.equal(parseClearMetricRequest("2026-12-19", "weight", 80.255), null, "weight max 2 decimals");
  assert.equal(parseClearMetricRequest("2026-12-19", "waist", 300.1), null);
  assert.equal(parseClearMetricRequest("2026-12-19", "waist", 84.25), null, "waist max 1 decimal");
});

test("F6 (R1-4): clearWeighInMetricWith enforces conditional UPDATE, raw value matching, distinct statuses, and revalidation", async () => {
  interface RecordedQuery {
    values: Record<string, unknown>;
    eqs: [string, unknown][];
    not: [string, string, unknown] | null;
    selected: string | null;
  }

  function fakeDb(response: { data: unknown[] | null; error: unknown }) {
    const queries: RecordedQuery[] = [];
    const client: BodyMetricsDbClient = {
      schema(name) {
        assert.equal(name, "lift_tracker");
        return {
          from(table) {
            assert.equal(table, "body_metrics");
            return {
              upsert: async () => ({ error: null }),
              delete() {
                throw new Error("delete should not be called");
              },
              update(values) {
                const record: RecordedQuery = { values, eqs: [], not: null, selected: null };
                queries.push(record);
                return {
                  eq(col1, val1) {
                    record.eqs.push([col1, val1]);
                    return {
                      eq(col2, val2) {
                        record.eqs.push([col2, val2]);
                        return {
                          not(col3, op, val3) {
                            record.not = [col3, op, val3];
                            return {
                              async select(cols) {
                                record.selected = cols;
                                return response;
                              },
                            };
                          },
                        };
                      },
                    };
                  },
                };
              },
            };
          },
        };
      },
    };
    return { client, queries };
  }

  // Invalid input returns invalid without calling getAccess or revalidate.
  let accessCalls = 0;
  let revalidations = 0;
  const invalid = await clearWeighInMetricWith(
    "2026-12-19",
    "waist",
    84.25,
    async () => {
      accessCalls++;
      return { state: "signed_out" };
    },
    () => {
      revalidations++;
    },
  );
  assert.deepEqual(invalid, { status: "invalid" });
  assert.equal(accessCalls, 0);
  assert.equal(revalidations, 0);

  // Denied (signed_out and no_access) skips DB and revalidate.
  const signedOut = await clearWeighInMetricWith(
    "2026-12-19",
    "weight",
    80.25,
    async () => ({ state: "signed_out" }),
    () => {
      revalidations++;
    },
  );
  assert.deepEqual(signedOut, { status: "denied", signedOut: true });
  const noAccess = await clearWeighInMetricWith(
    "2026-12-19",
    "weight",
    80.25,
    async () => ({ state: "no_access" }),
    () => {
      revalidations++;
    },
  );
  assert.deepEqual(noAccess, { status: "denied", signedOut: false });
  assert.equal(revalidations, 0);

  // Valid legacy two-decimal weight clear matches raw 80.25 and requires non-null waist_cm.
  const weightOk = fakeDb({ data: [{ logged_date: "2026-12-19" }], error: null });
  const weightResult = await clearWeighInMetricWith(
    "2026-12-19",
    "weight",
    80.25,
    async () => ({ state: "owner", supabase: weightOk.client }),
    () => {
      revalidations++;
    },
  );
  assert.deepEqual(weightResult, { status: "cleared", date: "2026-12-19", metric: "weight" });
  assert.equal(revalidations, 1);
  assert.deepEqual(weightOk.queries, [
    {
      values: { weight_kg: null },
      eqs: [
        ["logged_date", "2026-12-19"],
        ["weight_kg", 80.25],
      ],
      not: ["waist_cm", "is", null],
      selected: "logged_date",
    },
  ]);

  // Valid waist clear matches raw waist_cm and requires non-null weight_kg.
  const waistOk = fakeDb({ data: [{ logged_date: "2026-12-19" }], error: null });
  const waistResult = await clearWeighInMetricWith(
    "2026-12-19",
    "waist",
    84.5,
    async () => ({ state: "owner", supabase: waistOk.client }),
    () => {
      revalidations++;
    },
  );
  assert.deepEqual(waistResult, { status: "cleared", date: "2026-12-19", metric: "waist" });
  assert.equal(revalidations, 2);
  assert.deepEqual(waistOk.queries, [
    {
      values: { waist_cm: null },
      eqs: [
        ["logged_date", "2026-12-19"],
        ["waist_cm", 84.5],
      ],
      not: ["weight_kg", "is", null],
      selected: "logged_date",
    },
  ]);

  // Stale (0 rows matched) still revalidates so the client receives refreshed values.
  const staleDb = fakeDb({ data: [], error: null });
  const staleResult = await clearWeighInMetricWith(
    "2026-12-19",
    "weight",
    80.25,
    async () => ({ state: "owner", supabase: staleDb.client }),
    () => {
      revalidations++;
    },
  );
  assert.deepEqual(staleResult, { status: "stale" });
  assert.equal(revalidations, 3);

  // DB error returns error without revalidating.
  const errDb = fakeDb({ data: null, error: { message: "connection lost" } });
  const errResult = await clearWeighInMetricWith(
    "2026-12-19",
    "weight",
    80.25,
    async () => ({ state: "owner", supabase: errDb.client }),
    () => {
      revalidations++;
    },
  );
  assert.deepEqual(errResult, { status: "error" });
  assert.equal(revalidations, 3);
});

test("F6 (R1-4): /weight UI helpers hide clear buttons on single-metric days, lock all controls in flight, and map outcomes", () => {
  assert.equal(canClearStoredMetric(undefined), false);
  assert.equal(canClearStoredMetric({ logged_date: "2026-12-19", weight_kg: 80.2, waist_cm: null }), false);
  assert.equal(canClearStoredMetric({ logged_date: "2026-12-19", weight_kg: null, waist_cm: 84.5 }), false);
  assert.equal(canClearStoredMetric({ logged_date: "2026-12-19", weight_kg: 80.25, waist_cm: 84.5 }), true);

  assert.equal(isWeighInFormLocked(null, false), false);
  assert.equal(isWeighInFormLocked("save", false), true);
  assert.equal(isWeighInFormLocked("clear-weight", false), true);
  assert.equal(isWeighInFormLocked("clear-waist", false), true);
  assert.equal(isWeighInFormLocked(null, true), true);

  assert.deepEqual(clearMetricFeedback({ status: "cleared", date: "2026-12-19", metric: "weight" }), {
    message: "Cleared weight for Sat, 19 Dec 2026.",
    formError: null,
    clearErrors: true,
  });
  assert.deepEqual(clearMetricFeedback({ status: "cleared", date: "2026-12-19", metric: "waist" }), {
    message: "Cleared waist for Sat, 19 Dec 2026.",
    formError: null,
    clearErrors: true,
  });
  assert.deepEqual(clearMetricFeedback({ status: "stale" }), {
    message: null,
    formError: "This day changed or can't be cleared. Showing the latest saved values.",
    clearErrors: false,
  });
  assert.deepEqual(clearMetricFeedback({ status: "error" }), {
    message: null,
    formError: "Couldn't clear it. Check the connection and try again.",
    clearErrors: false,
  });
});

test("F6 (R1-1): failed allow-list lookup returns error with zero writes and zero revalidations while preserving denied", async () => {
  let dbCalls = 0;
  let revalidations = 0;

  const SESSION = "5e551000-0000-4000-8000-000000000001";
  type CombinedClient = AccessClient & BodyMetricsDbClient;
  function makeClient(
    getUser: AccessClient["auth"]["getUser"],
    isAllowed: () => PromiseLike<{ data: unknown; error: unknown }>,
  ): CombinedClient {
    return {
      auth: {
        getUser,
        getClaims: async () => ({
          data: { claims: { sub: "owner-1", role: "authenticated", session_id: SESSION } },
          error: null,
        }),
      },
      schema(name) {
        assert.equal(name, "lift_tracker");
        return {
          rpc(fn) {
            assert.equal(fn, "is_allowed");
            return isAllowed();
          },
          from() {
            dbCalls++;
            throw new Error("DB write must not run when access check does not return owner");
          },
        };
      },
    };
  }

  // Verified session + HTTP 503 / DB error on is_allowed -> resolveAccess returns unavailable -> error, zero writes/revalidations.
  const unavailableClient = makeClient(
    async () => ({ data: { user: { id: "owner-1" } }, error: null }),
    async () => ({ data: null, error: { message: "503 Service Unavailable" } }),
  );
  assert.deepEqual(
    await clearWeighInMetricWith(
      "2026-12-19",
      "weight",
      80.9,
      () => resolveAccess(unavailableClient, SESSION),
      () => {
        revalidations++;
      },
    ),
    { status: "error" },
  );
  assert.deepEqual(
    await saveWeighInWith(
      { date: "2026-12-19", weight: "80,9", waist: "" },
      TODAY,
      () => resolveAccess(unavailableClient, SESSION),
      () => {
        revalidations++;
      },
    ),
    { status: "error" },
  );
  assert.deepEqual(
    await deleteWeighInWith(
      "2026-12-19",
      () => resolveAccess(unavailableClient, SESSION),
      () => {
        revalidations++;
      },
    ),
    { status: "error" },
  );

  // Unconfigured deployment also returns error with zero writes/revalidations.
  assert.deepEqual(
    await clearWeighInMetricWith(
      "2026-12-19",
      "weight",
      80.9,
      () => resolveAccess<CombinedClient>(null, SESSION),
      () => {
        revalidations++;
      },
    ),
    { status: "error" },
  );

  // Signed-out and off-list users still receive denied with zero writes/revalidations.
  const signedOutClient = makeClient(
    async () => ({ data: { user: null }, error: new AuthSessionMissingError() }),
    async () => ({ data: true, error: null }),
  );
  assert.deepEqual(
    await clearWeighInMetricWith(
      "2026-12-19",
      "weight",
      80.9,
      () => resolveAccess(signedOutClient, SESSION),
      () => {
        revalidations++;
      },
    ),
    { status: "denied", signedOut: true },
  );

  const offListClient = makeClient(
    async () => ({ data: { user: { id: "owner-1" } }, error: null }),
    async () => ({ data: false, error: null }),
  );
  assert.deepEqual(
    await clearWeighInMetricWith(
      "2026-12-19",
      "weight",
      80.9,
      () => resolveAccess(offListClient, SESSION),
      () => {
        revalidations++;
      },
    ),
    { status: "denied", signedOut: false },
  );

  assert.equal(dbCalls, 0);
  assert.equal(revalidations, 0);
});
