import { redirect } from "next/navigation";
import { DataUnavailable } from "@/components/access-gate";
import { PageShell, SignInUnavailable } from "@/components/page-shell";
import { AskAboutSessions, MarkSignedOut } from "@/components/session-gate";
import { SignInForm } from "@/components/sign-in-form";
import { SignOutButton } from "@/components/sign-out-button";
import { heading } from "@/components/styles";
import { getCurrentSession } from "@/lib/access";
import { askedSessions, isSessionId } from "@/lib/signed-out";

/**
 * Sign in. `?ended=<session id>` names the session the visitor's page
 * belonged to, which is compared with the live one (ADR-009). `?was=<session
 * id>`, at most twice, names one that is over only if nobody is signed in now.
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
    case "signed_out": {
      const named = [ended, ...askedSessions(params.was), session.sessionId];
      const over = [...new Set(named.filter((id) => id !== null))];
      return (
        <PageShell>
          {/* The cookies may name one too, such as from a bookmark: other pages of it may be open. */}
          {over.map((id) => (
            <MarkSignedOut key={id} sessionId={id} />
          ))}
          {over.length === 0 ? <AskAboutSessions /> : null}
          <h2 className={heading}>Sign in</h2>
          <SignInForm />
        </PageShell>
      );
    }
  }
}
