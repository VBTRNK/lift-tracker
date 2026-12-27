// Stored routine template reads and concurrency-safe writes (#33, W4-5, W4-6).
// Free of Next.js imports so unit tests drive every branch with an in-memory
// store and local-stack tests drive the real PostgREST queries (ADR-011).

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  DEFAULT_ROUTINES,
  DEFAULT_ROUTINE_LIST,
  isDefaultRoutineKey,
  sortRoutines,
  type Routine,
  type RoutineSlot,
} from "../domain/routines.ts";
import { diffWorkoutAgainstTemplate } from "../domain/template-diff.ts";
import type { HomeWorkoutSummary, RoutineKey } from "../domain/types.ts";
import { isValidRoutineKey } from "../domain/validate.ts";
import {
  compareRoutines,
  MAX_ROUTINE_POSITION,
  MAX_ROUTINE_TEMPLATES,
  normalizeRoutine,
  validateRoutine,
} from "../domain/validate-routine.ts";
import { insertOutcome } from "./finish.ts";

export const ROUTINE_TEMPLATE_COLUMNS = "routine_key, title, position, in_rotation, slots, revision";

export interface StoredRoutineRow {
  routine_key: string;
  title: string;
  position: number;
  in_rotation: boolean;
  slots: unknown;
  revision: number;
}

export type RoutineReadItem =
  | { status: "ok"; routine: Routine; revision: number }
  | { status: "invalid"; key: string; title: string; position: number; inRotation: boolean; revision: number };

export type RoutinesRead =
  | { status: "ok"; items: RoutineReadItem[]; seeded: boolean }
  /** `routine_templates` is not live yet (ADR-004, R1-1): falls back to A & B defaults. */
  | { status: "unsupported"; routines: readonly Routine[]; revisions: Readonly<Record<string, number>> }
  | { status: "error" };

/**
 * PostgREST returns `PGRST205` (HTTP 404, table absent from schema cache) and
 * direct Postgres returns `42P01` (undefined table) before the migration runs
 * (ADR-004, R1-1).
 */
export function isMissingRoutineTableError(error: { code?: string } | null | undefined): boolean {
  const code = error?.code ?? "";
  return code === "PGRST205" || code === "42P01";
}

function itemOrder(item: RoutineReadItem): { position: number; key: string } {
  return item.status === "ok"
    ? { position: item.routine.position, key: item.routine.key }
    : { position: item.position, key: item.key };
}

function sortReadItems(items: readonly RoutineReadItem[]): RoutineReadItem[] {
  return [...items].sort((a, b) => {
    const x = itemOrder(a);
    const y = itemOrder(b);
    return x.position - y.position || (x.key < y.key ? -1 : x.key > y.key ? 1 : 0);
  });
}

/** Validates one stored row independently so one bad row never blocks the others (R2-N3). */
export function parseStoredRoutineRow(row: StoredRoutineRow): RoutineReadItem {
  const candidate = {
    key: row.routine_key,
    title: row.title,
    position: row.position,
    in_rotation: row.in_rotation,
    slots: row.slots,
  };
  const validRev = typeof row.revision === "number" && Number.isInteger(row.revision) && row.revision >= 1;
  if (validRev && validateRoutine(candidate).length === 0) {
    return {
      status: "ok",
      routine: normalizeRoutine(candidate as Routine),
      revision: row.revision,
    };
  }
  const key = typeof row.routine_key === "string" ? row.routine_key : "";
  const title = typeof row.title === "string" && row.title.trim() !== "" ? row.title.trim() : key || "Routine";
  const position =
    typeof row.position === "number" && Number.isInteger(row.position) && row.position >= 0
      ? row.position
      : MAX_ROUTINE_POSITION;
  const inRotation = typeof row.in_rotation === "boolean" ? row.in_rotation : true;
  const revision = validRev ? row.revision : 1;
  return { status: "invalid", key, title, position, inRotation, revision };
}

/**
 * Reads all stored routine templates for the signed-in owner. Zero stored rows
 * return `[DEFAULT_ROUTINES.A, DEFAULT_ROUTINES.B]` at revision `0` (zero
 * backfill); a missing table (`PGRST205` / `42P01`) returns `unsupported`;
 * every stored row is validated independently (R1-1, R2-N3).
 */
