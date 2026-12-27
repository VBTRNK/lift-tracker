// On-demand monthly training report (#50, W4-17, Decision 7A, R1-6, R2-N1, ADR-015).
// Pure domain module with relative imports only so Node unit tests run directly (ADR-011).

import { localDate } from "./attendance.ts";
import { countsTowardRecords, exerciseLabel } from "./catalogue.ts";
import { toHundredths } from "./decimal.ts";
import { formatDecimal, formatLoadWithUnit, formatSet } from "./format.ts";
import { deduplicateWorkouts } from "./history.ts";
import {
  beatsBodyweightSet,
  bodyweightPoints,
  e1rmPoints,
  liftPoints,
  loggedExercises,
} from "./lift-graph.ts";
import { recaps } from "./recap.ts";
import { DEFAULT_ROUTINE_LIST, slotExerciseDefinition, sortRoutines, type Routine } from "./routines.ts";
import type { BodyMetric, ExerciseEntry, LoggedSet, TimingConvention, Workout } from "./types.ts";
import { roundWeight } from "./weight.ts";

/** Earliest calendar month accepted in `/history/report?month=YYYY-MM`. */
export const MIN_REPORT_MONTH = "1970-01";

/** Minimum sessions in `prevMonth`'s comparison window for an exercise group to count as regular (R2-N1). */
export const REGULAR_EXERCISE_MIN_SESSIONS = 3;

const MONTH_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** True when `text` is a valid `YYYY-MM` calendar month string. */
export function isCalendarMonth(text: string): boolean {
  return MONTH_PATTERN.test(text);
}

/** Number of calendar days in a `YYYY-MM` month (handles leap years). */
export function daysInMonth(month: string): number {
  const match = MONTH_PATTERN.exec(month);
  if (!match) throw new Error(`Not a calendar month: ${month}`);
  const year = Number(match[1]);
  const monthNumber = Number(match[2]);
  return new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
}

/** Preceding calendar month (`2026-01` → `2025-12`). */
export function previousMonth(month: string): string {
  const match = MONTH_PATTERN.exec(month);
  if (!match) throw new Error(`Not a calendar month: ${month}`);
  const year = Number(match[1]);
  const monthNumber = Number(match[2]);
  if (monthNumber === 1) return `${String(year - 1).padStart(4, "0")}-12`;
  return `${String(year).padStart(4, "0")}-${String(monthNumber - 1).padStart(2, "0")}`;
}

/** Following calendar month (`2025-12` → `2026-01`). */
export function nextMonth(month: string): string {
  const match = MONTH_PATTERN.exec(month);
  if (!match) throw new Error(`Not a calendar month: ${month}`);
  const year = Number(match[1]);
  const monthNumber = Number(match[2]);
  if (monthNumber === 12) return `${String(year + 1).padStart(4, "0")}-01`;
  return `${String(year).padStart(4, "0")}-${String(monthNumber + 1).padStart(2, "0")}`;
}

export function monthStartDate(month: string): string {
  return `${month}-01`;
}

export function monthEndDate(month: string): string {
  return `${month}-${String(daysInMonth(month)).padStart(2, "0")}`;
}

/**
 * Resolves the target report month from URL input (`W4-18`). Missing,
 * malformed, out-of-bounds, or future months fall back cleanly to the current
 * Europe/Amsterdam month.
 */
export function parseReportMonth(raw: string | null | undefined, today: string): string {
  const currentMonth = today.slice(0, 7);
  if (typeof raw !== "string" || !isCalendarMonth(raw)) return currentMonth;
  if (raw < MIN_REPORT_MONTH || raw > currentMonth) return currentMonth;
  return raw;
}

/**
 * Selectable months from the earliest workout or body-metric entry (dated
 * `<= today`) through the current month, newest first. When `selectedMonth`
 * sits earlier than the earliest data, it is appended once so `<select>`
 * reflects the URL cleanly without generating unbounded empty options.
 */
