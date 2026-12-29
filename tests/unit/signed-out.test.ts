// The list of sessions that ended on this device (ADR-009). Invented ids.

import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import {
  askAgainHref,
  askedSessions,
  checkSignedOut,
  isSessionId,
  isSignedOut,
  listedHere,
  loginHref,
  markSignedOut,
  SIGNED_OUT_KEY,
  subscribeSignedOut,
} from "../../src/lib/signed-out.ts";

let items: Map<string, string>;
let refuse = false;
let count = 0;
/** A new id per use: the module also remembers ids in memory, as a tab does. */
const nextSession = () => `5e551000-0000-4000-8000-${String(++count).padStart(12, "0")}`;

beforeEach(() => {
  items = new Map();
  refuse = false;
  const storage = {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (refuse) throw new Error("QuotaExceededError");
      items.set(key, value);
    },
  };
  Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true });
  Object.defineProperty(globalThis, "window", { value: new EventTarget(), configurable: true });
  Object.defineProperty(globalThis, "document", { value: new EventTarget(), configurable: true });
});

test("signing out B never lets A back in", () => {
  const [a, b, c] = [nextSession(), nextSession(), nextSession()];
  markSignedOut(a);
  markSignedOut(b);
  markSignedOut(b);
  assert.deepEqual([a, b, c].map(isSignedOut), [true, true, false]);
  assert.deepEqual(JSON.parse(items.get(SIGNED_OUT_KEY)!), [a, b]);
});

test("another tab's entry counts at once, and its storage event reaches the page", () => {
  const a = nextSession();
  let calls = 0;
  const stop = subscribeSignedOut(() => calls++);
  items.set(SIGNED_OUT_KEY, JSON.stringify([a]));
  assert.equal(isSignedOut(a), true, "read before the event arrives");
  const storageEvent = (key: string | null) => Object.assign(new Event("storage"), { key });
  window.dispatchEvent(storageEvent("lift-tracker:draft:v1:x"));
  assert.equal(calls, 0);
  window.dispatchEvent(storageEvent(SIGNED_OUT_KEY));
  window.dispatchEvent(storageEvent(null));
  window.dispatchEvent(new Event("pageshow"));
  document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(calls, 4);
  stop();
  window.dispatchEvent(storageEvent(SIGNED_OUT_KEY));
  assert.equal(calls, 4);
});

test("the check before a write tells the page only when its session ended", () => {
  const [a, b] = [nextSession(), nextSession()];
  let calls = 0;
  const stop = subscribeSignedOut(() => calls++);
  assert.equal(checkSignedOut(a), false);
  assert.equal(calls, 0);
  items.set(SIGNED_OUT_KEY, JSON.stringify([a]));
  assert.equal(checkSignedOut(a), true);
  assert.equal(checkSignedOut(b), false);
  assert.equal(calls, 1);
  stop();
});

test("a refused write still hides this tab; unusable stored text is replaced; only ids get in", () => {
  const [a, b] = [nextSession(), nextSession()];
  refuse = true;
  markSignedOut(a);
  assert.equal(isSignedOut(a), true);
  assert.equal(items.has(SIGNED_OUT_KEY), false);
  refuse = false;
  items.set(SIGNED_OUT_KEY, "{oops");
  assert.equal(isSignedOut(b), false);
  markSignedOut("not-an-id");
  assert.equal(items.get(SIGNED_OUT_KEY), "{oops");
  markSignedOut(b);
  assert.deepEqual(JSON.parse(items.get(SIGNED_OUT_KEY)!), [b]);
});

test("the sign-in address names the session, and only a UUID counts as one", () => {
  const a = nextSession();
  assert.equal(loginHref(a), `/login?ended=${a}`);
  assert.equal(new URL(loginHref(a), "https://x.test").searchParams.get("ended"), a);
  for (const value of [undefined, null, "", "abc", [a], `${a} `]) assert.equal(isSessionId(value), false);
});

test("/login asks about at most two sessions, once each, and drops what isn't one", () => {
  const [a, b, c] = [nextSession(), nextSession(), nextSession()];
  const asked = (href: string) => {
    const was = new URL(href, "https://app.test").searchParams.getAll("was");
    return askedSessions(was.length > 1 ? was : was[0]);
  };
  assert.equal(askAgainHref(a, b), `/login?was=${a}&was=${b}`);
  assert.deepEqual(asked(askAgainHref(a)), [a]);
  assert.deepEqual(asked(askAgainHref(a, b)), [a, b]);
  assert.deepEqual(asked(askAgainHref(a, a, "nobody", b, c)), [a, b]);
  assert.deepEqual([askedSessions(undefined), askedSessions("nobody"), askedSessions([""])], [[], [], []]);
});

test("the sessions listed here are known, also when storage refuses them", () => {
  const a = nextSession();
  refuse = true;
  markSignedOut(a);
  assert.ok(listedHere().includes(a));
});