export async function loadRoutines(supabase: SupabaseClient): Promise<RoutinesRead> {
  const { data, error } = await supabase
    .schema("lift_tracker")
    .from("routine_templates")
    .select(ROUTINE_TEMPLATE_COLUMNS)
    .order("position", { ascending: true })
    .order("routine_key", { ascending: true });

  if (error) {
    return isMissingRoutineTableError(error)
      ? { status: "unsupported", routines: DEFAULT_ROUTINE_LIST, revisions: { A: 0, B: 0 } }
      : { status: "error" };
  }
  if (!Array.isArray(data)) return { status: "error" };
  if (data.length === 0) {
    return {
      status: "ok",
      seeded: false,
      items: DEFAULT_ROUTINE_LIST.map((routine) => ({ status: "ok", routine, revision: 0 })),
    };
  }
  return {
    status: "ok",
    seeded: true,
    items: sortReadItems((data as unknown as StoredRoutineRow[]).map(parseStoredRoutineRow)),
  };
}

/**
 * Best-effort routine list for `/workout`, `/progress`, `/history/report` and
 * `/history/edit` (R1-1, R2-N3, R2-N4): keeps all valid stored routines, falls
 * back to `DEFAULT_ROUTINES` on `unsupported` / `error` (or for an `invalid`
 * `A`/`B` row), and skips any invalid custom row.
 */
export function usableRoutines(read: RoutinesRead): Routine[] {
  if (read.status === "unsupported" || read.status === "error") {
    return [...DEFAULT_ROUTINE_LIST];
  }
  const result: Routine[] = [];
  for (const item of read.items) {
    if (item.status === "ok") {
      result.push(item.routine);
    } else if (isDefaultRoutineKey(item.key)) {
      result.push(DEFAULT_ROUTINES[item.key]);
    }
  }
  return sortRoutines(result);
}

/**
 * Best-effort routine read for `/workout`, `/history/report`, and
 * `/history/edit` (R1-1, R2-N3, R2-N4): never throws and always yields a usable
 * ordered list.
 */
export async function loadRoutinesBestEffort(supabase: SupabaseClient): Promise<Routine[]> {
  try {
    return usableRoutines(await loadRoutines(supabase));
  } catch {
    return [...DEFAULT_ROUTINE_LIST];
  }
}

/**
 * Extracts routine lists for `/` (Home, W4-7): isolates `error` and per-routine
 * `invalid` rows so Resume/Custom still work and `KeepOffline` skips writing
 * while any routine failed or is invalid.
 */
export function splitHomeRoutines(
  read: RoutinesRead,
):
  | {
      status: "ok";
      routines: Routine[];
      revisions: Record<string, number>;
      invalid: { key: string; title: string }[];
    }
  | { status: "error" } {
  if (read.status === "error") return { status: "error" };
  if (read.status === "unsupported") {
    return {
      status: "ok",
      routines: [...DEFAULT_ROUTINE_LIST],
      revisions: { ...read.revisions },
      invalid: [],
    };
  }
  const routines: Routine[] = [];
  const revisions: Record<string, number> = {};
  const invalid: { key: string; title: string }[] = [];
  for (const item of read.items) {
    if (item.status === "ok") {
      routines.push(item.routine);
      revisions[item.routine.key] = item.revision;
    } else {
      invalid.push({ key: item.key, title: item.title });
    }
  }
  return { status: "ok", routines: sortRoutines(routines), revisions, invalid };
}

/**
 * Extracts routines for Export (#37, W4-1): falls back to defaults on
 * `unsupported`, and fails closed on `error` or any invalid stored row so an
 * export is never silently partial.
 */
export function routinesForExport(read: RoutinesRead): { ok: true; routines: Routine[] } | { ok: false } {
  if (read.status === "unsupported") return { ok: true, routines: [...DEFAULT_ROUTINE_LIST] };
  if (read.status === "error") return { ok: false };
  const routines: Routine[] = [];
  for (const item of read.items) {
    if (item.status !== "ok") return { ok: false };
    routines.push(item.routine);
  }
  return { ok: true, routines: sortRoutines(routines) };
}

