// Auth fetch diagnostic logging tests (ADR-003, ADR-009, ADR-011, #104).

import assert from "node:assert/strict";
import { test } from "node:test";
import { authFetch } from "../../src/lib/supabase/auth-fetch.ts";

const ALLOWED_KEYS = new Set([
  "reason",
  "pathname",
  "status",
  "contentType",
  "cfRay",
  "cfMitigated",
]);

async function withMockFetchAndWarn(
  mockFetch: typeof globalThis.fetch,
  fn: (warnings: unknown[][]) => Promise<void>,
): Promise<void> {
  const originalFetch = globalThis.fetch;
  const originalWarn = console.warn;
  const warnings: unknown[][] = [];
  globalThis.fetch = mockFetch;
  console.warn = (...args: unknown[]) => {
    warnings.push(args);
  };
  try {
    await fn(warnings);
  } finally {
    globalThis.fetch = originalFetch;
    console.warn = originalWarn;
  }
}

function parseWarning(entry: unknown[]): Record<string, unknown> {
  assert.equal(entry.length, 2);
  assert.equal(entry[0], "[auth-fetch]");
  assert.equal(typeof entry[1], "string");
  const parsed = JSON.parse(entry[1] as string) as Record<string, unknown>;
  for (const key of Object.keys(parsed)) {
    assert.equal(ALLOWED_KEYS.has(key), true, `unexpected diagnostic field: ${key}`);
  }
  return parsed;
}

test("logs allow-listed fields for non-JSON Auth error responses and keeps response intact", async () => {
  const html = "<html><title>Just a moment</title><body>challenge</body></html>";
  await withMockFetchAndWarn(
    async () =>
      new Response(html, {
        status: 403,
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cf-ray": "ray-edge-fra",
          "cf-mitigated": "challenge",
          "set-cookie": "session-cookie-placeholder=hidden",
        },
      }),
    async (warnings) => {
      const response = await authFetch("https://project.example/auth/v1/user?extra=ignored");
      assert.equal(response.status, 403);
      assert.equal(await response.text(), html);
      assert.equal(warnings.length, 1);
      assert.deepEqual(parseWarning(warnings[0]!), {
        reason: "non_json_error",
        pathname: "/auth/v1/user",
        status: 403,
        contentType: "text/html; charset=utf-8",
        cfRay: "ray-edge-fra",
        cfMitigated: "challenge",
      });
    },
  );
});

test("logs non_json_error with contentType null when an Auth error omits Content-Type and CF headers", async () => {
  await withMockFetchAndWarn(
    async () => new Response(null, { status: 502 }),
    async (warnings) => {
      const response = await authFetch(new URL("https://project.example/auth/v1/token?grant_type=refresh_token"));
      assert.equal(response.status, 502);
      assert.equal(warnings.length, 1);
      const parsed = parseWarning(warnings[0]!);
      assert.deepEqual(parsed, {
        reason: "non_json_error",
        pathname: "/auth/v1/token",
        status: 502,
        contentType: null,
      });
      assert.equal("cfRay" in parsed, false);
      assert.equal("cfMitigated" in parsed, false);
    },
  );
});

test("logs unusable_refresh and returns 599 when a 200 refresh payload has no usable session", async () => {
  await withMockFetchAndWarn(
    async () =>
      new Response(JSON.stringify({ message: "ok" }), {
        status: 200,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cf-ray": "ray-refresh-fra",
        },
      }),
    async (warnings) => {
      const response = await authFetch(
        new Request("https://project.example/auth/v1/token?grant_type=refresh_token", {
          method: "POST",
        }),
      );
      assert.equal(response.status, 599);
      assert.deepEqual(await response.json(), { message: "Unusable refresh answer" });
      assert.equal(warnings.length, 1);
      assert.deepEqual(parseWarning(warnings[0]!), {
        reason: "unusable_refresh",
        pathname: "/auth/v1/token",
        status: 200,
        contentType: "application/json; charset=utf-8",
        cfRay: "ray-refresh-fra",
      });
    },
  );
});

test("logs unusable_jwks and returns 599 when a 200 JWKS answer is not a key set", async () => {
  await withMockFetchAndWarn(
    async () =>
      new Response("<html>gateway</html>", {
        status: 200,
        headers: {
          "content-type": "text/html",
          "cf-ray": "ray-jwks-fra",
          "cf-mitigated": "challenge",
        },
      }),
    async (warnings) => {
      const response = await authFetch("https://project.example/auth/v1/.well-known/jwks.json");
      assert.equal(response.status, 599);
      assert.deepEqual(await response.json(), { message: "Unusable signing-key answer" });
      assert.equal(warnings.length, 1);
      assert.deepEqual(parseWarning(warnings[0]!), {
        reason: "unusable_jwks",
        pathname: "/auth/v1/.well-known/jwks.json",
        status: 200,
        contentType: "text/html",
        cfRay: "ray-jwks-fra",
        cfMitigated: "challenge",
      });
    },
  );
});

