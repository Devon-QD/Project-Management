import { subscribeLive } from "@/components/live/live-connection";
import type { ImportProgressPush } from "@/lib/live/import-types";

/**
 * Browser side of large schedule imports (1.27.0): chunked upload with
 * byte progress, then a background job whose progress arrives on the live
 * stream (polling is the fallback). Cancelling stops the upload or asks the
 * server to cancel the job, which rolls back anything it was writing.
 */

const HEADERS = { "x-pmtu-import": "1" };
const POLL_MS = 2_000;

export type ImportJobKindClient = "preview" | "diff" | "apply" | "selective" | "create";

export type ImportJobSnapshot = {
  id: string;
  kind: string;
  status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
  phase: string;
  done: number;
  total: number;
  queuePosition: number;
  error: string | null;
  error_code: string | null;
  result: Record<string, unknown> | null;
};

export type ImportJobOutcome<T> =
  | { ok: true; job: ImportJobSnapshot; data: T | null }
  | {
      ok: false;
      error: string;
      code: string;
      cancelled: boolean;
      extra?: Record<string, unknown> | null;
    };

export class ImportClientError extends Error {
  constructor(
    message: string,
    readonly code = "failed",
    readonly extra?: Record<string, unknown>
  ) {
    super(message);
    this.name = "ImportClientError";
  }
}

async function json(res: Response) {
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function abortError() {
  return new ImportClientError("Cancelled.", "cancelled");
}

function putChunk(
  url: string,
  blob: Blob,
  signal: AbortSignal,
  onBytes: (n: number) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("x-pmtu-import", "1");
    xhr.setRequestHeader("content-type", "application/octet-stream");
    xhr.upload.onprogress = (e) => onBytes(e.loaded);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      let msg = `Upload failed (${xhr.status}).`;
      try {
        msg = (JSON.parse(xhr.responseText) as { error?: string }).error ?? msg;
      } catch {
        // keep the status text
      }
      reject(new ImportClientError(msg, xhr.status >= 500 ? "retry" : "upload"));
    };
    xhr.onerror = () => reject(new ImportClientError("Network error while uploading.", "retry"));
    const onAbort = () => {
      xhr.abort();
      reject(abortError());
    };
    if (signal.aborted) return onAbort();
    signal.addEventListener("abort", onAbort, { once: true });
    xhr.onloadend = () => signal.removeEventListener("abort", onAbort);
    xhr.send(blob);
  });
}

/** Upload `file` in chunks; resolves with the staged upload id. */
export async function uploadScheduleFile(
  file: File,
  opts: {
    projectId?: string | null;
    signal: AbortSignal;
    onProgress: (sent: number, total: number) => void;
  }
): Promise<{ uploadId: string; sha256: string; format: string; size: number }> {
  const start = await fetch("/api/import/uploads", {
    method: "POST",
    headers: { ...HEADERS, "content-type": "application/json" },
    body: JSON.stringify({ filename: file.name, size: file.size, projectId: opts.projectId ?? null }),
    signal: opts.signal,
  });
  const started = await json(start);
  if (!start.ok) throw new ImportClientError(String(started.error ?? "Upload refused."), "upload");
  const uploadId = String(started.uploadId);
  const chunkBytes = Number(started.chunkBytes);
  const chunks = Number(started.chunks);
  let sent = 0;
  try {
    for (let i = 0; i < chunks; i++) {
      const blob = file.slice(i * chunkBytes, Math.min(file.size, (i + 1) * chunkBytes));
      for (let attempt = 1; ; attempt++) {
        try {
          await putChunk(`/api/import/uploads/${uploadId}/chunks/${i}`, blob, opts.signal, (n) =>
            opts.onProgress(sent + n, file.size)
          );
          break;
        } catch (err) {
          const retry = err instanceof ImportClientError && err.code === "retry" && attempt < 4;
          if (!retry) throw err;
          await new Promise((r) => setTimeout(r, 500 * attempt));
        }
      }
      sent += blob.size;
      opts.onProgress(sent, file.size);
    }
    const done = await fetch(`/api/import/uploads/${uploadId}/complete`, {
      method: "POST",
      headers: HEADERS,
      signal: opts.signal,
    });
    const body = await json(done);
    if (!done.ok) throw new ImportClientError(String(body.error ?? "Upload failed."), "upload");
    return {
      uploadId,
      sha256: String(body.sha256 ?? ""),
      format: String(body.format ?? ""),
      size: Number(body.size ?? file.size),
    };
  } catch (err) {
    void discardUpload(uploadId);
    if (opts.signal.aborted) throw abortError();
    throw err;
  }
}