/** Serializable data for Home's inline post-workout template update prompt (#33, W4-9, W4-10). */
export interface TemplateUpdatePromptData {
  routineKey: RoutineKey;
  title: string;
  revision: number;
  summary: string[];
  previousTemplate: Routine;
  nextTemplate: Routine;
}

/**
 * Resolves the post-workout template update prompt for live `/` (W4-9, R1-1,
 * R1-3, Decision 8A as amended in Rev 4). Runs only when `?saved=<id>&rev=<n>`
 * names a finished preset whose routine read `ok` at the exact same revision `n`
 * and whose working structure added exercises or increased working sets.
 */
export function resolveTemplatePrompt(
  history: readonly HomeWorkoutSummary[],
  savedId: string,
  savedRev: number | null,
  routines: RoutinesRead,
): TemplateUpdatePromptData | null {
  if (savedId === "" || savedRev === null || routines.status !== "ok") return null;
  const workout = history.find((row) => row.id === savedId);
  if (!workout || workout.source !== "preset") return null;
  const item = routines.items.find(
    (one): one is Extract<RoutineReadItem, { status: "ok" }> =>
      one.status === "ok" && one.routine.key === workout.routine_key,
  );
  if (!item || item.revision !== savedRev) return null;
  const diff = diffWorkoutAgainstTemplate(workout, item.routine);
  if (!diff) return null;
  return {
    routineKey: item.routine.key,
    title: item.routine.title,
    revision: item.revision,
    summary: diff.summary,
    previousTemplate: item.routine,
    nextTemplate: diff.nextTemplate,
  };
}

// ---------------------------------------------------------------------------
// Store abstraction & concurrency-safe write logic

export interface RoutineInsertRow {
  routine_key: string;
  title: string;
  position: number;
  in_rotation: boolean;
  slots: readonly RoutineSlot[];
  revision: number;
}

export interface RoutineStore {
  /** Reads raw stored rows for the owner (no default synthesis). */
  list(): Promise<
    | { status: "ok"; rows: StoredRoutineRow[] }
    | { status: "unsupported" }
    | { status: "error" }
  >;
  /** Inserts one or more rows in a single atomic statement (no ON CONFLICT DO NOTHING). */
  insertMany(rows: readonly RoutineInsertRow[]): Promise<"inserted" | "duplicate" | "refused" | "error">;
  /** Conditional update over `(routine_key, revision)` raising `revision` by 1. */
  update(
    routineKey: string,
    expectedRevision: number,
    fields: Pick<RoutineInsertRow, "title" | "position" | "in_rotation" | "slots">,
  ): Promise<"updated" | "none" | "refused" | "error">;
  /** Conditional position-only update over `(routine_key, revision)` raising `revision` by 1. */
  updatePosition(
    routineKey: string,
    expectedRevision: number,
    position: number,
  ): Promise<"updated" | "none" | "refused" | "error">;
  /** Conditional delete over `(routine_key, revision)`. */
  remove(routineKey: string, expectedRevision: number): Promise<"deleted" | "none" | "error">;
}

function toInsertRow(routine: Routine): RoutineInsertRow {
  const clean = normalizeRoutine(routine);
  return {
    routine_key: clean.key,
    title: clean.title,
    position: clean.position,
    in_rotation: clean.in_rotation,
    slots: clean.slots,
    revision: 1,
  };
}

