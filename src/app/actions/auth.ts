"use server";

import { redirect } from "next/navigation";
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

export async function signOutAction(): Promise<void> {
  const supabase = await createServerSupabaseClient();
  if (supabase) {
    // Local scope only (ADR-009): Auth is shared by every VibeTrunk tool, and
    // a global sign-out would end the owner's sessions in the others.
    await supabase.auth.signOut({ scope: "local" });
  }
  redirect("/login");
}