export async function discardUpload(uploadId: string | null | undefined) {
  if (!uploadId) return;
  try {
    await fetch(`/api/import/uploads/${uploadId}`, { method: "DELETE", headers: HEADERS });
  } catch {
    // expires on its own
  }
}

function snapshotFrom(raw: Record<string, unknown>): ImportJobSnapshot {
  return {
    id: String(raw.id),
    kind: String(raw.kind ?? ""),
    status: raw.status as ImportJobSnapshot["status"],
    phase: String(raw.phase ?? ""),
    done: Number(raw.done ?? 0),
    total: Number(raw.total ?? 0),
    queuePosition: Number(raw.queuePosition ?? 0),
    error: (raw.error as string | null) ?? null,
    error_code: (raw.error_code as string | null) ?? null,
    result: (raw.result as Record<string, unknown> | null) ?? null,
  };
}

const TERMINAL = new Set(["succeeded", "failed", "cancelled"]);

/**
 * Queue a job and follow it to the end. `onProgress` gets every update
 * (live push or poll). On success, preview/compare results are fetched.
 */
export async function runImportJob<T = unknown>(
  kind: ImportJobKindClient,
  input: Record<string, unknown>,
  opts: { signal: AbortSignal; onProgress: (job: ImportJobSnapshot) => void }
): Promise<ImportJobOutcome<T>> {
  const res = await fetch("/api/import/jobs", {
    method: "POST",
    headers: { ...HEADERS, "content-type": "application/json" },
    body: JSON.stringify({ kind, input }),
  });
  const body = await json(res);
  if (!res.ok) {
    return {
      ok: false,
      error: String(body.error ?? "Could not start the import."),
      code: String(body.code ?? "failed"),
      cancelled: false,
      extra: body,
    };
  }
  let job = snapshotFrom(body.job as Record<string, unknown>);
  opts.onProgress(job);

  const final = await new Promise<ImportJobSnapshot>((resolve) => {
    let finished = false;
    let cancelSent = false;
    const finish = (j: ImportJobSnapshot) => {
      if (finished) return;
      finished = true;
      unsubscribe();
      clearInterval(poll);
      opts.signal.removeEventListener("abort", onAbort);
      resolve(j);
    };
    const update = (j: ImportJobSnapshot) => {
      // A poll and a live push can both be in flight: one that lands after
      // the end must not report progress again (it would reopen the
      // wizard's progress dialog over the refreshed page).
      if (finished) return;
      job = j;
      opts.onProgress(j);
      if (TERMINAL.has(j.status)) finish(j);
    };
    const unsubscribe = subscribeLive((msg) => {
      if (msg.type !== "import" || msg.job.jobId !== job.id) return;
      const p: ImportProgressPush = msg.job;
      if (TERMINAL.has(p.status)) {
        // The row holds the result: read it once.
        void refresh();
        return;
      }
      update({
        ...job,
        status: p.status,
        phase: p.phase,
        done: p.done,
        total: p.total,
        queuePosition: p.queuePosition ?? job.queuePosition,
      });
    });
    const refresh = async () => {
      try {
        const r = await fetch(`/api/import/jobs/${job.id}`, { cache: "no-store" });
        if (r.status === 404) {
          finish({ ...job, status: "failed", error: "The import job was lost. Try again." });
          return;
        }
        if (!r.ok) return;
        const b = await json(r);
        update(snapshotFrom(b.job as Record<string, unknown>));
      } catch {
        // offline for a moment: keep polling
      }
    };
    const poll = setInterval(() => void refresh(), POLL_MS);
    const onAbort = () => {
      if (cancelSent) return;
      cancelSent = true;
      opts.onProgress({ ...job, phase: "cancelling" });
      void fetch(`/api/import/jobs/${job.id}/cancel`, { method: "POST", headers: HEADERS })
        .then(() => refresh())
        .catch(() => undefined);
    };
    if (opts.signal.aborted) onAbort();
    else opts.signal.addEventListener("abort", onAbort, { once: true });
    void refresh();
  });

  if (final.status !== "succeeded") {
    return {
      ok: false,
      error: final.error ?? (final.status === "cancelled" ? "Cancelled. Nothing was saved." : "Import failed."),
      code: final.error_code ?? final.status,
      cancelled: final.status === "cancelled",
      extra: final.result,
    };
  }
  let data: T | null = null;
  if (final.result && typeof final.result.file === "string") {
    const r = await fetch(`/api/import/jobs/${final.id}/result`, { cache: "no-store" });
    if (!r.ok) {
      return { ok: false, error: "Could not load the import result.", code: "result", cancelled: false };
    }
    data = (await r.json()) as T;
  }
  return { ok: true, job: final, data };
}

