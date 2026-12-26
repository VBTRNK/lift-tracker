// Export formatters, request validation, and Server Action logic (#37, W4-1,
// W4-2). Invented data only.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildJsonBackup,
  exportFilename,
  formatJsonBackup,
  formatMarkdownDigest,
  parseExportRequest,
} from "../../src/domain/export.ts";
import { DEFAULT_ROUTINES, type Routine } from "../../src/domain/routines.ts";
import type { BodyMetric, Workout } from "../../src/domain/types.ts";
import { exportWith, type ExportAccess } from "../../src/lib/export-action.ts";
import { readAllPages } from "../../src/lib/history.ts";
import type { RoutinesRead } from "../../src/lib/routines.ts";
import { hold, lift, sets, timed, warmup, workout } from "./helpers.ts";

const NOW = new Date("2026-12-25T12:00:00Z"); // 2026-12-25 in Europe/Amsterdam

test("#37: parseExportRequest validates format and range at runtime (R2-N7)", () => {
  assert.deepEqual(parseExportRequest({ format: "markdown", range: "30d" }), { format: "markdown", range: "30d" });
  assert.deepEqual(parseExportRequest({ format: "markdown", range: "90d" }), { format: "markdown", range: "90d" });
  assert.deepEqual(parseExportRequest({ format: "markdown", range: "all" }), { format: "markdown", range: "all" });
  assert.deepEqual(parseExportRequest({ format: "json" }), { format: "json" });

  for (const invalid of [
    null,
    undefined,
    "json",
    123,
    [],
    {},
    { format: "csv" },
    { format: "markdown" },
    { format: "markdown", range: "7d" },
    { format: "markdown", range: "6m" },
    { format: "markdown", range: 30 },
    { format: "json", range: "30d" },
    { format: "json", range: "all" },
  ]) {
    assert.equal(parseExportRequest(invalid), null, `should reject ${JSON.stringify(invalid)}`);
  }
});

test("#37: exportFilename uses Europe/Amsterdam local calendar date", () => {
  // 23:30 UTC on Dec 25 is 00:30 CET on Dec 26 in Europe/Amsterdam.
  const lateUtc = new Date("2026-12-25T23:30:00Z");
  assert.equal(exportFilename("markdown", lateUtc), "lift-tracker-digest-2026-12-26.md");
  assert.equal(exportFilename("json", lateUtc), "lift-tracker-backup-2026-12-26.json");
});

