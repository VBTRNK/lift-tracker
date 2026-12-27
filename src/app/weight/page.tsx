import type { Metadata } from "next";
import { DataUnavailable, NotOwner } from "@/components/access-gate";
import { PageShell } from "@/components/page-shell";
import { WeightSection } from "@/components/weight-section";
import { localDate } from "@/domain/attendance";
import { readAsOwner } from "@/lib/access";
import { loadBodyMetrics } from "@/lib/history";

export const metadata: Metadata = { title: "Weight · Lift Tracker" };

/**
 * Weight and waist (#16, #85, ADR-015): logging, the trend and every weigh-in.
 * Reads only body metrics, no workouts.
 */
export default async function WeightPage() {
  const read = await readAsOwner((supabase) => loadBodyMetrics(supabase));
  if (read.state !== "owner") return <NotOwner access={read} />;
  if (!read.data.ok) return <DataUnavailable sessionId={read.sessionId} />;

  return (
    <PageShell sessionId={read.sessionId} activeTab="weight" title="Weight">
      <WeightSection rendered={localDate(new Date())} metrics={read.data.rows} />
    </PageShell>
  );
}