export function routineStore(supabase: SupabaseClient): RoutineStore {
  const table = () => supabase.schema("lift_tracker").from("routine_templates");
  return {
    async list() {
      const { data, error } = await table()
        .select(ROUTINE_TEMPLATE_COLUMNS)
        .order("position", { ascending: true })
        .order("routine_key", { ascending: true });
      if (error) return { status: isMissingRoutineTableError(error) ? "unsupported" : "error" };
      if (!Array.isArray(data)) return { status: "error" };
      return { status: "ok", rows: data as unknown as StoredRoutineRow[] };
    },
    async insertMany(rows) {
      const { error } = await table().insert(rows as unknown as Record<string, unknown>[]);
      return insertOutcome(error);
    },
    async update(routineKey, expectedRevision, fields) {
      const { data, error } = await table()
        .update({
          title: fields.title,
          position: fields.position,
          in_rotation: fields.in_rotation,
          slots: fields.slots,
          revision: expectedRevision + 1,
          updated_at: new Date().toISOString(),
        })
        .eq("routine_key", routineKey)
        .eq("revision", expectedRevision)
        .select("routine_key");
      if (error) return insertOutcome(error) === "refused" ? "refused" : "error";
      return Array.isArray(data) && data.length > 0 ? "updated" : "none";
    },
    async updatePosition(routineKey, expectedRevision, position) {
      const { data, error } = await table()
        .update({
          position,
          revision: expectedRevision + 1,
          updated_at: new Date().toISOString(),
        })
        .eq("routine_key", routineKey)
        .eq("revision", expectedRevision)
        .select("routine_key");
      if (error) return insertOutcome(error) === "refused" ? "refused" : "error";
      return Array.isArray(data) && data.length > 0 ? "updated" : "none";
    },
    async remove(routineKey, expectedRevision) {
      const { data, error } = await table()
        .delete()
        .eq("routine_key", routineKey)
        .eq("revision", expectedRevision)
        .select("routine_key");
      if (error) return "error";
      return Array.isArray(data) && data.length > 0 ? "deleted" : "none";
    },
  };
}

export type SaveRoutineResult =
  | { status: "saved"; revision: number }
  | { status: "changed" }
  | { status: "deleted" }
  | { status: "invalid"; problems: string[] }
  | { status: "error" };

export type DeleteRoutineResult =
  | { status: "deleted" }
  | { status: "last_routine" }
  | { status: "changed" }
  | { status: "invalid"; problems: string[] }
  | { status: "error" };

export interface ReorderItem {
  key: string;
  revision: number;
  position: number;
}

export type ReorderRoutinesResult =
  | { status: "saved"; revisions: Record<string, number> }
  | { status: "changed"; partial?: boolean }
  | { status: "invalid"; problems: string[] }
  | { status: "error"; partial?: boolean };

export type RestoreDefaultRoutinesResult =
  | { status: "restored" }
  | { status: "changed" }
  | { status: "invalid"; problems: string[] }
  | { status: "error" };

function matchStoredContent(row: StoredRoutineRow, target: Routine): SaveRoutineResult {
  const parsed = parseStoredRoutineRow(row);
  if (parsed.status === "ok" && compareRoutines(parsed.routine, target)) {
    return { status: "saved", revision: parsed.revision };
  }
  return { status: "changed" };
}

/**
 * Validates and saves one routine template with optimistic concurrency and
 * atomic first-write seeding that cannot resurrect deleted defaults (W4-5, W4-6).
 */
