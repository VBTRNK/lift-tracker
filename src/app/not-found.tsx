import Link from "next/link";
import { PageShell } from "@/components/page-shell";
import { buttonQuiet } from "@/components/styles";

// Replaces Next.js's built-in 404 page, whose inline styles the production
// CSP blocks (style-src has no 'unsafe-inline').
export default function NotFound() {
  return (
    <PageShell>
      <h2 className="text-xl font-semibold">Page not found</h2>
      <Link href="/" className={`${buttonQuiet} self-start`}>
        Back to Lift Tracker
      </Link>
    </PageShell>
  );
}
