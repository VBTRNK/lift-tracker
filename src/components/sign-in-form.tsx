"use client";

import { useActionState } from "react";
import { signInAction, type SignInState } from "@/app/actions/auth";
import { buttonPrimary, errorText, field } from "@/components/styles";

const INITIAL: SignInState = {};

export function SignInForm() {
  const [state, action, pending] = useActionState(signInAction, INITIAL);

  return (
    <form action={action} className="flex flex-col gap-4">
      <label className="flex flex-col gap-1">
        <span className="font-semibold">Email</span>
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
        <span className="font-semibold">Password</span>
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
        <p role="alert" className={errorText}>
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
