// Pure retry-button state and guard for DataUnavailable (#54). Free of
// Next.js imports so unit tests verify the pending state and double-tap guard
// directly (ADR-011).

export interface RetryButtonState {
  label: "Retry" | "Retrying…";
  disabled: boolean;
  ariaBusy: true | undefined;
}

export function retryButtonProps(pending: boolean): RetryButtonState {
  return pending
    ? { label: "Retrying…", disabled: true, ariaBusy: true }
    : { label: "Retry", disabled: false, ariaBusy: undefined };
}

export function startRetry(
  pending: boolean,
  runTransition: (fn: () => void) => void,
  refresh: () => void,
): boolean {
  if (pending) return false;
  runTransition(refresh);
  return true;
}