export function availableReportMonths(
  workouts: readonly Pick<Workout, "started_at">[],
  bodyMetrics: readonly Pick<BodyMetric, "logged_date">[] | null,
  today: string,
  selectedMonth?: string,
): string[] {
  const currentMonth = today.slice(0, 7);
  let earliest = currentMonth;
  for (const workout of workouts) {
    const date = localDate(workout.started_at);
    if (date > today) continue;
    const m = date.slice(0, 7);
    if (m >= MIN_REPORT_MONTH && m < earliest) earliest = m;
  }
  if (bodyMetrics) {
    for (const metric of bodyMetrics) {
      if (metric.logged_date > today) continue;
      const m = metric.logged_date.slice(0, 7);
      if (m >= MIN_REPORT_MONTH && m < earliest) earliest = m;
    }
  }
  const months: string[] = [];
  for (let m = currentMonth; m >= earliest; m = previousMonth(m)) {
    months.push(m);
    if (m === MIN_REPORT_MONTH) break;
  }
  if (selectedMonth && isCalendarMonth(selectedMonth) && selectedMonth >= MIN_REPORT_MONTH && selectedMonth < earliest) {
    months.push(selectedMonth);
  }
  return months;
}

export interface ReportCountMetric {
  value: number;
  /** Preceding-month count comparison value; `null` when `prevMonth` has no workouts. */
  prev: number | null;
  /** `value - prev`; `null` when `prev` is `null`. */
  delta: number | null;
}

export interface ReportOverview {
  workouts: ReportCountMetric;
  activeDays: ReportCountMetric;
  workingSets: ReportCountMetric;
  prs: ReportCountMetric;
}

export type ImprovedLiftKind = "e1rm" | "bw_weighted_load" | "bw_weighted_reps" | "bw_reps" | "duration";

export interface ImprovedLift {
  exerciseId: string;
  label: string;
  kind: ImprovedLiftKind;
  /** Concise delta badge, e.g. `+2,5 kg e1RM`, `+2,5 kg`, `+2 reps`, `+5 s`, `+5 s/side`. */
  deltaText: string;
  /** Concise before → after summary, e.g. `24,2 → 26,7 kg e1RM`. */
  detailText: string;
}

export interface PrHighlight {
  workoutId: string;
  date: string;
  workoutTitle: string;
  exerciseId: string;
  exerciseLabel: string;
  setText: string;
}

export interface RegularExerciseDrop {
  /** Canonical transitive-group root ID. */
  key: string;
  label: string;
  currentCount: number;
  prevCount: number;
  absent: boolean;
  /** Directly logged exercise ID for linking to `/progress/lift?exercise=<id>`, or `null` if none. */
  linkExerciseId: string | null;
}

export interface BodyMetricMonthlySummary {
  /** Monthly mean rounded to 1 decimal (`roundWeight`). */
  mean: number;
  count: number;
  /** Full preceding month's rounded mean, or `null` when it had no readings. */
  prevMean: number | null;
  prevCount: number;
  /** `roundWeight(mean - prevMean)` when both months have >= 1 reading, else `null`. */
  delta: number | null;
}

export interface MonthlyBodyMetrics {
  weight: BodyMetricMonthlySummary | null;
  waist: BodyMetricMonthlySummary | null;
}

export interface MonthlyReport {
  month: string;
  prevMonth: string;
  today: string;
  inProgress: boolean;
  monthStart: string;
  monthEnd: string;
  prevCountStart: string;
  prevCountEnd: string;
  prevFullStart: string;
  prevFullEnd: string;
  hasPrevWorkouts: boolean;
  overview: ReportOverview;
  /** Number of record-eligible exercises with comparable working sets in both `month` and full `prevMonth`. */
  comparedLiftCount: number;
  improvedLifts: ImprovedLift[];
  prHighlights: PrHighlight[];
  /** Number of exercise groups with >= 3 sessions in `prevMonth`'s count comparison window. */
  regularGroupCount: number;
  regularDrops: RegularExerciseDrop[];
  /** `null` when body metrics could not be loaded (isolated from workouts). */
  bodyMetrics: MonthlyBodyMetrics | null;
}

function makeCountMetric(value: number, prev: number | null): ReportCountMetric {
  return {
    value,
    prev,
    delta: prev === null ? null : value - prev,
  };
}

function countMetricsFor(
  workouts: readonly Workout[],
  recapById: ReadonlyMap<string, { working_sets: number; prs: ReadonlySet<LoggedSet> }>,
): { workouts: number; activeDays: number; workingSets: number; prs: number } {
  const days = new Set<string>();
  let workingSets = 0;
  let prs = 0;
  for (const workout of workouts) {
    days.add(localDate(workout.started_at));
    const recap = recapById.get(workout.id);
    if (recap) {
      workingSets += recap.working_sets;
      prs += recap.prs.size;
    }
  }
  return {
    workouts: workouts.length,
    activeDays: days.size,
    workingSets,
    prs,
  };
}

