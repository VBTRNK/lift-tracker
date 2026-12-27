import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { DataUnavailable, NotOwner } from "@/components/access-gate";
import { HashScroll } from "@/components/hash-scroll";
import { HistoryList } from "@/components/history-list";
import { HistoryYearStrip } from "@/components/history-year-strip";
import { PageShell } from "@/components/page-shell";
import { localDate } from "@/domain/attendance";
import { buildYearStrip } from "@/domain/progress";
import { readAsOwner } from "@/lib/access";
import { loadHistory } from "@/lib/history";
import { oldLink } from "@/lib/history-navigation";

export const metadata: Metadata = { title: "History · Lift Tracker" };

function param(value: string | string[] | undefined): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

/**
 * History (`/history`, #85, 2b–2f, M1–M5): 12-calendar-month strip and
 * finished workouts grouped by whole month (with later-dated ones on top).
 * Reads only workouts — no weigh-ins and no routines.
 */
export default async function HistoryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const legacy = oldLink("/history", params);
  if (legacy) redirect(legacy);

  const read = await readAsOwner((supabase) => loadHistory(supabase));
  if (read.state !== "owner") return <NotOwner access={read} />;

  const history = read.data;
  if (!history.ok) return <DataUnavailable sessionId={read.sessionId} />;

  const now = new Date();
  const today = localDate(now);
  const strip = buildYearStrip(history.workouts, now);
  const workout = param(params.workout);
  const showAll = params.history === "all";
  const scrollKey = `${workout ?? ""}|${showAll ? "1" : "0"}`;

  return (
    <PageShell sessionId={read.sessionId} activeTab="history" title="History">
      {strip ? (
        <>
          <p className="absolute top-0 right-4 flex h-[62px] items-center text-meta text-muted">
            {strip.total} in 12 months
          </p>
          <HistoryYearStrip strip={strip} />
        </>
      ) : null}
      <HistoryList
        userId={read.userId}
        workouts={history.workouts}
        today={today}
        showAll={showAll}
        expandedWorkoutId={workout}
      />
      <HashScroll scrollKey={scrollKey} />
    </PageShell>
  );
}
