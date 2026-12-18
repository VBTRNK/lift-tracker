// T2 (calendar) and the rolling-average part of T9, with invented dates and
// readings.

import assert from "node:assert/strict";
import { test } from "node:test";
import { attendance, localDate } from "../../src/domain/attendance.ts";
import { rollingAverage } from "../../src/domain/weight.ts";
import type { BodyMetric } from "../../src/domain/types.ts";

const at = (id: string, started_at: string) => ({ id, started_at });

test("local dates follow Europe/Amsterdam, across both DST changes", () => {
  assert.equal(localDate("2025-01-05T23:30:00Z"), "2025-01-06", "winter: UTC+1");
  assert.equal(localDate("2025-07-06T22:30:00Z"), "2025-07-07", "summer: UTC+2");
  assert.equal(localDate("2025-07-06T21:30:00Z"), "2025-07-06");
  assert.equal(localDate("2025-03-30T00:59:00Z"), "2025-03-30");
});

test("T2: Monday–Sunday weeks, zero-filled, counted by local start date", () => {
  const workouts = [
    at("a", "2025-01-06T17:00:00Z"), // Monday, week 1
    at("b", "2025-01-12T22:30:00Z"), // Sunday 23:30 local, still week 1
    at("c", "2025-01-19T23:30:00Z"), // Monday 00:30 local, week 3
    // week 2 (13–19 Jan) has none
    at("d", "2025-01-27T07:00:00Z"), // week 4, twice on one day
    at("e", "2025-01-27T18:00:00Z"),
    at("e", "2025-01-27T18:00:00Z"), // the same ID again counts once
  ];
  const weeks = attendance(workouts, "week", new Date("2025-01-29T12:00:00Z"));
  assert.deepEqual(
    weeks.map((w) => [w.start, w.count, w.partial]),
    [
      ["2025-01-06", 2, false],
      ["2025-01-13", 0, false],
      ["2025-01-20", 1, false],
      ["2025-01-27", 2, true],
    ],
  );
  const active = weeks.filter((w) => w.count > 0).length;
  assert.equal(active, 3);
  assert.equal(weeks.length - active, 1);
});

test("T2: periods run on to the current one, which is partial even when empty", () => {
  const weeks = attendance([at("a", "2025-01-06T17:00:00Z")], "week", new Date("2025-01-21T12:00:00Z"));
  assert.deepEqual(weeks.map((w) => [w.start, w.count, w.partial]), [
    ["2025-01-06", 1, false],
    ["2025-01-13", 0, false],
    ["2025-01-20", 0, true],
  ]);
});

test("T2: months, across a year end and a DST change", () => {
  const workouts = [
    at("a", "2024-11-30T23:30:00Z"), // 1 Dec local
    at("b", "2025-02-14T10:00:00Z"),
    at("c", "2025-03-31T21:59:00Z"), // 31 Mar 23:59 local (UTC+2)
    at("d", "2025-03-31T22:00:00Z"), // 1 Apr 00:00 local
  ];
  const months = attendance(workouts, "month", new Date("2025-04-02T10:00:00Z"));
  assert.deepEqual(months.map((m) => [m.start, m.count, m.partial]), [
    ["2024-12-01", 1, false],
    ["2025-01-01", 0, false],
    ["2025-02-01", 1, false],
    ["2025-03-01", 1, false],
    ["2025-04-01", 1, true],
  ]);
});

test("T2: no workouts, no periods", () => {
  assert.deepEqual(attendance([], "week", new Date("2025-01-21T12:00:00Z")), []);
});

const reading = (logged_date: string, weight_kg: number | null, waist_cm: number | null = null): BodyMetric => ({
  logged_date,
  weight_kg,
  waist_cm,
});

test("T9: a seven-day window with only two readings averages them", () => {
  const metrics = [reading("2025-05-01", 90), reading("2025-05-04", 88)];
  const [point] = rollingAverage(metrics, "2025-05-07", "2025-05-07");
  assert.equal(point.average, 89);
});

test("T9: readings before the range count, older ones drop out, empty windows are gaps", () => {
  const metrics = [
    reading("2025-04-28", 92), // before the visible range
    reading("2025-05-02", 90),
    reading("2025-05-03", null, 85), // waist only: no weight reading
  ];
  const points = rollingAverage(metrics, "2025-05-01", "2025-05-12");
  const byDate = Object.fromEntries(points.map((p) => [p.date, p.average]));
  assert.equal(points.length, 12);
  assert.equal(byDate["2025-05-01"], 92, "28 Apr is inside 1 May's window");
  assert.equal(byDate["2025-05-02"], 91);
  assert.equal(byDate["2025-05-04"], 91, "the waist-only day adds nothing");
  assert.equal(byDate["2025-05-05"], 90, "28 Apr dropped out");
  assert.equal(byDate["2025-05-08"], 90, "2 May is the window's oldest day");
  assert.equal(byDate["2025-05-09"], null, "a gap, never zero");
  assert.equal(byDate["2025-05-12"], null);
});

test("T9: the window counts calendar days across a DST change", () => {
  const metrics = [reading("2025-03-24", 70), reading("2025-03-30", 72)];
  const points = rollingAverage(metrics, "2025-03-30", "2025-03-31");
  assert.deepEqual(points.map((p) => p.average), [71, 72]);
});