function formatPrSet(entry: ExerciseEntry, set: LoggedSet): string {
  if (entry.metric_type === "duration") {
    const unit = entry.timing === "per_side" ? "s/side" : "s";
    return `${set.duration_sec ?? "–"} ${unit}`;
  }
  if (set.weight_kg === null) return formatSet(entry.metric_type, set);
  return `${formatLoadWithUnit(entry.metric_type, set.weight_kg)} × ${set.reps ?? "–"}`;
}

function valuedEntriesFor(workouts: readonly Workout[], exerciseId: string): ExerciseEntry[] {
  const entries: ExerciseEntry[] = [];
  for (const workout of workouts) {
    for (const entry of workout.exercises) {
      if (entry.exercise_id !== exerciseId) continue;
      if (entry.sets.some((set) => !set.is_warmup && (set.duration_sec ?? set.reps) !== null)) {
        entries.push(entry);
      }
    }
  }
  return entries;
}

function uniformTiming(entries: readonly ExerciseEntry[]): TimingConvention | null {
  const [first] = entries;
  if (!first || first.metric_type !== "duration") return null;
  return entries.every((entry) => entry.metric_type === "duration" && entry.timing === first.timing)
    ? first.timing
    : null;
}

function compareImprovedLifts(
  workoutsAsOf: readonly Workout[],
  monthWorkouts: readonly Workout[],
  prevFullWorkouts: readonly Workout[],
): { comparedLiftCount: number; improvedLifts: ImprovedLift[] } {
  if (monthWorkouts.length === 0 || prevFullWorkouts.length === 0) {
    return { comparedLiftCount: 0, improvedLifts: [] };
  }

  const inMonth = new Set<string>();
  for (const workout of monthWorkouts) {
    for (const entry of workout.exercises) {
      if (countsTowardRecords(entry.exercise_id)) inMonth.add(entry.exercise_id);
    }
  }
  const inBoth = new Set<string>();
  for (const workout of prevFullWorkouts) {
    for (const entry of workout.exercises) {
      if (inMonth.has(entry.exercise_id)) inBoth.add(entry.exercise_id);
    }
  }
  if (inBoth.size === 0) return { comparedLiftCount: 0, improvedLifts: [] };

  const definitions = new Map(loggedExercises(workoutsAsOf).map((entry) => [entry.id, entry]));
  let comparedLiftCount = 0;
  const improvedLifts: ImprovedLift[] = [];

  for (const id of inBoth) {
    const def = definitions.get(id);
    if (!def) continue;
    const nowEntries = valuedEntriesFor(monthWorkouts, id);
    const prevEntries = valuedEntriesFor(prevFullWorkouts, id);
    if (nowEntries.length === 0 || prevEntries.length === 0) continue;

    const allEntries = [...prevEntries, ...nowEntries];
    if (allEntries.some((entry) => entry.metric_type !== def.metric_type)) continue;

    if (def.metric_type === "weight_reps") {
      const nowPoints = e1rmPoints(monthWorkouts, id);
      const prevPoints = e1rmPoints(prevFullWorkouts, id);
      if (nowPoints.length === 0 || prevPoints.length === 0) continue;
      comparedLiftCount++;
      const bestNow = nowPoints.reduce((top, point) => (point.e1rm > top.e1rm ? point : top));
      const bestPrev = prevPoints.reduce((top, point) => (point.e1rm > top.e1rm ? point : top));
      const nowRounded = roundWeight(bestNow.e1rm);
      const prevRounded = roundWeight(bestPrev.e1rm);
      const delta = roundWeight(nowRounded - prevRounded);
      if (bestNow.e1rm > bestPrev.e1rm && delta > 0) {
        improvedLifts.push({
          exerciseId: id,
          label: def.label,
          kind: "e1rm",
          deltaText: `+${formatDecimal(delta)} kg e1RM`,
          detailText: `${formatDecimal(prevRounded)} → ${formatDecimal(nowRounded)} kg e1RM`,
        });
      }
      continue;
    }

    if (def.metric_type === "bw_plus") {
      const nowWeighted = bodyweightPoints(monthWorkouts, id, "weighted");
      const prevWeighted = bodyweightPoints(prevFullWorkouts, id, "weighted");
      if (nowWeighted.length > 0 && prevWeighted.length > 0) {
        comparedLiftCount++;
        const bestNow = nowWeighted.reduce((top, point) => (beatsBodyweightSet(point, top) ? point : top));
        const bestPrev = prevWeighted.reduce((top, point) => (beatsBodyweightSet(point, top) ? point : top));
        if (beatsBodyweightSet(bestNow, bestPrev)) {
          const prevLabel = `${formatLoadWithUnit("bw_plus", bestPrev.weight_kg)} × ${bestPrev.reps}`;
          const nowLabel = `${formatLoadWithUnit("bw_plus", bestNow.weight_kg)} × ${bestNow.reps}`;
          if (bestNow.weight_kg > bestPrev.weight_kg) {
            const loadDiff = toHundredths(bestNow.weight_kg - bestPrev.weight_kg);
            improvedLifts.push({
              exerciseId: id,
              label: def.label,
              kind: "bw_weighted_load",
              deltaText: `+${formatDecimal(loadDiff)} kg`,
              detailText: `${prevLabel} → ${nowLabel}`,
            });
          } else {
            const repDiff = bestNow.reps - bestPrev.reps;
            improvedLifts.push({
              exerciseId: id,
              label: def.label,
              kind: "bw_weighted_reps",
              deltaText: `+${repDiff} ${repDiff === 1 ? "rep" : "reps"}`,
              detailText: `${prevLabel} → ${nowLabel}`,
            });
          }
        }
        continue;
      }

      const nowBw = bodyweightPoints(monthWorkouts, id, "bw");
      const prevBw = bodyweightPoints(prevFullWorkouts, id, "bw");
      if (nowBw.length > 0 && prevBw.length > 0) {
        comparedLiftCount++;
        const bestNow = nowBw.reduce((top, point) => (beatsBodyweightSet(point, top) ? point : top));
        const bestPrev = prevBw.reduce((top, point) => (beatsBodyweightSet(point, top) ? point : top));
        if (beatsBodyweightSet(bestNow, bestPrev)) {
          const repDiff = bestNow.reps - bestPrev.reps;
          improvedLifts.push({
            exerciseId: id,
            label: def.label,
            kind: "bw_reps",
            deltaText: `+${repDiff} ${repDiff === 1 ? "rep" : "reps"}`,
            detailText: `BW × ${bestPrev.reps} → BW × ${bestNow.reps}`,
          });
        }
      }
      continue;
    }

    if (def.metric_type === "duration") {
      const timing = uniformTiming(allEntries);
      if (timing === null) continue;
      const nowPoints = liftPoints(monthWorkouts, id, "none");
      const prevPoints = liftPoints(prevFullWorkouts, id, "none");
      if (nowPoints.length === 0 || prevPoints.length === 0) continue;
      comparedLiftCount++;
      const bestNow = nowPoints.reduce((top, point) => Math.max(top, point.best), 0);
      const bestPrev = prevPoints.reduce((top, point) => Math.max(top, point.best), 0);
      if (bestNow > bestPrev) {
        const unit = timing === "per_side" ? "s/side" : "s";
        improvedLifts.push({
          exerciseId: id,
          label: def.label,
          kind: "duration",
          deltaText: `+${bestNow - bestPrev} ${unit}`,
          detailText: `${bestPrev} → ${bestNow} ${unit}`,
        });
      }
    }
  }

  improvedLifts.sort((a, b) => a.label.localeCompare(b.label, "en") || (a.exerciseId < b.exerciseId ? -1 : 1));
  return { comparedLiftCount, improvedLifts };
}

