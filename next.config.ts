import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // `next dev` would otherwise append a managed block to AGENTS.md, which
  // stays agent-neutral (docs/decisions.md, ADR-002).
  agentRules: false,
  poweredByHeader: false,
};

export default nextConfig;
