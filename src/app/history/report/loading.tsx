import { PageLoading } from "@/components/page-loading";

export default function MonthlyReportLoading() {
  return (
    <PageLoading
      title="Monthly report"
      activeTab="progress"
      sub
      back={{ href: "/progress", pending: "Opening Progress…" }}
    />
  );
}