interface SlotGroupIndex {
  rootOf(exerciseId: string): string;
  membersOf(root: string): string[];
  choiceLabelOf(root: string): string | null;
  templateLabelOf(exerciseId: string): string | undefined;
}

/**
 * Partitions exercises into one unambiguous group per exercise by transitive
 * closure over all slots of all current routines (R1-6, ADR-015). Any two
 * exercise IDs that share a slot in any current routine merge into one group.
 */
function buildSlotGroups(routines: readonly Routine[]): SlotGroupIndex {
  const parent = new Map<string, string>();
  const templateLabels = new Map<string, string>();
  const multiVariantSlots: { firstId: string; choiceLabel: string }[] = [];

  function find(id: string): string {
    const p = parent.get(id);
    if (p === undefined) return id;
    if (p === id) return id;
    const root = find(p);
    parent.set(id, root);
    return root;
  }

  function union(a: string, b: string): void {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA === rootB) return;
    // Deterministic root: lexicographically smaller ID wins.
    if (rootA < rootB) parent.set(rootB, rootA);
    else parent.set(rootA, rootB);
  }

  for (const routine of sortRoutines(routines)) {
    for (const slot of routine.slots) {
      for (const id of slot.exercise_ids) {
        if (!parent.has(id)) parent.set(id, id);
        if (!templateLabels.has(id)) {
          const def = slotExerciseDefinition(slot, id);
          if (def) templateLabels.set(id, def.label);
        }
      }
      for (let i = 1; i < slot.exercise_ids.length; i++) {
        union(slot.exercise_ids[0], slot.exercise_ids[i]);
      }
      if (slot.exercise_ids.length > 1) {
        const trimmed = slot.choice?.label.trim() ?? "";
        if (trimmed !== "") {
          multiVariantSlots.push({ firstId: slot.exercise_ids[0], choiceLabel: trimmed });
        }
      }
    }
  }

  const membersByRoot = new Map<string, string[]>();
  for (const id of parent.keys()) {
    const root = find(id);
    const list = membersByRoot.get(root);
    if (list) list.push(id);
    else membersByRoot.set(root, [id]);
  }
  for (const members of membersByRoot.values()) members.sort();

  const choiceLabelsByRoot = new Map<string, Set<string>>();
  for (const { firstId, choiceLabel } of multiVariantSlots) {
    const root = find(firstId);
    let set = choiceLabelsByRoot.get(root);
    if (!set) choiceLabelsByRoot.set(root, (set = new Set()));
    set.add(choiceLabel);
  }

  return {
    rootOf(exerciseId: string): string {
      return parent.has(exerciseId) ? find(exerciseId) : exerciseId;
    },
    membersOf(root: string): string[] {
      return membersByRoot.get(root) ?? [root];
    },
    choiceLabelOf(root: string): string | null {
      const labels = choiceLabelsByRoot.get(root);
      if (!labels || labels.size !== 1) return null;
      return [...labels][0];
    },
    templateLabelOf(exerciseId: string): string | undefined {
      return templateLabels.get(exerciseId);
    },
  };
}

