import { redirect } from "next/navigation";
import { PageShell, SignInUnavailable } from "@/components/page-shell";
import { RetryButton } from "@/components/retry-button";
import { SavedBanner } from "@/components/saved-banner";
import { MarkSignedOut } from "@/components/session-gate";
import { SignOutButton } from "@/components/sign-out-button";
import type { OwnerRead } from "@/lib/access";
import { loginHref } from "@/lib/signed-out";

/** What a page shows to anyone but the owner (ADR-005). */
export function NotOwner({ access }: { access: Exclude<OwnerRead<never>, { state: "owner" }> }) {
  switch (access.state) {
    case "unconfigured":
      return <SignInUnavailable />;
    case "signed_out":
      redirect(access.sessionId ? loginHref(access.sessionId) : "/login");
    case "no_access":
      return (
        <PageShell>
          <MarkSignedOut sessionId={access.sessionId} />
          <p>No access. This account can&apos;t use Lift Tracker.</p>
          <SignOutButton sessionId={access.sessionId} />
        </PageShell>
      );
    case "unavailable":
      return <DataUnavailable sessionId={access.sessionId} />;
  }
}

/**
 * `sessionId` is null when Auth couldn't be reached to verify one; there is then no Sign out.
 * `saved`: the owner comes from a confirmed finish, so no workout is in progress.
 */
export function DataUnavailable({ sessionId, saved = false }: { sessionId: string | null; saved?: boolean }) {
  return (
    <PageShell sessionId={sessionId ?? undefined} ownSignOut>
      <div className="flex flex-col gap-3">
        {saved ? <SavedBanner /> : null}
        <p>
          Lift Tracker can&apos;t reach its data right now.
          {saved ? null : " A workout in progress stays on this device."}
        </p>
        <div className="flex flex-wrap items-start gap-2">
          <RetryButton />
          {sessionId ? <SignOutButton sessionId={sessionId} /> : null}
        </div>
      </div>
    </PageShell>
  );
}
