// The Content-Security-Policy, built per request in src/proxy.ts (ADR-002).
// Next.js reads the nonce from the CSP header and puts it on the scripts it
// renders, so pages render per request.

// The shared VibeTrunk Supabase project: one concrete origin, never a wildcard.
export const SUPABASE_ORIGIN = "https://cfkdtgjmqpgpatbvfxau.supabase.co";

export function createNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}

type CspOptions = {
  nonce: string;
  isDevelopment: boolean;
};

export function buildContentSecurityPolicy({ nonce, isDevelopment }: CspOptions): string {
  const directives = [
    "default-src 'self'",
    // React's development build needs eval for its debugging aids; production never gets it.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDevelopment ? " 'unsafe-eval'" : ""}`,
    // The dev server injects styles inline; a nonce would disable 'unsafe-inline'.
    `style-src 'self' ${isDevelopment ? "'unsafe-inline'" : `'nonce-${nonce}'`}`,
    // No Realtime, so no wss: origin.
    `connect-src 'self' ${SUPABASE_ORIGIN}`,
    "img-src 'self' data:",
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ];
  // The dev server runs on plain http, where an upgrade would break every request.
  if (!isDevelopment) directives.push("upgrade-insecure-requests");
  return directives.join("; ");
}