function computeRegularDrops(
  workoutsAsOf: readonly Workout[],
  monthWorkouts: readonly Workout[],
  prevCountWorkouts: readonly Workout[],
  hasPrevWorkouts: boolean,
  routines: readonly Routine[],
): { regularGroupCount: number; regularDrops: RegularExerciseDrop[] } {
  if (!hasPrevWorkouts) return { regularGroupCount: 0, regularDrops: [] };

  const groups = buildSlotGroups(routines);

  // Latest logged display label per exercise_id up to cutoffDate, plus directly
  // logged exercise counts for clean History deep-link targets, and substitute
  // label counts so a deleted custom exercise only ever referenced via
  // `substitute_for` falls back to its most-logged substitute's label (R1-N3).
  const latestLoggedLabel = new Map<string, string>();
  const directLoggedCountAsOf = new Map<string, number>();
  const canonicalCountAsOf = new Map<string, number>();
  const substituteLabelCounts = new Map<string, Map<string, number>>();
  for (const workout of workoutsAsOf) {
    const directInWorkout = new Set<string>();
    const canonicalInWorkout = new Set<string>();
    const substituteLabelsInWorkout = new Map<string, Set<string>>();
    for (const entry of workout.exercises) {
      latestLoggedLabel.set(entry.exercise_id, entry.label);
      directInWorkout.add(entry.exercise_id);
      if (entry.sets.some((set) => !set.is_warmup)) {
        canonicalInWorkout.add(entry.substitute_for ?? entry.exercise_id);
        if (entry.substitute_for) {
          const subLabel = exerciseLabel(entry.exercise_id, entry.label);
          let set = substituteLabelsInWorkout.get(entry.substitute_for);
          if (!set) substituteLabelsInWorkout.set(entry.substitute_for, (set = new Set()));
          set.add(subLabel);
        }
      }
    }
    for (const id of directInWorkout) {
      directLoggedCountAsOf.set(id, (directLoggedCountAsOf.get(id) ?? 0) + 1);
    }
    for (const id of canonicalInWorkout) {
      canonicalCountAsOf.set(id, (canonicalCountAsOf.get(id) ?? 0) + 1);
    }
    for (const [canonicalId, labels] of substituteLabelsInWorkout) {
      let counts = substituteLabelCounts.get(canonicalId);
      if (!counts) substituteLabelCounts.set(canonicalId, (counts = new Map()));
      for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1);
    }
  }

  function countGroups(workouts: readonly Workout[]): {
    groupCounts: Map<string, number>;
    memberCanonicalCounts: Map<string, number>;
    memberDirectCounts: Map<string, number>;
  } {
    const groupCounts = new Map<string, number>();
    const memberCanonicalCounts = new Map<string, number>();
    const memberDirectCounts = new Map<string, number>();
    for (const workout of workouts) {
      const seenGroups = new Set<string>();
      const seenCanonical = new Set<string>();
      const seenDirect = new Set<string>();
      for (const entry of workout.exercises) {
        if (!entry.sets.some((set) => !set.is_warmup)) continue;
        const canonicalId = entry.substitute_for ?? entry.exercise_id;
        seenCanonical.add(canonicalId);
        seenDirect.add(entry.exercise_id);
        seenGroups.add(groups.rootOf(canonicalId));
      }
      for (const root of seenGroups) groupCounts.set(root, (groupCounts.get(root) ?? 0) + 1);
      for (const id of seenCanonical) memberCanonicalCounts.set(id, (memberCanonicalCounts.get(id) ?? 0) + 1);
      for (const id of seenDirect) memberDirectCounts.set(id, (memberDirectCounts.get(id) ?? 0) + 1);
    }
    return { groupCounts, memberCanonicalCounts, memberDirectCounts };
  }

  const prevStats = countGroups(prevCountWorkouts);
  const currStats = countGroups(monthWorkouts);

  const mostLoggedSubstituteLabel = (id: string): string | undefined => {
    const counts = substituteLabelCounts.get(id);
    if (!counts || counts.size === 0) return undefined;
    let bestLabel: string | undefined;
    let bestCount = -1;
    for (const [label, count] of counts) {
      if (count > bestCount || (count === bestCount && bestLabel !== undefined && label.localeCompare(bestLabel, "en") < 0)) {
        bestLabel = label;
        bestCount = count;
      }
    }
    return bestLabel;
  };

  const labelForId = (id: string): string =>
    exerciseLabel(id, groups.templateLabelOf(id) ?? latestLoggedLabel.get(id) ?? mostLoggedSubstituteLabel(id) ?? id);

  let regularGroupCount = 0;
  const regularDrops: RegularExerciseDrop[] = [];

  for (const [root, prevCount] of prevStats.groupCounts.entries()) {
    if (prevCount < REGULAR_EXERCISE_MIN_SESSIONS) continue;
    regularGroupCount++;
    const currentCount = currStats.groupCounts.get(root) ?? 0;
    if (currentCount !== 0 && currentCount * 2 > prevCount) continue;

    const members = groups.membersOf(root);
    let label: string;
    if (members.length === 1) {
      label = labelForId(members[0]);
    } else {
      const uniqueChoice = groups.choiceLabelOf(root);
      if (uniqueChoice) {
        label = uniqueChoice;
      } else {
        const sortedMembers = [...members].sort((a, b) => {
          const windowA = (prevStats.memberCanonicalCounts.get(a) ?? 0) + (currStats.memberCanonicalCounts.get(a) ?? 0);
          const windowB = (prevStats.memberCanonicalCounts.get(b) ?? 0) + (currStats.memberCanonicalCounts.get(b) ?? 0);
          if (windowB !== windowA) return windowB - windowA;
          const allA = canonicalCountAsOf.get(a) ?? 0;
          const allB = canonicalCountAsOf.get(b) ?? 0;
          if (allB !== allA) return allB - allA;
          return labelForId(a).localeCompare(labelForId(b), "en") || (a < b ? -1 : 1);
        });
        label = labelForId(sortedMembers[0]);
      }
    }

    const linkCandidates = members
      .filter((id) => (directLoggedCountAsOf.get(id) ?? 0) > 0)
      .sort((a, b) => {
        const prevA = prevStats.memberDirectCounts.get(a) ?? 0;
        const prevB = prevStats.memberDirectCounts.get(b) ?? 0;
        if (prevB !== prevA) return prevB - prevA;
        const currA = currStats.memberDirectCounts.get(a) ?? 0;
        const currB = currStats.memberDirectCounts.get(b) ?? 0;
        if (currB !== currA) return currB - currA;
        const allA = directLoggedCountAsOf.get(a) ?? 0;
        const allB = directLoggedCountAsOf.get(b) ?? 0;
        if (allB !== allA) return allB - allA;
        return labelForId(a).localeCompare(labelForId(b), "en") || (a < b ? -1 : 1);
      });

    regularDrops.push({
      key: root,
      label,
      currentCount,
      prevCount,
      absent: currentCount === 0,
      linkExerciseId: linkCandidates[0] ?? null,
    });
  }

  regularDrops.sort((a, b) => {
    if (a.absent !== b.absent) return a.absent ? -1 : 1;
    const dropA = a.prevCount - a.currentCount;
    const dropB = b.prevCount - b.currentCount;
    if (dropB !== dropA) return dropB - dropA;
    return a.label.localeCompare(b.label, "en") || (a.key < b.key ? -1 : 1);
  });

  return { regularGroupCount, regularDrops };
}