export async function saveRoutineWith(
  store: RoutineStore,
  routineKey: unknown,
  expectedRevision: unknown,
  input: unknown,
): Promise<SaveRoutineResult> {
  if (!isValidRoutineKey(routineKey)) {
    return { status: "invalid", problems: ["key: 1 to 64 letters, digits, hyphens or underscores"] };
  }
  if (typeof expectedRevision !== "number" || !Number.isInteger(expectedRevision) || expectedRevision < 0) {
    return { status: "invalid", problems: ["revision: a non-negative whole number"] };
  }
  const problems = validateRoutine(input);
  if (problems.length > 0) return { status: "invalid", problems };
  const target = normalizeRoutine(input as Routine);
  if (target.key !== routineKey) {
    return { status: "invalid", problems: ["key: does not match the routine being saved"] };
  }

  if (expectedRevision === 0) {
    const before = await store.list();
    if (before.status !== "ok") return { status: "error" };

    if (before.rows.length === 0) {
      // Single atomic multi-row INSERT: if another tab concurrently edited or
      // deleted A or B, a PK collision rolls back the entire statement so no
      // deleted default can ever be resurrected.
      const batch: RoutineInsertRow[] =
        routineKey === "A"
          ? [toInsertRow(target), toInsertRow(DEFAULT_ROUTINES.B)]
          : routineKey === "B"
            ? [toInsertRow(DEFAULT_ROUTINES.A), toInsertRow(target)]
            : [toInsertRow(DEFAULT_ROUTINES.A), toInsertRow(DEFAULT_ROUTINES.B), toInsertRow(target)];
      const inserted = await store.insertMany(batch);
      if (inserted === "inserted") return { status: "saved", revision: 1 };
      if (inserted === "refused") return { status: "invalid", problems: ["the database refused one of its values"] };
      if (inserted === "error") return { status: "error" };

      const after = await store.list();
      if (after.status !== "ok") return { status: "error" };
      const existing = after.rows.find((row) => row.routine_key === routineKey);
      if (existing) return matchStoredContent(existing, target);
      if (isDefaultRoutineKey(routineKey)) return { status: "deleted" };
      // New custom routine raced with another tab seeding A/B: insert it alone now.
      if (after.rows.length >= MAX_ROUTINE_TEMPLATES) {
        return { status: "invalid", problems: [`At most ${MAX_ROUTINE_TEMPLATES} routines.`] };
      }
      const solo = await store.insertMany([toInsertRow(target)]);
      if (solo === "inserted") return { status: "saved", revision: 1 };
      if (solo === "refused") return { status: "invalid", problems: ["the database refused one of its values"] };
      if (solo === "error") return { status: "error" };
      const afterSolo = await store.list();
      if (afterSolo.status !== "ok") return { status: "error" };
      const stored = afterSolo.rows.find((row) => row.routine_key === routineKey);
      return stored ? matchStoredContent(stored, target) : { status: "changed" };
    }

    // Table is already seeded (>= 1 row).
    const existing = before.rows.find((row) => row.routine_key === routineKey);
    if (existing) return matchStoredContent(existing, target);
    // A/B expected at rev 0 while other rows exist means that default was deleted elsewhere.
    if (isDefaultRoutineKey(routineKey)) return { status: "deleted" };
    if (before.rows.length >= MAX_ROUTINE_TEMPLATES) {
      return { status: "invalid", problems: [`At most ${MAX_ROUTINE_TEMPLATES} routines.`] };
    }
    const inserted = await store.insertMany([toInsertRow(target)]);
    if (inserted === "inserted") return { status: "saved", revision: 1 };
    if (inserted === "refused") return { status: "invalid", problems: ["the database refused one of its values"] };
    if (inserted === "error") return { status: "error" };
    const after = await store.list();
    if (after.status !== "ok") return { status: "error" };
    const stored = after.rows.find((row) => row.routine_key === routineKey);
    return stored ? matchStoredContent(stored, target) : { status: "changed" };
  }

  // Conditional update over an existing revision >= 1 (also handles Reset to default on invalid A/B).
  const updated = await store.update(routineKey, expectedRevision, {
    title: target.title,
    position: target.position,
    in_rotation: target.in_rotation,
    slots: target.slots,
  });
  if (updated === "updated") return { status: "saved", revision: expectedRevision + 1 };
  if (updated === "refused") return { status: "invalid", problems: ["the database refused one of its values"] };
  if (updated === "error") return { status: "error" };

  const after = await store.list();
  if (after.status !== "ok") return { status: "error" };
  const existing = after.rows.find((row) => row.routine_key === routineKey);
  if (!existing) return { status: "deleted" };
  return matchStoredContent(existing, target);
}

/**
 * Deletes one routine template, refusing to delete the last remaining template
 * so the table never drops back to 0 rows and resurrects defaults (W4-5, W4-6).
 * Past finished workouts with `routine_key` stay untouched.
 */
