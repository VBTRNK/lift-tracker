import { OfflineApp } from "@/components/offline-app";

/**
 * The page the phone keeps for use without signal (ADR-002, ADR-013). Its
 * HTML is the same for everyone: no session, no data. The script fills it from the
 * snapshot on the phone.
 */
export default function OfflinePage() {
  return <OfflineApp />;
}
