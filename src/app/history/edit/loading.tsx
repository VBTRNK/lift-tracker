import { PageLoading } from "@/components/page-loading";

export default function EditLoading() {
  return (
    <PageLoading
      title="Edit workout"
      activeTab="history"
      sub
      back={{ href: "/history", pending: "Opening History…" }}
      status="Opening workout…"
    />
  );
}
