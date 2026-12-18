import assert from "node:assert/strict";
import { test } from "node:test";
import { loadKey, parseCount, parseDecimal, toHundredths } from "../../src/domain/decimal.ts";

test("decimal parse accepts a comma or a point and keeps hundredths", () => {
  assert.deepEqual(parseDecimal("8,75"), { ok: true, value: 8.75 });
  assert.deepEqual(parseDecimal("8.75"), { ok: true, value: 8.75 });
  assert.deepEqual(parseDecimal(" 31,5 "), { ok: true, value: 31.5 });
  assert.deepEqual(parseDecimal("40"), { ok: true, value: 40 });
  assert.deepEqual(parseDecimal("0,05"), { ok: true, value: 0.05 });
  assert.deepEqual(parseDecimal("-17,5"), { ok: true, value: -17.5 });
  assert.deepEqual(parseDecimal("+5"), { ok: true, value: 5 });
});

test("decimal parse keeps blank distinct from zero", () => {
  assert.deepEqual(parseDecimal(""), { ok: true, value: null });
  assert.deepEqual(parseDecimal("   "), { ok: true, value: null });
  assert.deepEqual(parseDecimal("0"), { ok: true, value: 0 });
});

test("decimal parse normalizes negative zero", () => {
  for (const text of ["-0", "-0,0", "-0.00"]) {
    const parsed = parseDecimal(text);
    assert.ok(parsed.ok);
    assert.ok(Object.is(parsed.value, 0), text);
  }
});

test("decimal parse rejects what it can't keep exactly", () => {
  for (const text of ["8,755", "8.", ",5", "1,000.5", "8 kg", "abc", "--1", "1e3", "8,7,5"]) {
    assert.deepEqual(parseDecimal(text), { ok: false }, text);
  }
});

test("count parse takes whole numbers only", () => {
  assert.deepEqual(parseCount("12"), { ok: true, value: 12 });
  assert.deepEqual(parseCount(""), { ok: true, value: null });
  assert.deepEqual(parseCount("0"), { ok: true, value: 0 });
  for (const text of ["1,5", "-3", "x"]) assert.deepEqual(parseCount(text), { ok: false }, text);
});

test("loads compare at hundredths, with -0 as BW and a missing load apart", () => {
  assert.equal(loadKey(8.75), loadKey(8.750000001));
  assert.notEqual(loadKey(8.75), loadKey(8.76));
  assert.equal(loadKey(-0), loadKey(0));
  assert.notEqual(loadKey(null), loadKey(0));
  assert.notEqual(loadKey(-5), loadKey(5));
  assert.ok(Object.is(toHundredths(-0.001), 0));
});
