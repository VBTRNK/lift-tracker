import { createServerClient } from "@supabase/ssr";
import { cookies, headers } from "next/headers";
import { authFetch } from "./auth-fetch";
import { hardenAuthCookieOptions, onlyRemovesCookies, shouldUseSecureCookies } from "./cookies";
import { getSupabasePublicEnv } from "./env";

/**
 * A Supabase client for Server Components and Server Actions, acting as the
 * signed-in user with the publishable key (ADR-003). Null when unconfigured.
 * With `writeCookies: false` its response never touches the browser's cookies.
 */
export async function createServerSupabaseClient({ writeCookies = true } = {}) {
  const env = getSupabasePublicEnv();
  if (!env) return null;

  const [cookieStore, requestHeaders] = await Promise.all([cookies(), headers()]);
  const isSecure = shouldUseSecureCookies(requestHeaders.get("x-forwarded-proto"));

  return createServerClient(env.url, env.publishableKey, {
    global: { fetch: authFetch },
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        if (!writeCookies || onlyRemovesCookies(cookiesToSet)) return;
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, hardenAuthCookieOptions(options, isSecure));
          }
        } catch {
          // Server Components cannot set cookies; src/proxy.ts stores a
          // refreshed session before rendering, and Server Actions set them here.
        }
      },
    },
  });
}

export type ServerSupabaseClient = NonNullable<
  Awaited<ReturnType<typeof createServerSupabaseClient>>
>;
