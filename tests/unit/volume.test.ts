// Weekly working-set volume by muscle group unit tests (#36, W4-13, W4-14).
// Invented data only.

import assert from "node:assert/strict";
import { test } from "node:test";
import { CATALOGUE, MUSCLE_GROUPS, type MuscleGroup } from "../../src/domain/catalogue.ts";
import {
  summarizeWeeklyVolume,
  volumeGroupFor,
  volumeSummaryLabel,
  volumeWindowCaption,
  type VolumeGroup,
} from "../../src/domain/volume.ts";
import { hold, lift, sets, timed, warmup, workout } from "./helpers.ts";

function rowsMap(rows: readonly { group: VolumeGroup; sets: number }[]): Record<string, number> {
  return Object.fromEntries(rows.map((row) => [row.group, row.sets]));
}

test("#36: exact catalogue muscle-group mapping, treadmill exclusion, and custom/unmapped Other", () => {
  const expected: Record<MuscleGroup, readonly string[]> = {
    Chest: ["incline_db_press", "chest_dip_machine", "chest_dip_bw", "chest_dip_unconfirmed"],
    Back: ["pull_up", "seated_machine_row"],
    Shoulders: ["db_lateral_raise", "seated_db_overhead_press", "db_overhead_press"],
    Arms: ["triceps_extension", "db_bicep_curl"],
    Quads: ["leg_press"],
    Hamstrings: ["seated_leg_curl"],
    Calves: ["seated_calf_raise", "standing_calf_raise", "leg_press_calf_raise"],
    Core: ["weighted_decline_crunch", "copenhagen_plank", "adductor_squeeze"],
  };

  assert.deepEqual(MUSCLE_GROUPS, [
    "Chest",
    "Back",
    "Shoulders",
    "Arms",
    "Quads",
    "Hamstrings",
    "Calves",
    "Core",
  ]);

  const seen = new Set<string>();
  for (const [group, ids] of Object.entries(expected)) {
    for (const id of ids) {
      assert.equal(CATALOGUE.get(id)?.muscle_group, group, `${id} -> ${group}`);
      assert.equal(volumeGroupFor(id), group, `volumeGroupFor(${id})`);
      seen.add(id);
    }
  }
  // Every strength entry in CATALOGUE is covered; treadmill is the only excluded entry.
  for (const entry of CATALOGUE.values()) {
    if (entry.in_records) {
      assert.ok(seen.has(entry.id), `missing mapping check for ${entry.id}`);
    } else {
      assert.equal(volumeGroupFor(entry.id), null, `non-record ${entry.id} excluded`);
    }
  }
  assert.equal(volumeGroupFor("treadmill"), null);
  assert.equal(volumeGroupFor("custom:reps:hipthrust"), "Other");
  assert.equal(volumeGroupFor("strong:cable_fly"), "Other");
  assert.equal(volumeGroupFor("strong:rowing_machine"), "Other");
});

