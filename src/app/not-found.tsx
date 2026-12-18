import Link from "next/link";

// Replaces Next.js's built-in 404 page, whose inline styles the production
// CSP blocks (style-src has no 'unsafe-inline').
export default function NotFound() {
  return (
    <main className="mx-auto flex max-w-xl flex-col gap-3 px-6 py-16">
      <h1 className="text-2xl font-semibold">Page not found</h1>
      <p>
        <Link href="/" className="underline">
          Back to Lift Tracker
        </Link>
      </p>
    </main>
  );
}