test("#37: 30d, 90d, and all digest boundaries respect Europe/Amsterdam midnight", () => {
  // For today = 2026-12-25:
  //   30d starts 2026-11-26 (inclusive)
  //   90d starts 2026-09-27 (inclusive)
  const wOld = { ...workout("2026-09-26T21:30:00Z", [lift("incline_db_press", sets(20, 8))], "A"), title: "Before 90d" };
  // 2026-09-26T22:30:00Z is 2026-09-27T00:30 CEST -> inside 90d.
  const w90Edge = { ...workout("2026-09-26T22:30:00Z", [lift("incline_db_press", sets(20, 9))], "A"), title: "On 90d edge" };
  // 2026-11-25T22:30:00Z is 2026-11-25T23:30 CET -> outside 30d.
  const wBefore30 = { ...workout("2026-11-25T22:30:00Z", [lift("incline_db_press", sets(22, 8))], "A"), title: "Before 30d" };
  // 2026-11-25T23:30:00Z is 2026-11-26T00:30 CET -> inside 30d.
  const w30Edge = { ...workout("2026-11-25T23:30:00Z", [lift("incline_db_press", sets(22, 10))], "A"), title: "On 30d edge" };

  const history = [wOld, w90Edge, wBefore30, w30Edge];

  const d30 = formatMarkdownDigest(history, [], "30d", NOW);
  assert.match(d30, /Last 30 days \(2026-11-26 to 2026-12-25\)/);
  assert.match(d30, /Sessions: 1 \(4 all-time\)/);
  assert.match(d30, /### 2026-11-26 — On 30d edge/);
  assert.doesNotMatch(d30, /Before 30d/);
  assert.doesNotMatch(d30, /On 90d edge/);
  assert.doesNotMatch(d30, /Before 90d/);

  const d90 = formatMarkdownDigest(history, [], "90d", NOW);
  assert.match(d90, /Last 90 days \(2026-09-27 to 2026-12-25\)/);
  assert.match(d90, /Sessions: 3 \(4 all-time\)/);
  assert.match(d90, /### 2026-09-27 — On 90d edge/);
  assert.match(d90, /### 2026-11-25 — Before 30d/);
  assert.match(d90, /### 2026-11-26 — On 30d edge/);
  assert.doesNotMatch(d90, /Before 90d/);

  const dAll = formatMarkdownDigest(history, [], "all", NOW);
  assert.match(dAll, /All history \(2026-09-26 to 2026-12-25\)/);
  assert.match(dAll, /Sessions: 4\n/);
  assert.match(dAll, /### 2026-09-26 — Before 90d/);
  assert.match(dAll, /### 2026-11-26 — On 30d edge/);
});

test("#37: 30d digest preserves full-history lifetime PRs, ★ markers, and 7-day carry-in average", () => {
  // Earlier session (outside 30d): sets lifetime PRs at 26 kg × 10, 24 kg × 12, and 22 kg × 10.
  const older = workout(
    "2026-10-15T17:00:00Z",
    [lift("incline_db_press", [...sets(26, 10), ...sets(24, 12), ...sets(22, 10)])],
    "A",
  );
  // Inside 30d:
  // - 24 × 11 does NOT beat older 24 × 12 -> no ★
  // - 22 × 11 DOES beat older 22 × 10 -> ★
  const recent = workout(
    "2026-12-20T17:00:00Z",
    [lift("incline_db_press", [warmup(14, 10), ...sets(24, 11), ...sets(22, 11)])],
    "A",
  );

  // Body metrics: 2026-11-24 (2 days before 30d start 2026-11-26) carries into 2026-11-26's 7-day average:
  // mean(84.0, 82.0) = 83.0 kg on 2026-11-26 -> 80.0 kg on 2026-12-25 (trend −3 kg).
  // Raw weight readings inside 30d: 82.0 -> 80.0 (change −2 kg).
  const metrics: BodyMetric[] = [
    { logged_date: "2026-11-24", weight_kg: 84.0, waist_cm: 88.0 },
    { logged_date: "2026-11-26", weight_kg: 82.0, waist_cm: 86.0 },
    { logged_date: "2026-12-25", weight_kg: 80.0, waist_cm: 84.5 },
  ];

  const digest = formatMarkdownDigest([older, recent], metrics, "30d", NOW);

  // Lifetime PRs include 26 kg × 10 and 24 kg × 12 from before the 30d window.
  assert.match(digest, /lifetime PRs: 26 kg × 10, 24 kg × 12, 22 kg × 11/);
  // Best e1RM still reflects 26 kg × 10 (34,7 kg) from outside 30d.
  assert.match(digest, /best e1RM 34,7 kg \(26 kg × 10\)/);
  // Warm-up marked W, 24 × 11 has NO star, 22 × 11 HAS star.
  assert.match(digest, /- Incline DB press: W 14 × 10, 24 × 11, 22 × 11 ★/);
  // 7-day carry-in average on 2026-11-26 is 83 kg (includes 2026-11-24's 84 kg).
  assert.match(digest, /7-day average trend: 83 kg \(2026-11-26\) → 80 kg \(2026-12-25\), −3 kg/);
  assert.match(digest, /Weight change in range: −2 kg \(82 kg on 2026-11-26 → 80 kg on 2026-12-25\)/);
  assert.match(digest, /Latest waist: 84,5 cm \(2026-12-25\)/);
  assert.match(digest, /Waist change in range: −1,5 cm \(86 cm on 2026-11-26 → 84,5 cm on 2026-12-25\)/);
});

test("#37: digest formats bodyweight, timed, cardio, notes, and zero-length Strong imports", () => {
  const baseline = workout(
    "2026-12-10T17:00:00Z",
    [
      lift("pull_up", [...sets(0, 8), ...sets(5, 5), ...sets(-10, 10)], "bw_plus"),
      timed("copenhagen_plank", [hold(15)]),
      { exercise_id: "adductor_squeeze", label: "Adductor squeeze", metric_type: "duration", timing: "single", sets: [hold(20)] },
    ],
    "A",
  );
  const strongZero: Workout = {
    ...workout(
      "2026-12-22T18:00:00Z",
      [
        lift("pull_up", [...sets(0, 10), ...sets(5, 6), ...sets(null, 7)], "bw_plus"),
        timed("copenhagen_plank", [hold(20)]),
        { exercise_id: "adductor_squeeze", label: "Adductor squeeze", metric_type: "duration", timing: "single", sets: [hold(25)] },
        { exercise_id: "treadmill", label: "Treadmill", metric_type: "duration", timing: "single", sets: [hold(600)] },
      ],
      "import",
    ),
    ended_at: "2026-12-22T18:00:00.000Z",
    title: "Strong import",
    note: "Felt solid.\nLeft shoulder good.",
  };

  const digest = formatMarkdownDigest([baseline, strongZero], [], "30d", NOW);

  // Routines header included with targets and base rest.
  assert.match(digest, /## Routines/);
  assert.match(digest, /## Workouts\n\nExercises are listed in the order of the workout\.\n\n### /);
  assert.match(digest, /- Incline DB press: 3 × 8–10, rest 2:30/);
  assert.match(digest, /- Copenhagen plank \/ Adductor squeeze \(finisher\): 1 × 15–20s, rest 1:30/);

  // Zero-length Strong import omits duration while keeping date and title.
  assert.match(digest, /### 2026-12-22 — Strong import\n/);
  // Bodyweight lifts show BW reps, weighted, and lifetime PRs including assisted + unknown load.
  assert.match(digest, /\*\*Pull-up\*\* \(`kg added`, 2 sessions\): latest BW 10 reps \(best 10\) · latest weighted BW \+5 kg × 6 \(best BW \+5 kg × 6\) · lifetime PRs: BW \+5 kg × 6, BW × 10, BW −10 kg × 10, BW \? × 7/);
  assert.match(digest, /- Pull-up: BW × 10 ★, BW \+5 × 6 ★, BW \? × 7/);
  // Per-side and single timed holds formatted with units and PR stars.
  assert.match(digest, /\*\*Copenhagen plank\*\* \(`s per side`, 2 sessions\): latest 20 s\/side \(2026-12-22\), best 20 s\/side/);
  assert.match(digest, /- Copenhagen plank \(per side\): 20 s ★/);
  assert.match(digest, /\*\*Adductor squeeze\*\* \(`s`, 2 sessions\): latest 25 s \(2026-12-22\), best 25 s/);
  assert.match(digest, /- Adductor squeeze: 25 s ★/);
  // Cardio excluded from strength Exercise Summary, still listed in workout log.
  assert.doesNotMatch(digest, /\*\*Treadmill\*\*/);
  assert.match(digest, /- Treadmill: 600 s/);
  // Multiline note preserved as blockquote.
  assert.match(digest, /> Note: Felt solid\.\n> Left shoulder good\./);
});

test("#37: digest handles empty history and missing body metrics cleanly (never zero)", () => {
  const empty = formatMarkdownDigest([], [], "90d", NOW);
  assert.match(empty, /No workouts in this range\./);
  assert.match(empty, /No body metrics recorded\./);
  assert.match(empty, /No strength lifts in this range\./);
  assert.doesNotMatch(empty, /0 kg|0 cm/);

  const waistOnly = formatMarkdownDigest([], [{ logged_date: "2026-12-20", weight_kg: null, waist_cm: 85.0 }], "90d", NOW);
  assert.match(waistOnly, /Latest waist: 85 cm \(2026-12-20\)/);
  assert.doesNotMatch(waistOnly, /Latest weight:/);
  assert.doesNotMatch(waistOnly, /Waist change/);
});

test("#37: JSON backup is always complete history and omits database metadata (R1-4)", () => {
  const veryOld = {
    ...workout("2024-01-10T10:00:00Z", [lift("leg_press", sets(100, 12))], "A"),
    owner_id: "example-owner-id",
    revision: 7,
  } as unknown as Workout;
  const recent = {
    ...workout(
      "2026-12-24T17:00:00Z",
      [
        {
          exercise_id: "seated_calf_raise",
          label: "Seated calf raise",
          metric_type: "weight_reps",
          substitute_for: "leg_press_calf_raise",
          sets: sets(40, 15),
        },
        timed("copenhagen_plank", [hold(20)]),
      ],
      "A",
    ),
    note: "Good pump",
    owner_id: "example-owner-id",
    revision: 3,
  } as unknown as Workout;
  const metrics = [
    { id: "metric-row-1", owner_id: "example-owner-id", logged_date: "2024-01-10", weight_kg: 86.2, waist_cm: null },
    { id: "metric-row-2", owner_id: "example-owner-id", logged_date: "2026-12-24", weight_kg: 81.4, waist_cm: 84.5 },
  ] as unknown as BodyMetric[];

  const backup = buildJsonBackup([recent, veryOld, recent], [...metrics].reverse(), NOW);
  assert.equal(backup.schema_version, 1);
  assert.equal(backup.exported_at, NOW.toISOString());
  assert.equal(backup.time_zone, "Europe/Amsterdam");
  assert.equal(backup.routines.length, 2);
  assert.equal(backup.routines[0].key, "A");
  assert.equal(backup.workouts.length, 2);
  assert.equal(backup.workouts[0].id, veryOld.id);
  assert.equal(backup.workouts[1].id, recent.id);
  assert.equal(backup.workouts[1].exercises[0].substitute_for, "leg_press_calf_raise");
  assert.equal(backup.body_metrics.length, 2);
  assert.equal(backup.body_metrics[0].logged_date, "2024-01-10");

  // Explicitly omits owner_id, workouts.revision, body_metrics.id, and routine_templates revision/updated_at.
  const storedStyleRoutines = [
    { ...DEFAULT_ROUTINES.A, owner_id: "example-owner-id", revision: 4, updated_at: "2026-12-24T10:00:00Z" },
    { ...DEFAULT_ROUTINES.B, owner_id: "example-owner-id", revision: 2, updated_at: "2026-12-24T10:00:00Z" },
  ] as unknown as Routine[];
  const serialized = formatJsonBackup([recent, veryOld], metrics, NOW, storedStyleRoutines);
  assert.doesNotMatch(serialized, /"owner_id"/);
  assert.doesNotMatch(serialized, /"revision"/);
  assert.doesNotMatch(serialized, /"updated_at"/);
  assert.doesNotMatch(serialized, /metric-row-/);
  const parsed = JSON.parse(serialized);
  assert.deepEqual(Object.keys(parsed.routines[0]).sort(), ["in_rotation", "key", "position", "slots", "title"]);
  assert.deepEqual(Object.keys(parsed.workouts[0]).sort(), [
    "ended_at",
    "exercises",
    "id",
    "import_key",
    "note",
    "routine_key",
    "source",
    "started_at",
    "title",
  ]);
  assert.deepEqual(Object.keys(parsed.body_metrics[0]).sort(), [
    "logged_date",
    "waist_cm",
    "weight_kg",
  ]);
});

test("#37: exportWith rejects invalid input before touching access or readers (R2-N7)", async () => {
  let accessCalls = 0;
  let readCalls = 0;
  const result = await exportWith(
    { format: "markdown", range: "bad" },
    NOW,
    async () => {
      accessCalls++;
      return { state: "owner", supabase: {} };
    },
    {
      loadHistory: async () => {
        readCalls++;
        return { ok: true, workouts: [], requests: 1 };
      },
      loadBodyMetrics: async () => {
        readCalls++;
        return { ok: true, rows: [], requests: 1 };
      },
    },
  );
  assert.deepEqual(result, { status: "error" });
  assert.equal(accessCalls, 0);
  assert.equal(readCalls, 0);
});

test("#37: exportWith enforces access boundaries and fails closed on partial read failures", async () => {
  const sampleWorkout = workout("2026-12-20T17:00:00Z", [lift("incline_db_press", sets(22, 10))], "A");
  const sampleMetric: BodyMetric = { logged_date: "2026-12-20", weight_kg: 81.5, waist_cm: null };

  const run = async (
    access: ExportAccess<{ tag: string }>,
    historyRead: () => Promise<{ ok: true; workouts: Workout[]; requests: number } | { ok: false }>,
    metricsRead: () => Promise<{ ok: true; rows: BodyMetric[]; requests: number } | { ok: false }>,
    request: unknown = { format: "json" },
  ) =>
    exportWith(request, NOW, async () => access, {
      loadHistory: historyRead,
      loadBodyMetrics: metricsRead,
    });

  let reads = 0;
  const bumpHistory = async () => {
    reads++;
    return { ok: true as const, workouts: [sampleWorkout], requests: 1 };
  };
  const bumpMetrics = async () => {
    reads++;
    return { ok: true as const, rows: [sampleMetric], requests: 1 };
  };

  assert.deepEqual(await run({ state: "signed_out" }, bumpHistory, bumpMetrics), {
    status: "denied",
    signedOut: true,
  });
  assert.deepEqual(await run({ state: "no_access" }, bumpHistory, bumpMetrics), {
    status: "denied",
    signedOut: false,
  });
  assert.deepEqual(await run({ state: "unavailable" }, bumpHistory, bumpMetrics), { status: "error" });
  assert.deepEqual(await run({ state: "unconfigured" }, bumpHistory, bumpMetrics), { status: "error" });
  assert.equal(reads, 0);

  // History failure -> fails closed.
  assert.deepEqual(
    await run({ state: "owner", supabase: { tag: "ok" } }, async () => ({ ok: false }), bumpMetrics),
    { status: "error" },
  );
  // Partial metrics failure -> fails closed (never silently incomplete).
  assert.deepEqual(
    await run({ state: "owner", supabase: { tag: "ok" } }, bumpHistory, async () => ({ ok: false })),
    { status: "error" },
  );
  // Rejected metrics promise -> fails closed cleanly.
  assert.deepEqual(
    await run({ state: "owner", supabase: { tag: "ok" } }, bumpHistory, async () => {
      throw new Error("db timeout");
    }),
    { status: "error" },
  );

  // Happy path JSON backup.
  const jsonOk = await run({ state: "owner", supabase: { tag: "ok" } }, bumpHistory, bumpMetrics, { format: "json" });
  assert.equal(jsonOk.status, "ok");
  assert.equal(jsonOk.format, "json");
  assert.equal(jsonOk.filename, "lift-tracker-backup-2026-12-25.json");
  assert.equal(jsonOk.mime, "application/json;charset=utf-8");
  assert.equal(JSON.parse(jsonOk.content).workouts.length, 1);

  // Happy path Markdown digest.
  const mdOk = await run({ state: "owner", supabase: { tag: "ok" } }, bumpHistory, bumpMetrics, {
    format: "markdown",
    range: "30d",
  });
  assert.equal(mdOk.status, "ok");
  assert.equal(mdOk.format, "markdown");
  assert.equal(mdOk.filename, "lift-tracker-digest-2026-12-25.md");
  assert.equal(mdOk.mime, "text/markdown;charset=utf-8");
  assert.match(mdOk.content, /# Lift Tracker Export/);
  assert.match(mdOk.content, /Incline DB press/);
});

test("#37 R1-2: ranged digest attendance divides by the full printed range, not from the first logged workout", () => {
  // Today = 2026-12-25: 30d window is 2026-11-26..2026-12-25 (5 Mon-start weeks, 2 calendar months).
  // One workout late in 30d (2026-12-24) and one earlier workout (2026-10-25, inside 90d).
  const oct = workout("2026-10-25T17:00:00Z", [lift("incline_db_press", sets(20, 10))], "A");
  const dec = workout("2026-12-24T17:00:00Z", [lift("incline_db_press", sets(22, 10))], "A");

  const d30 = formatMarkdownDigest([oct, dec], [], "30d", NOW);
  assert.match(d30, /Last 30 days \(2026-11-26 to 2026-12-25\)/);
  assert.match(d30, /- Sessions: 1 \(2 all-time\)/);
  assert.match(d30, /- Active weeks: 1 \/ 5/);
  assert.match(d30, /- Active months: 1 \/ 2/);

  // 90d window is 2026-09-27..2026-12-25 (14 Mon-start weeks, 4 calendar months).
  const d90 = formatMarkdownDigest([oct, dec], [], "90d", NOW);
  assert.match(d90, /Last 90 days \(2026-09-27 to 2026-12-25\)/);
  assert.match(d90, /- Sessions: 2\n/);
  assert.match(d90, /- Active weeks: 2 \/ 14/);
  assert.match(d90, /- Active months: 2 \/ 4/);

  // R2-N1: All history starting at an earlier weigh-in notes `(since <first workout>)` on attendance lines.
  const earlierWeighIn: BodyMetric[] = [{ logged_date: "2026-01-05", weight_kg: 82.0, waist_cm: null }];
  const dAllWeighInFirst = formatMarkdownDigest([dec], earlierWeighIn, "all", NOW);
  assert.match(dAllWeighInFirst, /All history \(2026-01-05 to 2026-12-25\)/);
  assert.match(dAllWeighInFirst, /- Active weeks: 1 \/ 1 \(since 2026-12-24\)/);
  assert.match(dAllWeighInFirst, /- Active months: 1 \/ 1 \(since 2026-12-24\)/);

  // When the first workout is already the earliest entry, `(since ...)` is omitted.
  const dAllWorkoutFirst = formatMarkdownDigest([dec], [], "all", NOW);
  assert.match(dAllWorkoutFirst, /All history \(2026-12-24 to 2026-12-25\)/);
  assert.match(dAllWorkoutFirst, /- Active weeks: 1 \/ 1\n/);
  assert.match(dAllWorkoutFirst, /- Active months: 1 \/ 1\n/);
});

test("#37 R1-3: Markdown digest applies consistent Amsterdam as-of today bound while JSON backup stays complete", () => {
  // now = 2026-12-25T12:00:00Z -> today = 2026-12-25 in Europe/Amsterdam.
  // 2026-12-25T23:15:00Z is 2026-12-26T00:15 CET (tomorrow in Amsterdam), valid in Strong imports.
  const earlier = workout("2026-10-10T17:00:00Z", [lift("incline_db_press", sets(24, 10))], "A");
  const dec24 = workout("2026-12-24T17:00:00Z", [lift("incline_db_press", sets(22, 10))], "A");
  const dec26Import: Workout = {
    ...workout("2026-12-25T23:15:00Z", [lift("incline_db_press", sets(40, 10))], "import"),
    title: "Tomorrow import",
  };
  const metrics: BodyMetric[] = [
    { logged_date: "2026-12-24", weight_kg: 81.0, waist_cm: 85.0 },
    { logged_date: "2026-12-26", weight_kg: 79.0, waist_cm: 83.0 },
  ];

  const history = [earlier, dec24, dec26Import];

  // 30D digest: omits Dec 26 from log, attendance, exercise summary, lifetime PRs, and body metrics;
  // still preserves Oct 10 (24 kg × 10) in lifetime PRs and best e1RM.
  const d30 = formatMarkdownDigest(history, metrics, "30d", NOW);
  assert.match(d30, /- Sessions: 1 \(2 all-time\)/);
  assert.match(d30, /latest e1RM 29,3 kg \(22 kg × 10 on 2026-12-24\)/);
  assert.match(d30, /best e1RM 32 kg \(24 kg × 10\)/);
  assert.match(d30, /lifetime PRs: 24 kg × 10, 22 kg × 10/);
  assert.match(d30, /Latest weight: 81 kg \(2026-12-24\)/);
  assert.match(d30, /Latest waist: 85 cm \(2026-12-24\)/);
  assert.doesNotMatch(d30, /40 kg|53,3 kg|2026-12-26|Tomorrow import|79 kg|83 cm/);

  // All digest: also respects the 2026-12-25 as-of upper bound stated in its header.
  const dAll = formatMarkdownDigest(history, metrics, "all", NOW);
  assert.match(dAll, /All history \(2026-10-10 to 2026-12-25\)/);
  assert.match(dAll, /- Sessions: 2\n/);
  assert.doesNotMatch(dAll, /40 kg|53,3 kg|2026-12-26|Tomorrow import|79 kg|83 cm/);

  // JSON backup remains complete, including valid rows dated after Amsterdam today.
  const backup = buildJsonBackup(history, metrics, NOW);
  assert.equal(backup.workouts.length, 3);
  assert.equal(backup.workouts[2].title, "Tomorrow import");
  assert.equal(backup.body_metrics.length, 2);
  assert.equal(backup.body_metrics[1].logged_date, "2026-12-26");
});

test("#37 R1-1: strict readAllPages succeeds on stable multi-page reads and fails closed on concurrent drift", async () => {
  type Row = { id: string };
  const makeRows = (n: number): Row[] => Array.from({ length: n }, (_, i) => ({ id: `r-${i + 1}` }));

  // Stable multi-page read (5 rows, pageSize 3): succeeds with boundary overlap verified.
  const stable = makeRows(5);
  const ok = await readAllPages<Row>(
    async (from, to, countRows) => {
      assert.equal(countRows, true, "strict mode counts every page");
      return { data: stable.slice(from, to + 1), error: null, count: stable.length };
    },
    3,
    { strict: true, keyOf: (row) => row.id },
  );
  assert.deepEqual(ok, { ok: true, rows: stable, requests: 2 });

  // Empty table succeeds in strict mode.
  const empty = await readAllPages<Row>(
    async () => ({ data: [], error: null, count: 0 }),
    3,
    { strict: true, keyOf: (row) => row.id },
  );
  assert.deepEqual(empty, { ok: true, rows: [], requests: 1 });

  // Delete row 1 between page 1 and page 2 (shrinks 4 -> 3): fails closed.
  const shrinking = makeRows(4);
  let pageNum = 0;
  const shrunk = await readAllPages<Row>(
    async (from, to) => {
      pageNum++;
      if (pageNum === 2) shrinking.shift();
      return { data: shrinking.slice(from, to + 1), error: null, count: shrinking.length };
    },
    3,
    { strict: true, keyOf: (row) => row.id },
  );
  assert.deepEqual(shrunk, { ok: false });

  // Simultaneous delete row 1 + insert row 5 keeps count=4, but boundary key shifts: fails closed.
  const shifted = makeRows(4);
  pageNum = 0;
  const shiftedRes = await readAllPages<Row>(
    async (from, to) => {
      pageNum++;
      if (pageNum === 2) {
        shifted.shift();
        shifted.push({ id: "r-5" });
      }
      return { data: shifted.slice(from, to + 1), error: null, count: shifted.length };
    },
    3,
    { strict: true, keyOf: (row) => row.id },
  );
  assert.deepEqual(shiftedRes, { ok: false });

  // Missing exact count on page 1 fails closed in strict mode.
  const noCount = await readAllPages<Row>(
    async () => ({ data: [], error: null, count: null }),
    3,
    { strict: true, keyOf: (row) => row.id },
  );
  assert.deepEqual(noCount, { ok: false });
});

test("#37 + #33: export includes custom stored routines, custom exercise labels, and fails closed on routine read errors", async () => {
  const customC: Routine = {
    key: "r_12345678",
    title: "Arms & Core",
    position: 0,
    in_rotation: false,
    slots: [
      {
        slot: "slot-1",
        kind: "main",
        exercise_ids: ["custom:reps:hipthrust"],
        custom_exercises: {
          "custom:reps:hipthrust": {
            id: "custom:reps:hipthrust",
            label: "Hip thrust",
            unit_label: "kg",
            metric_type: "weight_reps",
          },
        },
        sets: 3,
        target: null,
        rest_sec: 120,
      },
    ],
  };

  const md = formatMarkdownDigest([], [], "90d", NOW, [customC]);
  assert.match(md, /### Arms & Core \(not in rotation\)/);
  assert.match(md, /- Hip thrust: 3 sets, rest 2:00/);
  assert.doesNotMatch(md, /custom:reps:hipthrust/);

  const runWithRoutines = (read: () => Promise<RoutinesRead>) =>
    exportWith({ format: "json" }, NOW, async () => ({ state: "owner", supabase: {} }), {
      loadHistory: async () => ({ ok: true, workouts: [], requests: 1 }),
      loadBodyMetrics: async () => ({ ok: true, rows: [], requests: 1 }),
      loadRoutines: read,
    });

  // Unsupported falls back to A & B defaults.
  const unsupported = await runWithRoutines(async () => ({
    status: "unsupported",
    routines: [DEFAULT_ROUTINES.A, DEFAULT_ROUTINES.B],
    revisions: { A: 0, B: 0 },
  }));
  assert.equal(unsupported.status, "ok");
  assert.equal(JSON.parse(unsupported.content).routines.length, 2);

  // Error or invalid stored row fails closed.
  assert.deepEqual(await runWithRoutines(async () => ({ status: "error" })), { status: "error" });
  assert.deepEqual(
    await runWithRoutines(async () => ({
      status: "ok",
      seeded: true,
      items: [
        { status: "ok", routine: DEFAULT_ROUTINES.A, revision: 1 },
        { status: "invalid", key: "B", title: "Workout B", position: 1, inRotation: true, revision: 1 },
      ],
    })),
    { status: "error" },
  );
});
