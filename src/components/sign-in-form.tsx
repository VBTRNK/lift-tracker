"use client";

import { useActionState } from "react";
import { signInAction, type SignInState } from "@/app/actions/auth";
import { buttonPrimary } from "@/components/styles";

const field =
  "min-h-[44px] rounded-md border border-neutral-400 bg-white px-3 focus-visible:outline-3 focus-visible:outline-emerald-500 disabled:opacity-60 dark:border-neutral-600 dark:bg-neutral-900";

const INITIAL: SignInState = {};

export function SignInForm() {
  const [state, action, pending] = useActionState(signInAction, INITIAL);

  return (
    <form action={action} className="flex flex-col gap-4">
      <label className="flex flex-col gap-1">
        <span className="font-medium">Email</span>
        <input
          name="email"
          type="email"
          autoComplete="username"
          required
          disabled={pending}
          className={field}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="font-medium">Password</span>
        <input
          name="password"
          type="password"
          autoComplete="current-password"
          required
          disabled={pending}
          className={field}
        />
      </label>
      {state.error ? (
        <p role="alert" className="text-red-700 dark:text-red-400">
          {state.error}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={pending}
        className={buttonPrimary}
      >
        {pending ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}
