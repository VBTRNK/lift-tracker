import assert from "node:assert/strict";
import { test } from "node:test";
import { hardenAuthCookieOptions, shouldUseSecureCookies } from "../../src/lib/supabase/cookies.ts";

test("auth cookies are host-only, HttpOnly, SameSite=Lax and Secure on HTTPS (ADR-009)", () => {
  const hardened = hardenAuthCookieOptions(
    { domain: ".vibetrunk.com", httpOnly: false, sameSite: "none", secure: false, maxAge: 3600 },
    true,
  );
  assert.equal("domain" in hardened, false);
  assert.equal(hardened.httpOnly, true);
  assert.equal(hardened.sameSite, "lax");
  assert.equal(hardened.secure, true);
  assert.equal(hardened.path, "/");
  assert.equal(hardened.maxAge, 3600);
});

test("auth cookies stay host-only and HttpOnly on local HTTP", () => {
  const hardened = hardenAuthCookieOptions({ domain: "localhost", httpOnly: false }, false);
  assert.equal("domain" in hardened, false);
  assert.equal(hardened.httpOnly, true);
  assert.equal(hardened.sameSite, "lax");
  assert.equal(hardened.secure, false);
});

test("cookies are Secure on Vercel and behind HTTPS", () => {
  assert.equal(shouldUseSecureCookies(null, "http:", true), true);
  assert.equal(shouldUseSecureCookies("https", "http:", false), true);
  assert.equal(shouldUseSecureCookies("https, http", "http:", false), true);
  assert.equal(shouldUseSecureCookies(null, "https:", false), true);
  assert.equal(shouldUseSecureCookies("http", "http:", false), false);
  assert.equal(shouldUseSecureCookies(null, "http:", false), false);
});
