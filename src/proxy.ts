import { NextResponse, type NextRequest } from "next/server";
import { buildContentSecurityPolicy, createNonce } from "@/lib/csp";
import { shouldSkipSessionRefresh } from "@/lib/proxy-paths";
import { updateSession } from "@/lib/supabase/proxy";

// The only source of the Content-Security-Policy header (ADR-002): vercel.json
// sets the other security headers but no CSP, so a response carries exactly one.
// It also refreshes the Supabase session, and never redirects (ADR-009).
export async function proxy(request: NextRequest) {
  const nonce = createNonce();
  const contentSecurityPolicy = buildContentSecurityPolicy({
    nonce,
    isDevelopment: process.env.NODE_ENV === "development",
  });

  // Next.js takes the nonce from the CSP request header and puts it on its scripts.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("Content-Security-Policy", contentSecurityPolicy);

  // Static assets fetched beside a page load or without credentials skip
  // session refresh so only the page refreshes the session (ADR-002, ADR-009).
  const response = shouldSkipSessionRefresh(request.nextUrl.pathname)
    ? NextResponse.next({ request: { headers: requestHeaders } })
    : await updateSession(request, requestHeaders);
  response.headers.set("Content-Security-Policy", contentSecurityPolicy);
  // Personal data must never be cached by browsers or intermediaries (ADR-003).
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

// Skips only build assets under /_next/static/ and the image optimizer at
// /_next/image, which never answer with HTML. Every HTML response, 404s
// included, gets the CSP.
export const config = {
  matcher: ["/((?!_next/static/|_next/image$).*)"],
};