const MB = 1024 * 1024;
const fmtMb = (n: number) => `${(n / MB).toFixed(n >= 10 * MB ? 0 : 1)} MB`;
const fmtN = (n: number) => n.toLocaleString("en");

/** Dialog text and overall percent for a job update. */
export function describeJobProgress(
  job: ImportJobSnapshot,
  flow: "preview" | "write"
): { status: string; pct: number } {
  const frac = job.total > 0 ? Math.min(1, job.done / job.total) : 0;
  // preview: upload owns 0–40, the job 40–98. write: the job owns 0–99.
  const span = (from: number, to: number) => Math.round(from + (to - from) * frac);
  const base = flow === "preview" ? 40 : 0;
  switch (job.phase) {
    case "queued":
      return {
        status:
          job.queuePosition > 0
            ? `Waiting for ${job.queuePosition} other import${job.queuePosition === 1 ? "" : "s"} to finish…`
            : "Starting…",
        pct: base + 1,
      };
    case "unpack":
      return { status: `Unpacking ZIP… ${job.done ? fmtMb(job.done) : ""}`.trim(), pct: base + 3 };
    case "convert":
      return { status: "Converting .mpp to Project XML (large files take a minute)…", pct: base + 6 };
    case "parse":
      return {
        status: job.total ? `Reading schedule… ${fmtMb(job.done)} of ${fmtMb(job.total)}` : "Reading schedule…",
        pct: flow === "preview" ? span(50, 90) : span(5, 30),
      };
    case "validate":
      return { status: `Checking ${fmtN(job.total)} tasks…`, pct: 94 };
    case "compare":
      return { status: `Comparing ${fmtN(job.total)} tasks with the project…`, pct: 60 };
    case "apply":
      return { status: `Building ${fmtN(job.total)} tasks…`, pct: 35 };
    case "save":
      return {
        status: job.total ? `Saving ${fmtN(job.done)} of ${fmtN(job.total)} records…` : "Saving…",
        pct: span(40, 99),
      };
    case "cancelling":
      return { status: "Cancelling — rolling back anything written…", pct: 99 };
    case "done":
      return { status: "Done", pct: 100 };
    default:
      return { status: "Working…", pct: base + 2 };
  }
}

export function describeUploadProgress(sent: number, total: number) {
  return {
    status: `Uploading ${fmtMb(sent)} of ${fmtMb(total)}…`,
    pct: Math.round(40 * (total ? sent / total : 0)),
  };
}
