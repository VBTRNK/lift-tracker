"use server";

import { redirect } from "next/navigation";
import { endSession, verifiedClaims } from "@/lib/access-core";
import { isSessionId, loginHref } from "@/lib/signed-out";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export type SignInState = {
  error?: string;
};

export async function signInAction(
  _previous: SignInState,
  formData: FormData,
): Promise<SignInState> {
  const supabase = await createServerSupabaseClient();
  if (!supabase) return { error: "Sign-in isn't available on this deployment." };

  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  if (!email || !password) return { error: "Enter your email and password." };

  const { error } = await supabase.auth.signInWithPassword({ email, password });
  // One message for every failure, so the form never confirms that an account exists.
  if (error) return { error: "That email and password didn't work." };

  // The home page decides what this account may see.
  redirect("/");
}

/**
 * Ends the named session if it is still this browser's current one (ADR-009).
 * True when it is over; false when it may still be live. Writes no cookies.
 */
export async function signOutAction(sessionId: unknown): Promise<boolean> {
  const supabase = await createServerSupabaseClient({ writeCookies: false });
  if (!supabase) return true;
  if (!isSessionId(sessionId)) {
    // A window opened before pages named their session. Which one it means is
    // unknown, so `/login` names the current one and asks.
    const claims = await verifiedClaims(supabase.auth);
    redirect(claims.state === "verified" ? loginHref(claims.sessionId) : "/login");
  }
  return endSession(supabase.auth, sessionId);
}
