import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { hardenAuthCookieOptions, shouldUseSecureCookies } from "./cookies";
import { getSupabasePublicEnv } from "./env";

/**
 * Refreshes an expiring session before Server Components render, as
 * VBTRNK/tfh-admin `src/lib/supabase/proxy.ts`. It never redirects: pages and
 * actions enforce access themselves (ADR-009).
 */
export async function updateSession(request: NextRequest, requestHeaders: Headers) {
  let response = NextResponse.next({ request: { headers: requestHeaders } });
  const env = getSupabasePublicEnv();
  if (!env) return response;

  const isSecure = shouldUseSecureCookies(
    request.headers.get("x-forwarded-proto"),
    request.nextUrl.protocol,
  );

  const supabase = createServerClient(env.url, env.publishableKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) {
          request.cookies.set(name, value);
        }
        response = NextResponse.next({ request: { headers: requestHeaders } });
        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, hardenAuthCookieOptions(options, isSecure));
        }
      },
    },
  });

  // Verifies and, when needed, refreshes the session. A missing, invalid, or
  // unsupported JWT fails closed in pages and actions rather than crashing here.
  try {
    await supabase.auth.getClaims();
  } catch {
    // Pages and actions enforce access themselves (ADR-009).
  }

  return response;
}
