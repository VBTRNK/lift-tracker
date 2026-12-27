import { PageLoading } from "@/components/page-loading";

export default function RoutinesLoading() {
  return (
    <PageLoading
      title="Routine"
      activeTab="home"
      sub
      back={{ href: "/settings", pending: "Opening Settings…" }}
      status="Opening routine…"
    />
  );
}