test("#36: excludes warm-ups & treadmill, counts historical dips/holds/repeated entries/substitute_for, and omits zero Other", () => {
  const now = new Date("2026-12-26T12:00:00Z"); // Sat 2026-12-26 (week starts Mon 2026-12-21)

  const w1 = workout(
    "2026-12-22T17:00:00Z",
    [
      // 2 warm-ups + 3 working sets -> 3 Chest
      lift("incline_db_press", [warmup(10, 12), warmup(15, 6), ...sets(20, 10, 9, 8)]),
      // Repeated Chest exercise in the same workout -> +2 Chest (total 5)
      lift("chest_dip_bw", sets(0, 10, 9), "bw_plus"),
      // One-off swap: substitute_for is leg_press (Quads), actual exercise is seated_leg_curl (Hamstrings) -> counts as Hamstrings
      { ...lift("seated_leg_curl", sets(40, 12, 11)), substitute_for: "leg_press" },
      // Timed strength hold counts 1 working set = 1 set under Core (warm-up excluded)
      timed("copenhagen_plank", [{ weight_kg: null, reps: null, duration_sec: 15, is_warmup: true }, hold(25), hold(25)]),
      // Cardio treadmill excluded completely
      { exercise_id: "treadmill", label: "Treadmill", metric_type: "duration", timing: "single", sets: [hold(600), hold(600)] },
      // Warm-up-only custom exercise must not count or trigger Other
      lift("custom:reps:bandpullapart", [warmup(0, 15)]),
    ],
    "A",
  );
  const wImport = workout(
    "2026-12-24T10:00:00Z",
    [
      // Historical Strong dip counts under Chest (+3 -> total 8)
      lift("chest_dip_unconfirmed", sets(40, 10, 10, 8)),
      // Adductor squeeze counts under Core (+2 -> total 4)
      { exercise_id: "adductor_squeeze", label: "Adductor squeeze", metric_type: "duration", timing: "single", sets: [hold(30), hold(30)] },
    ],
    "import",
  );

  const vol = summarizeWeeklyVolume([w1, wImport], now);

  assert.equal(vol.this_week.totalSets, 14);
  assert.deepEqual(
    vol.this_week.rows.map((r) => r.group),
    [...MUSCLE_GROUPS],
    "Other omitted when its working-set count is 0",
  );
  assert.deepEqual(rowsMap(vol.this_week.rows), {
    Chest: 8,
    Back: 0,
    Shoulders: 0,
    Arms: 0,
    Quads: 0,
    Hamstrings: 2,
    Calves: 0,
    Core: 4,
  });

  // Last week has zero sets -> empty window, 8 zero rows, Other omitted.
  assert.equal(vol.last_week.totalSets, 0);
  assert.equal(vol.last_week.rows.length, 8);
  assert.ok(vol.last_week.rows.every((r) => r.sets === 0));

  // 4w avg: Chest 8/4 = 2, Hamstrings 2/4 = 0.5, Core 4/4 = 1.
  assert.equal(vol.four_week_avg.totalSets, 14);
  assert.deepEqual(rowsMap(vol.four_week_avg.rows), {
    Chest: 2,
    Back: 0,
    Shoulders: 0,
    Arms: 0,
    Quads: 0,
    Hamstrings: 0.5,
    Calves: 0,
    Core: 1,
  });
});

test("#36: custom and unmapped Strong exercises count under Other only in windows where > 0", () => {
  const now = new Date("2026-12-26T12:00:00Z");

  // This week: ONLY a custom exercise (verifies Other-only window is non-empty).
  const wCustomThisWeek = workout(
    "2026-12-23T12:00:00Z",
    [lift("custom:reps:hipthrust", sets(60, 12, 12, 10))],
    "custom",
  );
  // Last week: catalogue Back + unmapped Strong cardio (counts under Other per N9 / countsTowardRecords).
  const wLastWeek = workout(
    "2026-12-16T12:00:00Z",
    [
      lift("pull_up", sets(0, 8, 8, 7), "bw_plus"),
      lift("strong:rowing_machine", sets(0, 1)),
    ],
    "import",
  );

  const vol = summarizeWeeklyVolume([wCustomThisWeek, wLastWeek], now);

  // This week has 3 Other sets -> 9 rows ending in Other.
  assert.equal(vol.this_week.totalSets, 3);
  assert.equal(vol.this_week.rows.length, 9);
  assert.deepEqual(vol.this_week.rows[8], { group: "Other", sets: 3 });

  // Last week has 3 Back + 1 Other -> 9 rows ending in Other.
  assert.equal(vol.last_week.totalSets, 4);
  assert.equal(vol.last_week.rows.length, 9);
  assert.deepEqual(rowsMap(vol.last_week.rows).Back, 3);
  assert.deepEqual(vol.last_week.rows[8], { group: "Other", sets: 1 });

  // 4w avg: Back 3/4 = 0.8 (rounded to 1 decimal), Other 4/4 = 1.
  assert.equal(vol.four_week_avg.totalSets, 7);
  assert.equal(vol.four_week_avg.rows.length, 9);
  assert.equal(rowsMap(vol.four_week_avg.rows).Back, 0.8);
  assert.deepEqual(vol.four_week_avg.rows[8], { group: "Other", sets: 1 });

  // Without wCustomThisWeek, This week omits Other while Last week and 4w avg keep it.
  const onlyLast = summarizeWeeklyVolume([wLastWeek], now);
  assert.equal(onlyLast.this_week.totalSets, 0);
  assert.equal(onlyLast.this_week.rows.length, 8);
  assert.equal(onlyLast.last_week.rows.length, 9);
  assert.equal(onlyLast.four_week_avg.rows.length, 9);
  assert.deepEqual(onlyLast.four_week_avg.rows[8], { group: "Other", sets: 0.3 });
});