export async function deleteRoutineWith(
  store: RoutineStore,
  routineKey: unknown,
  expectedRevision: unknown,
): Promise<DeleteRoutineResult> {
  if (!isValidRoutineKey(routineKey)) {
    return { status: "invalid", problems: ["key: 1 to 64 letters, digits, hyphens or underscores"] };
  }
  if (typeof expectedRevision !== "number" || !Number.isInteger(expectedRevision) || expectedRevision < 0) {
    return { status: "invalid", problems: ["revision: a non-negative whole number"] };
  }

  const before = await store.list();
  if (before.status !== "ok") return { status: "error" };

  if (expectedRevision === 0) {
    if (!isDefaultRoutineKey(routineKey)) {
      return { status: "invalid", problems: ["routine: not an unseeded default"] };
    }
    if (before.rows.length === 0) {
      const survivor = routineKey === "A" ? DEFAULT_ROUTINES.B : DEFAULT_ROUTINES.A;
      const inserted = await store.insertMany([toInsertRow(survivor)]);
      if (inserted === "inserted") return { status: "deleted" };
      if (inserted === "duplicate") {
        const after = await store.list();
        if (after.status !== "ok") return { status: "error" };
        return after.rows.some((row) => row.routine_key === routineKey)
          ? { status: "changed" }
          : { status: "deleted" };
      }
      return { status: "error" };
    }
    return before.rows.some((row) => row.routine_key === routineKey)
      ? { status: "changed" }
      : { status: "deleted" };
  }

  const existing = before.rows.find((row) => row.routine_key === routineKey);
  if (!existing) {
    return before.rows.length === 0 ? { status: "changed" } : { status: "deleted" };
  }
  if (before.rows.length <= 1) return { status: "last_routine" };
  if (existing.revision !== expectedRevision) return { status: "changed" };

  const removed = await store.remove(routineKey, expectedRevision);
  if (removed === "deleted") return { status: "deleted" };
  if (removed === "error") return { status: "error" };

  const after = await store.list();
  if (after.status !== "ok") return { status: "error" };
  return after.rows.some((row) => row.routine_key === routineKey)
    ? { status: "changed" }
    : { status: "deleted" };
}

/**
 * Explicitly restores a deleted built-in default (`A` or `B`) under its
 * original key at the end of the owner's current order, leaving other routines
 * untouched (W4-5, S2a-R1-3). Separate from `saveRoutineWith(..., 0, ...)`,
 * which keeps returning `deleted` on a stale save against a seeded table.
 */
export async function restoreDefaultRoutineWith(
  store: RoutineStore,
  routineKey: unknown,
): Promise<SaveRoutineResult> {
  if (typeof routineKey !== "string" || !isDefaultRoutineKey(routineKey)) {
    return { status: "invalid", problems: ["key: expected Workout A or Workout B"] };
  }
  const before = await store.list();
  if (before.status !== "ok") return { status: "error" };
  if (before.rows.length === 0 || before.rows.some((row) => row.routine_key === routineKey)) {
    return { status: "changed" };
  }
  if (before.rows.length >= MAX_ROUTINE_TEMPLATES) {
    return { status: "invalid", problems: [`At most ${MAX_ROUTINE_TEMPLATES} routines.`] };
  }
  const nextPosition = Math.min(
    MAX_ROUTINE_POSITION,
    before.rows.reduce((max, row) => Math.max(max, row.position), -1) + 1,
  );
  const target: Routine = {
    ...DEFAULT_ROUTINES[routineKey],
    position: nextPosition,
    in_rotation: true,
  };
  const inserted = await store.insertMany([toInsertRow(target)]);
  if (inserted === "inserted") return { status: "saved", revision: 1 };
  if (inserted === "refused") return { status: "invalid", problems: ["the database refused one of its values"] };
  if (inserted === "error") return { status: "error" };

  const after = await store.list();
  if (after.status !== "ok") return { status: "error" };
  const existing = after.rows.find((row) => row.routine_key === routineKey);
  return existing ? matchStoredContent(existing, target) : { status: "changed" };
}

/**
 * In-app recovery when the owner's sole remaining stored row is a non-default
 * routine that fails `validateRoutine` (R2-N3): removes that single unreadable
 * row by revision so default Workout A and Workout B return without SQL.
 */
export async function restoreDefaultRoutinesWith(
  store: RoutineStore,
  expectedKey: unknown,
  expectedRevision: unknown,
): Promise<RestoreDefaultRoutinesResult> {
  if (!isValidRoutineKey(expectedKey) || isDefaultRoutineKey(expectedKey)) {
    return { status: "invalid", problems: ["key: expected a non-default routine key"] };
  }
  if (typeof expectedRevision !== "number" || !Number.isInteger(expectedRevision) || expectedRevision < 1) {
    return { status: "invalid", problems: ["revision: a positive whole number"] };
  }
  const before = await store.list();
  if (before.status !== "ok") return { status: "error" };
  if (before.rows.length !== 1) return { status: "changed" };
  const [sole] = before.rows;
  if (sole.routine_key !== expectedKey || sole.revision !== expectedRevision) return { status: "changed" };
  if (parseStoredRoutineRow(sole).status !== "invalid") return { status: "changed" };

  const removed = await store.remove(expectedKey, expectedRevision);
  if (removed === "deleted") return { status: "restored" };
  if (removed === "none") return { status: "changed" };
  return { status: "error" };
}

