import type { Metadata } from "next";
import { DataUnavailable, NotOwner } from "@/components/access-gate";
import { PageShell } from "@/components/page-shell";
import { WeightCheckIn } from "@/components/weight-section";
import { localDate } from "@/domain/attendance";
import { readAsOwner } from "@/lib/access";
import { loadBodyMetrics } from "@/lib/history";

export const metadata: Metadata = { title: "Weight · Lift Tracker" };

/**
 * Fast weight check-in (#16, ADR-015): reads only body metrics with zero
 * workout queries, stays on `/weight` after save, and links to
 * `/history#body-metrics` for trend and readings review.
 */
export default async function WeightPage() {
  const read = await readAsOwner((supabase) => loadBodyMetrics(supabase));
  if (read.state !== "owner") return <NotOwner access={read} />;
  if (!read.data.ok) return <DataUnavailable sessionId={read.sessionId} />;

  return (
    <PageShell sessionId={read.sessionId} activeTab="weight" title="Weight">
      <WeightCheckIn today={localDate(new Date())} metrics={read.data.rows} />
    </PageShell>
  );
}
