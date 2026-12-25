"use server";

import { getAccess } from "@/lib/access";
import { exportReaders, exportWith, type ExportResult } from "@/lib/export-action";

export type { ExportResult };

/**
 * Exports full paged history and body metrics as either an AI-ready Markdown
 * digest (`30d` / `90d` / `all`) or a full lossless JSON backup (#37, W4-1).
 * Live-only, session-bound (ADR-009), owner-only (ADR-005, ADR-012).
 */
export async function exportHistory(request: unknown, sessionId: unknown): Promise<ExportResult> {
  return exportWith(request, new Date(), () => getAccess(sessionId), exportReaders);
}
