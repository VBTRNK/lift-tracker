import Link from "next/link";
import { PageShell } from "@/components/page-shell";
import { buttonSecondary } from "@/components/styles";

// Replaces Next.js's built-in 404 page, whose inline styles the production
// CSP blocks (style-src has no 'unsafe-inline').
export default function NotFound() {
  return (
    <PageShell title="Page not found">
      <Link href="/" className={`${buttonSecondary} self-start`}>
        Back to Lift Tracker
      </Link>
    </PageShell>
  );
}