test("#36: Monday rollover, 28-day 4w avg edge, rounding, year boundary, duplicate IDs, and future exclusion", () => {
  // Check exact Monday rollover: Sun 2026-12-27 vs Mon 2026-12-28.
  const wSun = workout("2026-12-27T18:00:00Z", [lift("leg_press", sets(100, 10, 10, 10))], "B");
  const wMon = workout("2026-12-28T09:00:00Z", [lift("incline_db_press", sets(20, 10))], "A");
  // Duplicate ID of wMon placed on last week must be ignored (first occurrence wins).
  const wMonDup = { ...wMon, started_at: "2026-12-22T09:00:00Z" };
  // 4w avg boundary for Mon 2026-12-28: start is 2026-12-01 (day -27); 2026-11-30 (day -28) is outside.
  const wDay27 = workout("2026-12-01T12:00:00Z", [lift("db_bicep_curl", sets(10, 12, 12))], "B");
  const wDay28 = workout("2026-11-30T22:59:59Z", [lift("db_bicep_curl", sets(10, 12, 12, 12))], "B"); // 23:59:59 CET = Nov 30
  // Strictly future workout after Mon 2026-12-28 must be excluded.
  const wFuture = workout("2026-12-29T10:00:00Z", [lift("pull_up", sets(0, 8, 8), "bw_plus")], "A");

  // On Sunday 2026-12-27: wSun is This week; wMon (Dec 28) is future and excluded; wDay28 (Nov 30) IS day -27 so included!
  const sunVol = summarizeWeeklyVolume([wSun, wMon, wDay27, wDay28], new Date("2026-12-27T20:00:00Z"));
  assert.equal(sunVol.this_week.startDate, "2026-12-21");
  assert.equal(sunVol.this_week.endDate, "2026-12-27");
  assert.equal(rowsMap(sunVol.this_week.rows).Quads, 3);
  assert.equal(rowsMap(sunVol.this_week.rows).Chest, 0);
  assert.equal(sunVol.four_week_avg.startDate, "2026-11-30");
  assert.equal(sunVol.four_week_avg.endDate, "2026-12-27");
  assert.equal(rowsMap(sunVol.four_week_avg.rows).Arms, 1.3); // (2 + 3) / 4 = 1.25 -> 1.3

  // On Monday 2026-12-28: wMon is This week (1-day span); wSun moved to Last week; wDay28 fell off 4w avg; wMonDup & wFuture ignored.
  const monVol = summarizeWeeklyVolume(
    [wSun, wMon, wMonDup, wDay27, wDay28, wFuture],
    new Date("2026-12-28T12:00:00Z"),
  );
  assert.equal(monVol.this_week.startDate, "2026-12-28");
  assert.equal(monVol.this_week.endDate, "2026-12-28");
  assert.equal(rowsMap(monVol.this_week.rows).Chest, 1);
  assert.equal(rowsMap(monVol.this_week.rows).Quads, 0);
  assert.equal(monVol.last_week.startDate, "2026-12-21");
  assert.equal(monVol.last_week.endDate, "2026-12-27");
  assert.equal(rowsMap(monVol.last_week.rows).Quads, 3);
  assert.equal(rowsMap(monVol.last_week.rows).Chest, 0, "duplicate ID ignored");
  assert.equal(monVol.four_week_avg.startDate, "2026-12-01");
  assert.equal(monVol.four_week_avg.endDate, "2026-12-28");
  assert.equal(rowsMap(monVol.four_week_avg.rows).Chest, 0.3); // 1 / 4 = 0.25 -> 0.3
  assert.equal(rowsMap(monVol.four_week_avg.rows).Quads, 0.8); // 3 / 4 = 0.75 -> 0.8
  assert.equal(rowsMap(monVol.four_week_avg.rows).Arms, 0.5); // 2 / 4 = 0.5
  assert.equal(rowsMap(monVol.four_week_avg.rows).Back, 0, "future workout excluded");

  // Year boundary: Friday 2027-01-01 -> This week spans 2026-12-28..2027-01-01.
  const wJan1 = workout("2027-01-01T10:00:00Z", [lift("leg_press_calf_raise", sets(80, 15, 15))], "A");
  const nyVol = summarizeWeeklyVolume([wSun, wMon, wJan1], new Date("2027-01-01T15:00:00Z"));
  assert.equal(nyVol.this_week.startDate, "2026-12-28");
  assert.equal(nyVol.this_week.endDate, "2027-01-01");
  assert.equal(rowsMap(nyVol.this_week.rows).Chest, 1);
  assert.equal(rowsMap(nyVol.this_week.rows).Calves, 2);
  assert.equal(nyVol.last_week.startDate, "2026-12-21");
  assert.equal(nyVol.last_week.endDate, "2026-12-27");
  assert.equal(rowsMap(nyVol.last_week.rows).Quads, 3);
  assert.equal(nyVol.four_week_avg.startDate, "2026-12-05");
  assert.equal(nyVol.four_week_avg.endDate, "2027-01-01");

  // Captions and labels format cross-year and single-day spans cleanly with comma decimals.
  assert.equal(volumeWindowCaption(monVol.this_week), "Working sets · 28 Dec");
  assert.equal(volumeWindowCaption(nyVol.this_week), "Working sets · 28 Dec 2026 – 1 Jan 2027");
  assert.equal(volumeWindowCaption(monVol.four_week_avg), "Sets / week · 1 Dec – 28 Dec");
  assert.match(
    volumeSummaryLabel(monVol.four_week_avg),
    /^Average weekly working sets by muscle group, 4w avg \(1 Dec to 28 Dec 2026\): Chest 0,3, Back 0, Shoulders 0, Arms 0,5, Quads 0,8, Hamstrings 0, Calves 0, Core 0\.$/,
  );
  assert.match(
    volumeSummaryLabel(nyVol.this_week),
    /^Working sets by muscle group, This week \(28 Dec 2026 to 1 Jan 2027\): Chest 1, /,
  );
});

