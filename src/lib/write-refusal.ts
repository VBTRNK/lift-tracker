// What a Server Action answers to anyone but the owner. In its own file, away
// from the Supabase client, because browser code imports it too (through
// src/lib/body-metrics-actions.ts).

import type { AccessState } from "./access-core.ts";

/** The account can't write: signed out, or not the owner. */
export type Denied = { status: "denied"; signedOut: boolean };

/** Only a clear answer is a denial; an outage is a failure to try again. */
export function writeRefusal(state: Exclude<AccessState["state"], "owner">): { status: "error" } | Denied {
  if (state === "unavailable" || state === "unconfigured") return { status: "error" };
  return { status: "denied", signedOut: state === "signed_out" };
}