function parseReorderInput(input: unknown): ReorderItem[] | null {
  if (!Array.isArray(input) || input.length < 1 || input.length > MAX_ROUTINE_TEMPLATES) return null;
  const seenKeys = new Set<string>();
  const items: ReorderItem[] = [];
  for (const raw of input) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
    const { key, revision, position } = raw as Record<string, unknown>;
    if (!isValidRoutineKey(key) || seenKeys.has(key)) return null;
    if (typeof revision !== "number" || !Number.isInteger(revision) || revision < 0) return null;
    if (typeof position !== "number" || !Number.isInteger(position) || position < 0 || position > MAX_ROUTINE_POSITION) {
      return null;
    }
    seenKeys.add(key);
    items.push({ key, revision, position });
  }
  return items;
}

/**
 * Updates routine `position` values conditionally over each routine's revision
 * (W4-6), seeding defaults atomically on the first reorder from 0 stored rows
 * and returning the updated revision map for subsequent reorder taps.
 */
export async function reorderRoutinesWith(
  store: RoutineStore,
  input: unknown,
): Promise<ReorderRoutinesResult> {
  const order = parseReorderInput(input);
  if (!order) return { status: "invalid", problems: ["order: invalid routine order"] };

  const before = await store.list();
  if (before.status !== "ok") return { status: "error" };

  if (before.rows.length === 0) {
    const byKey = new Map(order.map((item) => [item.key, item]));
    const a = byKey.get("A");
    const b = byKey.get("B");
    if (order.length !== 2 || !a || !b || a.revision !== 0 || b.revision !== 0) {
      return { status: "changed" };
    }
    const inserted = await store.insertMany([
      toInsertRow({ ...DEFAULT_ROUTINES.A, position: a.position }),
      toInsertRow({ ...DEFAULT_ROUTINES.B, position: b.position }),
    ]);
    if (inserted === "inserted") return { status: "saved", revisions: { A: 1, B: 1 } };
    if (inserted === "refused") return { status: "invalid", problems: ["the database refused one of its values"] };
    if (inserted === "error") return { status: "error" };
    const after = await store.list();
    if (after.status !== "ok") return { status: "error" };
    const afterA = after.rows.find((row) => row.routine_key === "A");
    const afterB = after.rows.find((row) => row.routine_key === "B");
    if (
      after.rows.length === 2 &&
      afterA &&
      afterB &&
      afterA.position === a.position &&
      afterB.position === b.position
    ) {
      return { status: "saved", revisions: { A: afterA.revision, B: afterB.revision } };
    }
    return { status: "changed" };
  }

  if (order.length !== before.rows.length) return { status: "changed" };
  const rowByKey = new Map(before.rows.map((row) => [row.routine_key, row]));
  for (const item of order) {
    const row = rowByKey.get(item.key);
    if (!row || row.revision !== item.revision) return { status: "changed" };
  }

  const revisions: Record<string, number> = Object.fromEntries(
    before.rows.map((row) => [row.routine_key, row.revision]),
  );
  const toUpdate = order.filter((item) => rowByKey.get(item.key)!.position !== item.position);
  let updatedCount = 0;

  for (const item of toUpdate) {
    const res = await store.updatePosition(item.key, item.revision, item.position);
    if (res === "updated") {
      updatedCount++;
      revisions[item.key] = item.revision + 1;
      continue;
    }
    if (res === "none") return { status: "changed", partial: updatedCount > 0 };
    if (res === "refused") return { status: "invalid", problems: ["the database refused one of its values"] };
    return { status: "error", partial: updatedCount > 0 };
  }

  return { status: "saved", revisions };
}
