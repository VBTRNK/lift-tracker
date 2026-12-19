// The import's write path (ADR-010, D1): the importer signs in as the owner
// with email, password and the publishable key, so RLS, the allow-list and
// the constraints apply exactly as in the app. No secret key, no stored
// session.

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { parseEnv } from "node:util";
import { loadHistory } from "../lib/history.ts";
import type { Workout } from "../domain/types.ts";
import type { InsertResult, WorkoutStore } from "./store.ts";

/** The variables the private env file must set. */
export const ENV_NAMES = {
  url: "SUPABASE_URL",
  publishableKey: "SUPABASE_PUBLISHABLE_KEY",
  email: "IMPORT_EMAIL",
  password: "IMPORT_PASSWORD",
} as const;

export interface ImporterEnv {
  url: string;
  publishableKey: string;
  email: string;
  password: string;
}

/** A key that is not publishable, by its shape: refused before any request. */
function isPrivilegedKey(key: string): boolean {
  if (key.startsWith("sb_secret_")) return true;
  const parts = key.split(".");
  if (parts.length !== 3) return false;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as { role?: unknown };
    return payload.role !== "anon";
  } catch {
    return false;
  }
}

/** Reads the env file's text; names what is missing or wrong, never a value. */
export function parseImporterEnv(text: string): { ok: true; env: ImporterEnv } | { ok: false; problem: string } {
  const values = parseEnv(text);
  const read = (name: string) => values[name]?.trim() ?? "";
  const env: ImporterEnv = {
    url: read(ENV_NAMES.url),
    publishableKey: read(ENV_NAMES.publishableKey),
    email: read(ENV_NAMES.email),
    password: values[ENV_NAMES.password] ?? "",
  };
  const missing = (Object.keys(ENV_NAMES) as (keyof ImporterEnv)[])
    .filter((field) => env[field] === "")
    .map((field) => ENV_NAMES[field]);
  if (missing.length > 0) return { ok: false, problem: `The env file lacks ${missing.join(", ")}.` };
  let url: URL;
  try {
    url = new URL(env.url);
  } catch {
    return { ok: false, problem: `${ENV_NAMES.url} is not a URL.` };
  }
  if (url.protocol !== "https:" && !isLoopback(url)) {
    return { ok: false, problem: `${ENV_NAMES.url} must use https unless it is a local stack.` };
  }
  if (isPrivilegedKey(env.publishableKey)) {
    return { ok: false, problem: `${ENV_NAMES.publishableKey} must be the publishable key, never a secret key.` };
  }
  return { ok: true, env };
}

export function isLoopback(url: URL): boolean {
  return url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "[::1]";
}

/** Signs in with a session kept in memory only. */
export async function signInOwner(
  env: ImporterEnv,
): Promise<{ ok: true; client: SupabaseClient } | { ok: false }> {
  const client = createClient(env.url, env.publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { error } = await client.auth.signInWithPassword({ email: env.email, password: env.password });
  return error ? { ok: false } : { ok: true, client };
}

/** Ends this session only: Auth is shared with other VibeTrunk tools (B1). */
export async function signOutOwner(client: SupabaseClient): Promise<void> {
  await client.auth.signOut({ scope: "local" });
}

/** Whether the signed-in account is on the allow-list; null when unknown. */
export async function isAllowed(client: SupabaseClient): Promise<boolean | null> {
  const { data, error } = await client.schema("lift_tracker").rpc("is_allowed");
  return error || typeof data !== "boolean" ? null : data;
}

const UNIQUE_VIOLATION = "23505";
const INSUFFICIENT_PRIVILEGE = "42501";

export function supabaseWorkoutStore(client: SupabaseClient): WorkoutStore {
  return {
    async readAll() {
      const read = await loadHistory(client);
      return read.ok ? read.workouts : "error";
    },
    async insert(workouts: readonly Workout[]): Promise<InsertResult> {
      if (workouts.length === 0) return "inserted";
      // owner_id defaults to auth.uid(); RLS checks it and the allow-list.
      const rows = workouts.map((workout) => ({
        id: workout.id,
        started_at: workout.started_at,
        ended_at: workout.ended_at,
        title: workout.title,
        note: workout.note,
        source: workout.source,
        routine_key: workout.routine_key,
        import_key: workout.import_key,
        exercises: workout.exercises,
      }));
      const { error } = await client.schema("lift_tracker").from("workouts").insert(rows);
      if (!error) return "inserted";
      if (error.code === UNIQUE_VIOLATION) return "duplicate";
      if (error.code === INSUFFICIENT_PRIVILEGE) return "denied";
      return "error";
    },
  };
}
