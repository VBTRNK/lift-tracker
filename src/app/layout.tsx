import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { connection } from "next/server";
import { OfflineReady } from "@/components/offline-mode";
import "./globals.css";

export const metadata: Metadata = {
  title: "Lift Tracker",
  description:
    "A personal workout log with repeatable routines, lift records and weight trends.",
  robots: { index: false, follow: false },
  icons: { icon: "/icons/icon-192.png" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#121212" },
  ],
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Render per request so every page gets the request's CSP nonce.
  await connection();

  return (
    <html lang="en">
      <body className="min-h-dvh antialiased">
        {children}
        <OfflineReady />
      </body>
    </html>
  );
}
