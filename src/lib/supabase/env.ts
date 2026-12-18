export type SupabasePublicEnv = {
  url: string;
  publishableKey: string;
};

/**
 * The Supabase URL and publishable key, or null when either is missing (a
 * preview or a fresh checkout): the app then renders and says sign-in isn't
 * available. Read from `process.env` at run time on the server, so a build
 * never inlines the values.
 */
export function getSupabasePublicEnv(): SupabasePublicEnv | null {
  const runtimeEnv = process.env;
  const url = runtimeEnv["NEXT_PUBLIC_SUPABASE_URL"]?.trim();
  const publishableKey = runtimeEnv["NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"]?.trim();
  if (!url || !publishableKey) return null;
  return { url, publishableKey };
}
