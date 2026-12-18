// Number input and load comparison (private plan §4 "Input", §5 "Records").

export type Parsed<T> = { ok: true; value: T } | { ok: false };

const DECIMAL = /^([+-]?)(\d+)(?:[.,](\d{1,2}))?$/;
const COUNT = /^\+?(\d+)$/;

/** Turns -0 into 0 and leaves every other number alone. */
export function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

/** Rounds to hundredths, the precision loads are kept and compared at. */
export function toHundredths(value: number): number {
  return normalizeZero(Math.round(value * 100) / 100);
}

/**
 * Parses a typed decimal: a comma or a point, at most two decimals, an
 * optional sign. Blank is `null`, never zero. `-0` becomes 0.
 */
export function parseDecimal(input: string): Parsed<number | null> {
  const text = input.trim();
  if (text === "") return { ok: true, value: null };
  const match = DECIMAL.exec(text);
  if (!match) return { ok: false };
  const [, sign, whole, fraction = ""] = match;
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(cents)) return { ok: false };
  const value = normalizeZero((sign === "-" ? -cents : cents) / 100);
  return { ok: true, value };
}

/** Parses a whole count (reps, seconds). Blank is `null`, never zero. */
export function parseCount(input: string): Parsed<number | null> {
  const text = input.trim();
  if (text === "") return { ok: true, value: null };
  const match = COUNT.exec(text);
  if (!match) return { ok: false };
  const value = Number(match[1]);
  if (!Number.isSafeInteger(value)) return { ok: false };
  return { ok: true, value };
}

/**
 * The key two loads are compared by: hundredths of a kg, with -0 as 0. A
 * missing load (`null`, allowed on imported `bw_plus` sets) is its own key,
 * distinct from 0 (BW).
 */
export function loadKey(weightKg: number | null): string {
  if (weightKg === null) return "none";
  return String(normalizeZero(Math.round(weightKg * 100)));
}