function summarizeBodyMetricValues(
  currentValues: readonly number[],
  prevValues: readonly number[],
): BodyMetricMonthlySummary | null {
  if (currentValues.length === 0) return null;
  const mean = roundWeight(currentValues.reduce((sum, v) => sum + v, 0) / currentValues.length);
  const prevMean =
    prevValues.length > 0
      ? roundWeight(prevValues.reduce((sum, v) => sum + v, 0) / prevValues.length)
      : null;
  const delta = prevMean !== null ? roundWeight(mean - prevMean) : null;
  return {
    mean,
    count: currentValues.length,
    prevMean,
    prevCount: prevValues.length,
    delta,
  };
}

function computeMonthlyBodyMetrics(
  bodyMetrics: readonly BodyMetric[] | null,
  monthStart: string,
  monthEnd: string,
  prevFullStart: string,
  prevFullEnd: string,
  cutoffDate: string,
): MonthlyBodyMetrics | null {
  if (bodyMetrics === null) return null;

  // Deduplicate by logged_date (last wins only if caller passes duplicates; DB PK is unique).
  const byDate = new Map<string, BodyMetric>();
  for (const row of bodyMetrics) {
    if (row.logged_date <= cutoffDate) byDate.set(row.logged_date, row);
  }

  const currWeights: number[] = [];
  const prevWeights: number[] = [];
  const currWaists: number[] = [];
  const prevWaists: number[] = [];

  for (const row of byDate.values()) {
    if (row.logged_date >= monthStart && row.logged_date <= monthEnd) {
      if (row.weight_kg !== null) currWeights.push(row.weight_kg);
      if (row.waist_cm !== null) currWaists.push(row.waist_cm);
    } else if (row.logged_date >= prevFullStart && row.logged_date <= prevFullEnd) {
      if (row.weight_kg !== null) prevWeights.push(row.weight_kg);
      if (row.waist_cm !== null) prevWaists.push(row.waist_cm);
    }
  }

  return {
    weight: summarizeBodyMetricValues(currWeights, prevWeights),
    waist: summarizeBodyMetricValues(currWaists, prevWaists),
  };
}

