// Finish-payload equality (ADR-008, B9). When an insert hits an existing ID,
// the server reads the stored row and compares it with the submission: equal
// means the earlier attempt already saved it, different is a conflict shown
// to the owner. Nothing is overwritten.

import { toHundredths } from "./decimal.ts";
import type { Workout } from "./types.ts";

export type Equality = { equal: true } | { equal: false; path: string };

const SAME: Equality = { equal: true };

/** A stored value may come back as a string (Postgres numerics, timestamps). */
function parseNumber(value: unknown): number | null | undefined {
  if (value === null) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function sameNumber(a: unknown, b: unknown): boolean {
  const x = parseNumber(a);
  const y = parseNumber(b);
  if (x === undefined || y === undefined) return false;
  if (x === null || y === null) return x === y;
  return toHundredths(x) === toHundredths(y);
}

function sameInstant(a: unknown, b: unknown): boolean {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const x = Date.parse(a);
  const y = Date.parse(b);
  return !Number.isNaN(x) && x === y;
}

/** A blank note is no note. */
function note(value: unknown): unknown {
  return value === undefined || value === "" ? null : value;
}

/**
 * Compares a submitted workout with a stored one: timestamps as UTC
 * milliseconds, exercises and sets in order, field by field, numbers parsed
 * first and loads at hundredths. Reports the first differing path.
 * `ignoreId` compares content only, as the importer does by `import_key`.
 */
export function compareFinishPayloads(
  submitted: Workout,
  stored: Workout,
  options: { ignoreId?: boolean } = {},
): Equality {
  const a = submitted as unknown as Record<string, unknown>;
  const b = stored as unknown as Record<string, unknown>;
  const differ = (path: string): Equality => ({ equal: false, path });

  if (!options.ignoreId && a.id !== b.id) return differ("id");
  if (!sameInstant(a.started_at, b.started_at)) return differ("started_at");
  if (!sameInstant(a.ended_at, b.ended_at)) return differ("ended_at");
  for (const field of ["title", "source", "routine_key", "import_key"]) {
    if (a[field] !== b[field]) return differ(field);
  }
  if (note(a.note) !== note(b.note)) return differ("note");

  const ea = a.exercises;
  const eb = b.exercises;
  if (!Array.isArray(ea) || !Array.isArray(eb)) return differ("exercises");
  if (ea.length !== eb.length) return differ("exercises.length");
  for (let i = 0; i < ea.length; i++) {
    const x = ea[i] as Record<string, unknown>;
    const y = eb[i] as Record<string, unknown>;
    const at = `exercises[${i}]`;
    for (const field of ["exercise_id", "label", "metric_type"]) {
      if (x[field] !== y[field]) return differ(`${at}.${field}`);
    }
    for (const field of ["timing", "substitute_for"]) {
      if ((x[field] ?? null) !== (y[field] ?? null)) return differ(`${at}.${field}`);
    }
    const sa = x.sets;
    const sb = y.sets;
    if (!Array.isArray(sa) || !Array.isArray(sb)) return differ(`${at}.sets`);
    if (sa.length !== sb.length) return differ(`${at}.sets.length`);
    for (let j = 0; j < sa.length; j++) {
      const s = sa[j] as Record<string, unknown>;
      const t = sb[j] as Record<string, unknown>;
      const setAt = `${at}.sets[${j}]`;
      for (const field of ["weight_kg", "reps", "duration_sec"]) {
        if (!sameNumber(s[field], t[field])) return differ(`${setAt}.${field}`);
      }
      if (s.is_warmup !== t.is_warmup) return differ(`${setAt}.is_warmup`);
    }
  }
  return SAME;
}
