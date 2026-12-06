/**
 * Schedule import job progress over the live stream (1.27.0). Workers
 * publish on IMPORT_CHANNEL; every worker's LISTEN hands the push to its
 * open streams, and only the person who started the job receives it.
 */
export const IMPORT_CHANNEL = "pm_tu_import";

export type ImportJobStatus =
  | "queued"
  | "running"
  | "succeeded"
  | "failed"
  | "cancelled";

export type ImportProgressPush = {
  jobId: string;
  orgId: string;
  userId: string;
  kind: string;
  status: ImportJobStatus;
  phase: string;
  /** Units done / total in this phase (bytes, tasks or rows); total 0 = unknown. */
  done: number;
  total: number;
  /** Jobs ahead of this one while queued. */
  queuePosition?: number;
  message?: string;
};

export function parseImportPush(raw: unknown): ImportProgressPush | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (
    typeof r.jobId !== "string" ||
    typeof r.orgId !== "string" ||
    typeof r.userId !== "string" ||
    typeof r.status !== "string"
  ) {
    return null;
  }
  return {
    jobId: r.jobId,
    orgId: r.orgId,
    userId: r.userId,
    kind: String(r.kind ?? ""),
    status: r.status as ImportJobStatus,
    phase: String(r.phase ?? ""),
    done: Number(r.done) || 0,
    total: Number(r.total) || 0,
    queuePosition:
      r.queuePosition == null ? undefined : Number(r.queuePosition) || 0,
    message: typeof r.message === "string" ? r.message.slice(0, 2000) : undefined,
  };
}