/**
 * Builds the on-demand monthly training report for `month` (`YYYY-MM`,
 * Europe/Amsterdam) as of `now` (W4-17, Decision 7A, R1-6, R2-N1, ADR-015).
 *
 * Strictly filters out workouts and body metrics dated after `monthEnd`
 * (`today` when `month` is in progress) so past reports never change from
 * later training or weigh-ins.
 */
export function buildMonthlyReport(
  workouts: readonly Workout[],
  bodyMetrics: readonly BodyMetric[] | null,
  routines: readonly Routine[] = DEFAULT_ROUTINE_LIST,
  month: string | null | undefined,
  now: Date,
): MonthlyReport {
  const today = localDate(now);
  const targetMonth = parseReportMonth(month, today);
  const currentMonth = today.slice(0, 7);
  const inProgress = targetMonth === currentMonth;

  const monthStart = monthStartDate(targetMonth);
  const monthEnd = inProgress ? today : monthEndDate(targetMonth);
  const cutoffDate = monthEnd;

  const prev = previousMonth(targetMonth);
  const prevFullStart = monthStartDate(prev);
  const prevFullEnd = monthEndDate(prev);
  const prevCountStart = prevFullStart;
  const prevCountEnd = inProgress
    ? `${prev}-${String(Math.min(Number(today.slice(8, 10)), daysInMonth(prev))).padStart(2, "0")}`
    : prevFullEnd;

  const workoutsAsOf = deduplicateWorkouts(workouts).filter(
    (workout) => localDate(workout.started_at) <= cutoffDate,
  );

  const monthWorkouts = workoutsAsOf.filter((workout) => {
    const date = localDate(workout.started_at);
    return date >= monthStart && date <= monthEnd;
  });
  const prevFullWorkouts = workoutsAsOf.filter((workout) => {
    const date = localDate(workout.started_at);
    return date >= prevFullStart && date <= prevFullEnd;
  });
  const prevCountWorkouts = prevFullWorkouts.filter(
    (workout) => localDate(workout.started_at) <= prevCountEnd,
  );
  const hasPrevWorkouts = prevFullWorkouts.length > 0;

  // Score PRs over every workout up to `cutoffDate` so earlier months feed PRs
  // and results agree 100% with History and Home's SavedBanner.
  const recapById = recaps(workoutsAsOf);
  const currentCounts = countMetricsFor(monthWorkouts, recapById);
  const prevCounts = hasPrevWorkouts ? countMetricsFor(prevCountWorkouts, recapById) : null;

  const overview: ReportOverview = {
    workouts: makeCountMetric(currentCounts.workouts, prevCounts?.workouts ?? null),
    activeDays: makeCountMetric(currentCounts.activeDays, prevCounts?.activeDays ?? null),
    workingSets: makeCountMetric(currentCounts.workingSets, prevCounts?.workingSets ?? null),
    prs: makeCountMetric(currentCounts.prs, prevCounts?.prs ?? null),
  };

  const prHighlights: PrHighlight[] = [];
  for (let i = monthWorkouts.length - 1; i >= 0; i--) {
    const workout = monthWorkouts[i];
    const prs = recapById.get(workout.id)?.prs;
    if (!prs || prs.size === 0) continue;
    const date = localDate(workout.started_at);
    for (const entry of workout.exercises) {
      const label = exerciseLabel(entry.exercise_id, entry.label);
      for (const set of entry.sets) {
        if (!prs.has(set)) continue;
        prHighlights.push({
          workoutId: workout.id,
          date,
          workoutTitle: workout.title,
          exerciseId: entry.exercise_id,
          exerciseLabel: label,
          setText: formatPrSet(entry, set),
        });
      }
    }
  }

  const { comparedLiftCount, improvedLifts } = compareImprovedLifts(
    workoutsAsOf,
    monthWorkouts,
    prevFullWorkouts,
  );

  const { regularGroupCount, regularDrops } = computeRegularDrops(
    workoutsAsOf,
    monthWorkouts,
    prevCountWorkouts,
    hasPrevWorkouts,
    routines,
  );

  const monthlyBodyMetrics = computeMonthlyBodyMetrics(
    bodyMetrics,
    monthStart,
    monthEnd,
    prevFullStart,
    prevFullEnd,
    cutoffDate,
  );

  return {
    month: targetMonth,
    prevMonth: prev,
    today,
    inProgress,
    monthStart,
    monthEnd,
    prevCountStart,
    prevCountEnd,
    prevFullStart,
    prevFullEnd,
    hasPrevWorkouts,
    overview,
    comparedLiftCount,
    improvedLifts,
    prHighlights,
    regularGroupCount,
    regularDrops,
    bodyMetrics: monthlyBodyMetrics,
  };
}

