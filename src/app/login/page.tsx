import { redirect } from "next/navigation";
import { DataUnavailable } from "@/components/access-gate";
import { PageShell, SignInUnavailable } from "@/components/page-shell";
import { MarkSignedOut } from "@/components/session-gate";
import { SignInForm } from "@/components/sign-in-form";
import { SignOutButton } from "@/components/sign-out-button";
import { getCurrentSession } from "@/lib/access";
import { isSessionId } from "@/lib/signed-out";

/**
 * Sign in. `?ended=<session id>` names the session the visitor's page
 * belonged to, which is compared with the live one (ADR-009).
 */
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [session, params] = await Promise.all([getCurrentSession(), searchParams]);
  const ended = isSessionId(params.ended) ? params.ended : null;

  switch (session.state) {
    case "unconfigured":
      return <SignInUnavailable />;
    case "unavailable":
      return <DataUnavailable sessionId={null} />;
    case "active":
      // Signed in already: the home page says what this account may see.
      if (session.sessionId !== ended) redirect("/");
      // Ended on this device, but the sign-out never reached the server.
      return (
        <PageShell>
          <p>Sign-out didn&apos;t finish.</p>
          <SignOutButton sessionId={ended} primary />
        </PageShell>
      );
    case "signed_out":
      return (
        <PageShell>
          {ended ? <MarkSignedOut sessionId={ended} /> : null}
          {/* Also reached without a name, such as from a bookmark: other pages of it may be open. */}
          {session.sessionId ? <MarkSignedOut sessionId={session.sessionId} /> : null}
          <h2 className="text-xl font-semibold">Sign in</h2>
          <SignInForm />
        </PageShell>
      );
  }
}
