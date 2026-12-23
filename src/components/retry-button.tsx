"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { useMayMove } from "@/components/move-guard";
import { buttonSecondary } from "@/components/styles";
import { retryButtonProps, startRetry } from "@/lib/retry";

/**
 * Re-runs the current route's server render with its path and query string
 * intact, without touching localStorage drafts before server access succeeds
 * (#54, ADR-005, ADR-012).
 */
export function RetryButton() {
  const router = useRouter();
  const mayMove = useMayMove();
  const [pending, startTransition] = useTransition();
  const props = retryButtonProps(pending);

  return (
    <button
      type="button"
      className={`${buttonSecondary} self-start`}
      disabled={props.disabled}
      aria-busy={props.ariaBusy}
      onClick={() => {
        if (mayMove()) startRetry(pending, startTransition, () => router.refresh());
      }}
    >
      {props.label}
    </button>
  );
}