test("#36: Europe/Amsterdam local midnight, leap day, and spring/autumn DST boundaries", () => {
  // Spring DST 2026: Sun 2026-03-29 (CET UTC+1 -> CEST UTC+2 at 01:00Z).
  // 2026-03-29 21:59:59Z = Sun 2026-03-29 23:59:59 CEST (Last week when today = Mon 2026-03-30).
  // 2026-03-29 22:00:00Z = Mon 2026-03-30 00:00:00 CEST (This week when today = Mon 2026-03-30).
  const springLateSun = workout("2026-03-29T21:59:59Z", [lift("pull_up", sets(0, 8, 8), "bw_plus")], "A");
  const springEarlyMon = workout("2026-03-29T22:00:00Z", [lift("incline_db_press", sets(20, 10, 10, 10))], "A");
  const springVol = summarizeWeeklyVolume([springLateSun, springEarlyMon], new Date("2026-03-30T10:00:00Z"));
  assert.equal(springVol.this_week.startDate, "2026-03-30");
  assert.equal(rowsMap(springVol.this_week.rows).Chest, 3);
  assert.equal(rowsMap(springVol.this_week.rows).Back, 0);
  assert.equal(springVol.last_week.startDate, "2026-03-23");
  assert.equal(springVol.last_week.endDate, "2026-03-29");
  assert.equal(rowsMap(springVol.last_week.rows).Back, 2);
  assert.equal(rowsMap(springVol.last_week.rows).Chest, 0);

  // Autumn DST 2026: Sun 2026-10-25 (CEST UTC+2 -> CET UTC+1 at 01:00Z).
  // 2026-10-25 22:59:59Z = Sun 2026-10-25 23:59:59 CET (Last week when today = Mon 2026-10-26).
  // 2026-10-25 23:00:00Z = Mon 2026-10-26 00:00:00 CET (This week when today = Mon 2026-10-26).
  const autumnLateSun = workout("2026-10-25T22:59:59Z", [lift("seated_leg_curl", sets(40, 10, 10))], "A");
  const autumnEarlyMon = workout("2026-10-25T23:00:00Z", [lift("db_lateral_raise", sets(8, 15, 15, 15))], "A");
  const autumnVol = summarizeWeeklyVolume([autumnLateSun, autumnEarlyMon], new Date("2026-10-26T10:00:00Z"));
  assert.equal(autumnVol.this_week.startDate, "2026-10-26");
  assert.equal(rowsMap(autumnVol.this_week.rows).Shoulders, 3);
  assert.equal(rowsMap(autumnVol.this_week.rows).Hamstrings, 0);
  assert.equal(autumnVol.last_week.startDate, "2026-10-19");
  assert.equal(autumnVol.last_week.endDate, "2026-10-25");
  assert.equal(rowsMap(autumnVol.last_week.rows).Hamstrings, 2);
  assert.equal(rowsMap(autumnVol.last_week.rows).Shoulders, 0);

  // Leap year 2024: 28 days ending 2024-03-03 starts on 2024-02-05 (includes 2024-02-29).
  const leapW = workout("2024-02-29T17:00:00Z", [lift("triceps_extension", sets(30, 12, 12, 12, 12))], "A");
  const leapVol = summarizeWeeklyVolume([leapW], new Date("2024-03-03T12:00:00Z"));
  assert.equal(leapVol.four_week_avg.startDate, "2024-02-05");
  assert.equal(leapVol.this_week.startDate, "2024-02-26");
  assert.equal(rowsMap(leapVol.this_week.rows).Arms, 4);
  assert.equal(rowsMap(leapVol.four_week_avg.rows).Arms, 1);
});

test("#36: empty history and warm-up/cardio-only workouts yield empty windows", () => {
  const now = new Date("2026-12-26T12:00:00Z");
  const empty = summarizeWeeklyVolume([], now);
  for (const key of ["this_week", "last_week", "four_week_avg"] as const) {
    assert.equal(empty[key].totalSets, 0);
    assert.deepEqual(
      empty[key].rows.map((r) => r.group),
      [...MUSCLE_GROUPS],
    );
    assert.ok(empty[key].rows.every((r) => r.sets === 0));
  }

  const nonCounting = workout(
    "2026-12-25T10:00:00Z",
    [
      lift("incline_db_press", [warmup(12, 10)]),
      { exercise_id: "treadmill", label: "Treadmill", metric_type: "duration", timing: "single", sets: [hold(1200)] },
    ],
    "custom",
  );
  const onlyNonCounting = summarizeWeeklyVolume([nonCounting], now);
  assert.equal(onlyNonCounting.this_week.totalSets, 0);
  assert.equal(onlyNonCounting.four_week_avg.totalSets, 0);
  assert.equal(onlyNonCounting.this_week.rows.length, 8);
});