export interface ReportRow {
  id: string;
  label: string;
  change: string | null;
  below: string;
  prs: PrHighlight[];
}

/**
 * One row per lift for the Monthly report (4a, ADR-015): improved lifts first
 * (keeping `improvedLifts` order), then lifts with only PRs sorted by label.
 * Each lift's PRs keep `prHighlights` order (newest first), so the row PR
 * counts always add up to `report.overview.prs.value`.
 */
export function liftRows(report: MonthlyReport): ReportRow[] {
  const prsFor = (id: string) => report.prHighlights.filter((pr) => pr.exerciseId === id);
  const improved = report.improvedLifts.map(
    (lift): ReportRow => ({
      id: lift.exerciseId,
      label: lift.label,
      change: lift.deltaText,
      below: lift.detailText,
      prs: prsFor(lift.exerciseId),
    }),
  );
  const seen = new Set(improved.map((row) => row.id));
  const prOnlyIds: string[] = [];
  for (const pr of report.prHighlights) {
    if (!seen.has(pr.exerciseId)) {
      seen.add(pr.exerciseId);
      prOnlyIds.push(pr.exerciseId);
    }
  }
  const prOnly = prOnlyIds
    .map((id): ReportRow => {
      const prs = prsFor(id);
      return {
        id,
        label: prs[0].exerciseLabel,
        change: null,
        below: prs[0].setText,
        prs,
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label, "en") || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return [...improved, ...prOnly];
}
