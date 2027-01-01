import type { Metadata, Viewport } from "next";
import { Public_Sans } from "next/font/google";
import type { ReactNode } from "react";
import { connection } from "next/server";
import { OfflineReady } from "@/components/offline-mode";
import { WorkoutNotification } from "@/components/workout-notification";
import "./globals.css";

// Downloaded at build time and served from here, so `font-src 'self'` holds and
// the offline copy takes it along (ADR-016).
const publicSans = Public_Sans({ subsets: ["latin"], variable: "--font-public-sans" });

export const metadata: Metadata = {
  title: "Lift Tracker",
  description:
    "A personal workout log with repeatable routines, lift records and weight trends.",
  robots: { index: false, follow: false },
  icons: { icon: "/icons/loaded-bar-192.png" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0d0e0f" },
  ],
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Render per request so every page gets the request's CSP nonce.
  await connection();

  // `data-notification` tells the worker that this page, or the offline copy
  // of it, can correct the notification during a workout (ADR-002).
  return (
    <html lang="en" className={publicSans.variable} data-notification="1">
      <body className="min-h-dvh antialiased">
        {children}
        <OfflineReady />
        <WorkoutNotification />
      </body>
    </html>
  );
}