test("stays quiet for normal JSON Auth errors, successful Auth responses, and non-Auth errors", async () => {
  const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const sessionId = "5e551000-0000-4000-8000-000000000001";
  const validToken = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({
    sub: "owner-placeholder",
    role: "authenticated",
    session_id: sessionId,
    exp,
  })}.c2ln`;

  const cases: [string, () => Response][] = [
    [
      "https://project.example/auth/v1/user",
      () =>
        new Response(JSON.stringify({ code: "bad_jwt", message: "bad" }), {
          status: 403,
          headers: { "content-type": "application/json; charset=utf-8" },
        }),
    ],
    [
      "https://project.example/auth/v1/token?grant_type=refresh_token",
      () =>
        new Response(JSON.stringify({ code: "refresh_token_not_found" }), {
          status: 400,
          headers: { "content-type": "application/problem+json" },
        }),
    ],
    [
      "https://project.example/auth/v1/token?grant_type=refresh_token",
      () =>
        Response.json({
          access_token: validToken,
          refresh_token: "placeholder-refresh-value",
          expires_in: 3600,
        }),
    ],
    [
      "https://project.example/auth/v1/.well-known/jwks.json",
      () => Response.json({ keys: [] }),
    ],
    [
      "https://project.example/auth/v1/logout?scope=local",
      () => new Response(null, { status: 204 }),
    ],
    [
      "https://project.example/rest/v1/workouts",
      () =>
        new Response("<html>bad gateway</html>", {
          status: 502,
          headers: { "content-type": "text/html" },
        }),
    ],
    [
      "https://project.example/rest/v1/rpc/is_allowed?note=/auth/v1/user",
      () =>
        new Response("plain error", {
          status: 503,
          headers: { "content-type": "text/plain" },
        }),
    ],
  ];

  for (const [url, makeResponse] of cases) {
    await withMockFetchAndWarn(
      async () => makeResponse(),
      async (warnings) => {
        await authFetch(url);
        assert.equal(warnings.length, 0, url);
      },
    );
  }
});

test("never logs origins, query params, auth headers, cookies, bodies, emails, or user/session IDs", async () => {
  const sensitiveValues = [
    "private-host.example",
    "query-marker-alpha",
    "bearer-marker-beta",
    "cookie-marker-gamma",
    "header-marker-delta",
    "set-cookie-marker-epsilon",
    "body-marker-zeta",
    "owner-email@example.invalid",
    "user-id-marker-eta",
    "session-id-marker-theta",
  ];

  const requestHeaders = {
    authorization: "Bearer bearer-marker-beta",
    cookie: "sb-auth=cookie-marker-gamma",
    apikey: "header-marker-delta",
  };

  const failureCases: [string, () => Response][] = [
    [
      "https://private-host.example/auth/v1/user?param=query-marker-alpha",
      () =>
        new Response(
          "<html>body-marker-zeta owner-email@example.invalid user-id-marker-eta session-id-marker-theta</html>",
          {
            status: 503,
            headers: {
              "content-type": "text/html; charset=utf-8",
              "set-cookie": "sb-auth=set-cookie-marker-epsilon",
              "x-debug-user": "user-id-marker-eta",
            },
          },
        ),
    ],
    [
      "https://private-host.example/auth/v1/token?grant_type=refresh_token&hint=query-marker-alpha",
      () =>
        new Response(
          JSON.stringify({
            access_token: "bearer-marker-beta",
            refresh_token: "cookie-marker-gamma",
            email: "owner-email@example.invalid",
            sub: "user-id-marker-eta",
            session_id: "session-id-marker-theta",
            note: "body-marker-zeta",
          }),
          {
            status: 200,
            headers: {
              "content-type": "application/json",
              "set-cookie": "sb-auth=set-cookie-marker-epsilon",
            },
          },
        ),
    ],
    [
      "https://private-host.example/auth/v1/.well-known/jwks.json?hint=query-marker-alpha",
      () =>
        new Response(
          JSON.stringify({
            error: "body-marker-zeta",
            email: "owner-email@example.invalid",
            user: "user-id-marker-eta",
            session: "session-id-marker-theta",
          }),
          {
            status: 200,
            headers: {
              "content-type": "application/json",
              "set-cookie": "sb-auth=set-cookie-marker-epsilon",
            },
          },
        ),
    ],
  ];

  for (const [url, makeResponse] of failureCases) {
    await withMockFetchAndWarn(
      async () => makeResponse(),
      async (warnings) => {
        await authFetch(url, { headers: requestHeaders });
        assert.equal(warnings.length, 1, url);
        parseWarning(warnings[0]!);
        const serialized = JSON.stringify(warnings);
        for (const sensitive of sensitiveValues) {
          assert.equal(
            serialized.includes(sensitive),
            false,
            `leaked ${sensitive} for ${url}`,
          );
        }
      },
    );
  }
});
