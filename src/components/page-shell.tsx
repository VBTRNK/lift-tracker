import type { ReactNode } from "react";

export function PageShell({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto flex max-w-xl flex-col gap-4 px-6 py-16">
      <h1 className="text-3xl font-semibold tracking-tight">Lift Tracker</h1>
      {children}
    </main>
  );
}

export function SignInUnavailable() {
  return (
    <PageShell>
      <p>Sign-in isn&apos;t available on this deployment.</p>
    </PageShell>
  );
}
