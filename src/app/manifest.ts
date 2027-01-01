import type { MetadataRoute } from "next";

// Served at /manifest.webmanifest without credentials, like the icons, because
// Chrome fetches the manifest without cookies (ADR-009).
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Lift Tracker",
    short_name: "Lifts",
    description: "A personal workout log with repeatable routines, lift records and weight trends.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#0d0e0f",
    theme_color: "#0d0e0f",
    icons: [
      { src: "/icons/loaded-bar-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/loaded-bar-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/loaded-bar-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
