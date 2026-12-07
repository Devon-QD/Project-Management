import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import type { SessionPayload } from "@/lib/auth/session";
import { logAudit } from "@/lib/audit/log";
import { fanoutImport } from "@/lib/live/hub";
import {
  IMPORT_CHANNEL,
  type ImportJobStatus,
  type ImportProgressPush,
} from "@/lib/live/import-types";
import { getDataBackend, getDb, type Db } from "@/lib/persistence/db";
import {
  commitRamChange,
  ensureSqlSotHydrated,
  RamChangeAbortedError,
  refreshStaleCollections,
  requestFinished,
  requestStarted,
} from "@/lib/persistence/sync";
import { hasPermission } from "@/lib/permissions/check";
import { createProjectFromWizard, getProject } from "@/modules/projects/store";
import { BLANK_TEMPLATE_ID } from "@/modules/projects/template-ids";
import { projectForSession } from "@/modules/projects/resolve";
import { applyCanonical, resolveProgressFrom } from "@/modules/schedule/import/apply";
import { detectImportFormatOnly, XML_SNIFF_BYTES } from "@/modules/schedule/import/detect";
import { diffScheduleImport } from "@/modules/schedule/import/diff";
import { importLimits } from "@/modules/schedule/import/limits";
import { convertMpxjFileAsync } from "@/modules/schedule/import/mpp-sidecar";
import { parseMspProjectStream } from "@/modules/schedule/import/msp-xml";
import { parseSchedule } from "@/modules/schedule/import/parse";
import {
  attachResourceUids,
  blockingValidationError,
  parseCsvRemap,
  previewFrom,
} from "@/modules/schedule/import/preview";
import {
  applyScheduleDiffSelection,
  scheduleDiffSelectionSchema,
  type ScheduleDiffSelection,
} from "@/modules/schedule/import/selective-apply";
import {
  completeStagedUpload,
  deleteStagedUpload,
  getStagedUpload,
  stagedFilePath,
  stagedWorkPath,
  StagingError,
  type StagedUploadMeta,
} from "@/modules/schedule/import/staging";
import { findImportBatchBySha } from "@/modules/schedule/import/store";
import {
  IMPORT_MODES,
  isMpxjConvertFormat,
  REPLACE_CONFIRM_TEXT,
  type CanonicalSchedule,
  type CsvRemap,
  type ImportFormat,
  type ImportMode,
} from "@/modules/schedule/import/types";
import {
  extractZipEntry,
  pickScheduleEntry,
  readZipDirectory,
  ZipRejectedError,
} from "@/modules/schedule/import/zip-extract";

/**
 * Schedule import jobs (1.27.0).
 *
 * Parsing and saving a large schedule runs here, outside the request that
 * asked for it: the request queues a job and returns its id at once. Jobs
 * run one at a time across the cluster by default (PM_TU_IMPORT_CONCURRENCY)
 * so an import cannot tie up every app worker. Progress goes to the owner's
 * live stream (`event: import`) and to the `schedule_import_jobs` row for polling.
 * Cancelling stops between batches; apply jobs then roll back their single
 * transaction and RAM (see commitRamChange), leaving no partial records.
 */

export type ImportJobKind = "preview" | "diff" | "apply" | "selective" | "create";
export const IMPORT_JOB_KINDS: readonly ImportJobKind[] = [
  "preview",
  "diff",
  "apply",
  "selective",
  "create",
];

export type ImportJobInput = {
  uploadId: string;
  projectId?: string | null;
  csvRemap?: CsvRemap;
  mode?: ImportMode;
  replaceConfirm?: string;
  assignOutlineNumbers?: boolean;
  selection?: ScheduleDiffSelection;
  name?: string;
  code?: string;
  /** The user confirmed importing a file already imported into the project. */
  allowDuplicate?: boolean;
  /** Who keeps progress on this project (1.49.0): file | app. */
  progressFrom?: "file" | "app";
  /** The update's data date (YYYY-MM-DD), or null for none; absent = the file's. */
  dataDate?: string | null;
  /** "Update n" (1.49.0); absent = the next number. */
  updateNo?: number;
};

/** The update fields of a job, for the apply steps. */
function updateOf(job: ImportJobInput) {
  return {
    progressFrom: job.progressFrom,
    dataDate: job.dataDate,
    updateNo: job.updateNo,
  };
}

/** Session fields a job needs after its request has finished. */
/**
 * The submitter's session as it was at submit, kept with the job so the
 * worker can re-check access when it runs. Keep every field the permission
 * checks read (status: hasPermission refuses anything not "active").
 */
type JobActor = Pick<
  SessionPayload,
  | "sub"
  | "email"
  | "full_name"
  | "org_id"
  | "role_id"
  | "role_name"
  | "role_ids"
  | "role_names"
  | "status"
  | "mfa_required"
  | "mfa_ok"
  | "sid"
>;

export type ImportJobRow = {
  id: string;
  org_id: string;
  user_id: string;
  project_id: string | null;
  kind: ImportJobKind;
  status: ImportJobStatus;
  phase: string;
  done: number;
  total: number;
  upload_id: string | null;
  file_sha256: string | null;
  dedupe_key: string | null;
  input: { job: ImportJobInput; actor: JobActor } | null;
  result: Record<string, unknown> | null;
  error: string | null;
  error_code: string | null;
  cancel_requested: boolean;
  worker: string | null;
  heartbeat_at: string;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
};

/** What the browser sees: never the stored session snapshot. */
export type ImportJobView = Omit<ImportJobRow, "input" | "worker" | "dedupe_key"> & {
  queuePosition: number;
};

export class ImportJobError extends Error {
  constructor(
    message: string,
    readonly code = "invalid",
    readonly status = 400,
    readonly extra?: Record<string, unknown>
  ) {
    super(message);
    this.name = "ImportJobError";
  }
}

const STALE_MS = 45_000;
const TICK_MS = 1_500;
const CLAIM_LOCK_KEY = 725_100_250;
const RESULT_FILE = /^(preview|diff)\.json$/;
/** Jobs one user may have queued or running at once. */
const MAX_ACTIVE_PER_USER = 3;

// ---------------------------------------------------------------- store

type JobStore = {
  insert(row: ImportJobRow): Promise<{ id: string; existing: boolean }>;
  get(id: string): Promise<ImportJobRow | null>;
  update(id: string, patch: Partial<ImportJobRow>, onlyIfStatus?: ImportJobStatus[]): Promise<boolean>;
  /** Claim the oldest queued job if it is ours and a slot is free. */
  claim(concurrency: number): Promise<ImportJobRow | null>;
  /** Refresh our heartbeats; returns ids of our running jobs asked to cancel. */
  heartbeat(): Promise<{ cancelIds: string[]; queued: number }>;
  queuePosition(row: ImportJobRow): Promise<number>;
  activeForUser(orgId: string, userId: string): Promise<number>;
};

type JobsGlobal = {
  memory: Map<string, ImportJobRow>;
  running: Map<string, { ac: AbortController; org_id: string; user_id: string }>;
  timer: NodeJS.Timeout | null;
  pumping: Promise<void> | null;
  lastPosition: Map<string, number>;
  /**
   * This process's name in the queue. Kept with the rest of the state, not
   * in a module constant: Next can load this module more than once in one
   * process, and every copy must claim and heartbeat the same jobs.
   */
  workerId: string;
};

const JOBS_KEY = Symbol.for("pm-tu.import-jobs");

function jobsGlobal(): JobsGlobal {
  const g = globalThis as typeof globalThis & { [JOBS_KEY]?: JobsGlobal };
  g[JOBS_KEY] ??= {
    memory: new Map(),
    running: new Map(),
    timer: null,
    pumping: null,
    lastPosition: new Map(),
    workerId: `${os.hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`,
  };
  return g[JOBS_KEY]!;
}

const COLS: (keyof ImportJobRow)[] = [
  "id",
  "org_id",
  "user_id",
  "project_id",
  "kind",
  "status",
  "phase",
  "done",
  "total",
  "upload_id",
  "file_sha256",
  "dedupe_key",
  "input",
  "result",
  "error",
  "error_code",
  "cancel_requested",
  "worker",
  "heartbeat_at",
  "created_at",
  "started_at",
  "finished_at",
];
const JSON_COLS = new Set<keyof ImportJobRow>(["input", "result"]);

function fromSql(r: Record<string, unknown>): ImportJobRow {
  const iso = (v: unknown) =>
    v == null ? null : v instanceof Date ? v.toISOString() : String(v);
  const json = (v: unknown) =>
    v == null ? null : typeof v === "string" ? JSON.parse(v) : v;
  return {
    ...(r as unknown as ImportJobRow),
    done: Number(r.done ?? 0),
    total: Number(r.total ?? 0),
    input: json(r.input),
    result: json(r.result),
    cancel_requested: Boolean(r.cancel_requested),
    heartbeat_at: iso(r.heartbeat_at) ?? new Date().toISOString(),
    created_at: iso(r.created_at) ?? new Date().toISOString(),
    started_at: iso(r.started_at),
    finished_at: iso(r.finished_at),
  };
}

function sqlStore(db: Db): JobStore {
  return {
    async insert(row) {
      const vals = COLS.map((c) =>
        JSON_COLS.has(c) && row[c] != null ? JSON.stringify(row[c]) : row[c]
      );
      try {
        await db.query(
          `INSERT INTO schedule_import_jobs (${COLS.join(", ")}) VALUES (${COLS.map((_, i) => `$${i + 1}`).join(", ")})`,
          vals
        );
        return { id: row.id, existing: false };
      } catch (err) {
        if (row.dedupe_key && /duplicate key|unique/i.test((err as Error).message)) {
          const { rows } = await db.query<{ id: string }>(
            "SELECT id FROM schedule_import_jobs WHERE dedupe_key = $1 AND status IN ('queued', 'running') LIMIT 1",
            [row.dedupe_key]
          );
          if (rows[0]) return { id: rows[0].id, existing: true };
        }
        throw err;
      }
    },
    async get(id) {
      const { rows } = await db.query("SELECT * FROM schedule_import_jobs WHERE id = $1", [id]);
      return rows[0] ? fromSql(rows[0]) : null;
    },
    async update(id, patch, onlyIfStatus) {
      const keys = Object.keys(patch) as (keyof ImportJobRow)[];
      if (!keys.length) return true;
      const vals: unknown[] = keys.map((k) =>
        JSON_COLS.has(k) && patch[k] != null ? JSON.stringify(patch[k]) : patch[k]
      );
      let sql = `UPDATE schedule_import_jobs SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(", ")} WHERE id = $1`;
      if (onlyIfStatus?.length) {
        vals.push(onlyIfStatus);
        sql += ` AND status = ANY($${vals.length + 1}::text[])`;
      }
      const { rows } = await db.query<{ id: string }>(`${sql} RETURNING id`, [id, ...vals]);
      return rows.length > 0;
    },
    async claim(concurrency) {
      return db.transaction(async (tx) => {
        await tx.query("SELECT pg_advisory_xact_lock($1)", [CLAIM_LOCK_KEY]);
        await tx.query(
          `UPDATE schedule_import_jobs SET status = 'failed', error_code = 'interrupted',
             error = 'The server restarted while this import was running. Nothing was saved; start it again.',
             finished_at = now()
           WHERE status IN ('queued', 'running') AND heartbeat_at < now() - ($1::int * interval '1 millisecond')`,
          [STALE_MS]
        );
        const running = await tx.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM schedule_import_jobs WHERE status = 'running'"
        );
        if ((running.rows[0]?.n ?? 0) >= concurrency) return null;
        const next = await tx.query(
          "SELECT * FROM schedule_import_jobs WHERE status = 'queued' ORDER BY created_at, id LIMIT 1"
        );
        const row = next.rows[0];
        if (!row || row.worker !== jobsGlobal().workerId) return null;
        await tx.query(
          "UPDATE schedule_import_jobs SET status = 'running', started_at = now(), heartbeat_at = now() WHERE id = $1",
          [row.id]
        );
        return { ...fromSql(row), status: "running" as const };
      });
    },
    async heartbeat() {
      const { rows } = await db.query<{ id: string; status: string; cancel_requested: boolean }>(
        `UPDATE schedule_import_jobs SET heartbeat_at = now()
         WHERE worker = $1 AND status IN ('queued', 'running')
         RETURNING id, status, cancel_requested`,
        [jobsGlobal().workerId]
      );
      return {
        cancelIds: rows.filter((r) => r.status === "running" && r.cancel_requested).map((r) => r.id),
        queued: rows.filter((r) => r.status === "queued").length,
      };
    },
    async queuePosition(row) {
      const { rows } = await db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM schedule_import_jobs
         WHERE status = 'running' OR (status = 'queued' AND (created_at, id) < ($1::timestamptz, $2))`,
        [row.created_at, row.id]
      );
      return rows[0]?.n ?? 0;
    },
    async activeForUser(orgId, userId) {
      const { rows } = await db.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM schedule_import_jobs WHERE org_id = $1 AND user_id = $2 AND status IN ('queued', 'running')",
        [orgId, userId]
      );
      return rows[0]?.n ?? 0;
    },
  };
}

function memoryStore(): JobStore {
  const m = jobsGlobal().memory;
  const active = (r: ImportJobRow) => r.status === "queued" || r.status === "running";
  return {
    async insert(row) {
      if (row.dedupe_key) {
        for (const r of m.values()) {
          if (active(r) && r.dedupe_key === row.dedupe_key) return { id: r.id, existing: true };
        }
      }
      m.set(row.id, { ...row });
      return { id: row.id, existing: false };
    },
    async get(id) {
      const r = m.get(id);
      return r ? { ...r } : null;
    },
    async update(id, patch, onlyIfStatus) {
      const r = m.get(id);
      if (!r) return false;
      if (onlyIfStatus?.length && !onlyIfStatus.includes(r.status)) return false;
      Object.assign(r, patch);
      return true;
    },
    async claim(concurrency) {
      const rows = [...m.values()];
      if (rows.filter((r) => r.status === "running").length >= concurrency) return null;
      const next = rows
        .filter((r) => r.status === "queued")
        .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))[0];
      if (!next) return null;
      next.status = "running";
      next.started_at = new Date().toISOString();
      return { ...next };
    },
    async heartbeat() {
      const cancelIds: string[] = [];
      let queued = 0;
      for (const r of m.values()) {
        if (r.status === "running" && r.cancel_requested) cancelIds.push(r.id);
        if (r.status === "queued") queued++;
      }
      return { cancelIds, queued };
    },
    async queuePosition(row) {
      let n = 0;
      for (const r of m.values()) {
        if (r.status === "running") n++;
        else if (
          r.status === "queued" &&
          (r.created_at < row.created_at || (r.created_at === row.created_at && r.id < row.id))
        ) {
          n++;
        }
      }
      return n;
    },
    async activeForUser(orgId, userId) {
      let n = 0;
      for (const r of m.values()) if (active(r) && r.org_id === orgId && r.user_id === userId) n++;
      return n;
    },
  };
}

async function store(): Promise<JobStore> {
  if (getDataBackend() === "memory") return memoryStore();
  return sqlStore(await getDb());
}

// ---------------------------------------------------------------- progress

async function publish(row: ImportJobRow, extra?: Partial<ImportProgressPush>) {
  const push: ImportProgressPush = {
    jobId: row.id,
    orgId: row.org_id,
    userId: row.user_id,
    kind: row.kind,
    status: row.status,
    phase: row.phase,
    done: row.done,
    total: row.total,
    message: row.error ?? undefined,
    ...extra,
  };
  try {
    if (getDataBackend() !== "memory") {
      const db = await getDb();
      if (db.kind === "pg") {
        // Every worker's LISTEN (this one included) fans it out.
        await db.query("SELECT pg_notify($1, $2)", [IMPORT_CHANNEL, JSON.stringify(push)]);
        return;
      }
    }
    fanoutImport(push);
  } catch (err) {
    console.warn("[import-jobs] progress publish failed:", (err as Error).message);
  }
}

/** Throttled phase/progress reporting: live push ≤ 4/s, row update ≤ 1/s. */
class Reporter {
  private lastPush = 0;
  private lastWrite = 0;
  private writing: Promise<unknown> = Promise.resolve();
  private phaseStart = performance.now();
  /** Wall time per phase, ms (kept on the result and in the server log). */
  readonly timings: Record<string, number> = {};
  constructor(
    private readonly row: ImportJobRow,
    private readonly st: JobStore
  ) {}
  /** Close the current phase's clock. */
  lap() {
    const now = performance.now();
    const cur = this.row.phase;
    if (cur && cur !== "queued") {
      this.timings[cur] = Math.round((this.timings[cur] ?? 0) + now - this.phaseStart);
    }
    this.phaseStart = now;
  }
  phase(phase: string, total = 0) {
    this.lap();
    this.row.phase = phase;
    this.row.done = 0;
    this.row.total = total;
    this.flush(true);
  }
  progress(done: number, total = this.row.total) {
    this.row.done = done;
    this.row.total = total;
    this.flush(false);
  }
  private flush(force: boolean) {
    const now = Date.now();
    if (force || now - this.lastPush >= 250) {
      this.lastPush = now;
      void publish(this.row);
    }
    if (force || now - this.lastWrite >= 1000) {
      this.lastWrite = now;
      const { phase, done, total } = this.row;
      this.writing = this.writing
        .then(() => this.st.update(this.row.id, { phase, done, total }))
        .catch(() => undefined);
    }
  }
  async settled() {
    await this.writing;
  }
}

// ---------------------------------------------------------------- source → parsed

type Parsed = { parsed: CanonicalSchedule; filename: string; format: ImportFormat };

function readHead(file: string) {
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.alloc(Math.min(XML_SNIFF_BYTES, fs.fstatSync(fd).size));
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    return new Uint8Array(buf.buffer, buf.byteOffset, n);
  } finally {
    fs.closeSync(fd);
  }
}

function throwIfCancelled(signal: AbortSignal) {
  if (signal.aborted) throw new RamChangeAbortedError();
}

async function parseStaged(
  meta: StagedUploadMeta,
  input: ImportJobInput,
  signal: AbortSignal,
  rep: Reporter
): Promise<Parsed> {
  const limits = importLimits();
  let file = stagedFilePath(meta);
  let filename = meta.filename;
  let format: ImportFormat;
  if (meta.format === "zip") {
    rep.phase("unpack");
    const entry = pickScheduleEntry(readZipDirectory(file, limits.zip), limits.zip);
    const ext = (entry.name.split(".").pop() ?? "xml").toLowerCase();
    const out = stagedWorkPath(meta, `unzipped.${ext}`);
    if (!fs.existsSync(out) || fs.statSync(out).size !== entry.uncompressedSize) {
      rep.phase("unpack", entry.uncompressedSize);
      await extractZipEntry(file, entry, out, {
        signal,
        onBytes: (n) => rep.progress(n),
      });
    }
    file = out;
    filename = path.basename(entry.name);
    const detected = detectImportFormatOnly(filename, readHead(out));
    if (!detected.ok) throw new ImportJobError(detected.error, "unsupported_format");
    if (!["msp_xml", "mpp", "mpt"].includes(detected.format)) {
      throw new ImportJobError(
        "The file in the ZIP is not Microsoft Project XML, .mpp or .mpt.",
        "unsupported_format"
      );
    }
    format = detected.format;
  } else {
    format = meta.format as ImportFormat;
  }
  throwIfCancelled(signal);

  let xmlFile: string | null = format === "msp_xml" ? file : null;
  if (isMpxjConvertFormat(format) && (format === "mpp" || format === "mpt")) {
    rep.phase("convert");
    const out = stagedWorkPath(meta, "converted.xml");
    if (!fs.existsSync(out)) {
      const tmp = stagedWorkPath(meta, `converting.${randomUUID()}.xml`);
      const extIn = format === "mpt" ? "mpt" : "mpp";
      // MPXJ sniffs by extension: give it one that matches.
      const input = file.endsWith(`.${extIn}`) ? file : stagedWorkPath(meta, `source.${extIn}`);
      if (input !== file && !fs.existsSync(input)) fs.linkSync(file, input);
      const converted = await convertMpxjFileAsync(input, tmp, {
        signal,
        heapMb: limits.javaHeapMb,
        inputBytes: fs.statSync(file).size,
      });
      if (!converted.ok) {
        fs.rmSync(tmp, { force: true });
        if (converted.cancelled) throw new RamChangeAbortedError();
        throw new ImportJobError(converted.error, "convert_failed", 422);
      }
      fs.renameSync(tmp, out);
    }
    xmlFile = out;
  }

  if (xmlFile) {
    const size = fs.statSync(xmlFile).size;
    rep.phase("parse", size);
    let parsed = await parseMspProjectStream(
      fs.createReadStream(xmlFile, { highWaterMark: 1024 * 1024 }),
      {
        signal,
        maxTasks: limits.maxTasks,
        onProgress: ({ bytes }) => rep.progress(bytes, size),
      }
    );
    if (format !== "msp_xml") {
      parsed = {
        ...parsed,
        format,
        recomputed: [
          {
            field: format === "mpp" ? "native_mpp" : `mpxj_${format}`,
            reason: `Converted from ${format} via Java MPXJ sidecar to MSPDI XML, then this wizard.`,
          },
          ...parsed.recomputed,
        ],
      };
    }
    if (!parsed.tasks.length) {
      throw new ImportJobError(parsed.warnings[0] ?? "No tasks found in the file.", "no_tasks", 422);
    }
    return { parsed, filename, format };
  }

  // Formats parsed whole (CSV, Excel, XER, P6 XML, other MPXJ formats):
  // staging already capped them at the buffered limit.
  rep.phase("parse");
  const bytes = new Uint8Array(await fs.promises.readFile(file));
  throwIfCancelled(signal);
  const res = parseSchedule(filename, bytes, { csvRemap: parseCsvRemap(input.csvRemap) });
  if (!res.ok) throw new ImportJobError(res.error, "parse_failed", 422);
  return { parsed: res.parsed, filename, format: res.format };
}

// ---------------------------------------------------------------- run

function writeResultFile(meta: StagedUploadMeta, name: "preview.json" | "diff.json", value: unknown) {
  const file = stagedWorkPath(meta, name);
  const tmp = `${file}.${randomUUID()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function canImportInto(actor: JobActor, projectId: string) {
  const session = actor as SessionPayload;
  return (
    hasPermission(session, "schedule.import", { projectId }) &&
    Boolean(projectForSession(session, projectId))
  );
}

function tryRevalidate(paths: string[]) {
  // Outside a request Next may refuse; pages read live data anyway.
  void import("next/cache")
    .then(({ revalidatePath }) => {
      for (const p of paths) {
        try {
          revalidatePath(p);
        } catch {
          // no request context
        }
      }
    })
    .catch(() => undefined);
}

async function execute(
  row: ImportJobRow,
  signal: AbortSignal,
  rep: Reporter
): Promise<Record<string, unknown>> {
  const { job, actor } = row.input!;
  const owner = { org_id: row.org_id, user_id: row.user_id };
  const meta = getStagedUpload(job.uploadId, owner);
  if (meta.status !== "complete") throw new ImportJobError("Upload is not finished.", "upload_incomplete", 409);
  const projectId = job.projectId ?? null;
  if (projectId && !canImportInto(actor, projectId)) {
    throw new ImportJobError("You can no longer import into this project.", "forbidden", 403);
  }

  const { parsed, filename } = await parseStaged(meta, job, signal, rep);
  throwIfCancelled(signal);
  const actorRef = { id: actor.sub, name: actor.full_name };
  const sha = meta.sha256 ?? null;

  if (row.kind === "preview") {
    rep.phase("validate", parsed.tasks.length);
    const preview = attachResourceUids(previewFrom(parsed, filename, ""), parsed);
    writeResultFile(meta, "preview.json", {
      ...preview,
      uploadId: meta.id,
      fileSha256: sha,
      maxTasks: importLimits().maxTasks,
      duplicateOf:
        projectId && sha ? summarizeBatch(findImportBatchBySha(projectId, sha)) : null,
    });
    return { file: "preview.json", taskCount: parsed.tasks.length, canApply: preview.canApply };
  }

  // Everything below reads or writes live data: make sure it is current.
  await ensureSqlSotHydrated();
  await refreshStaleCollections();

  if (row.kind === "diff") {
    if (!projectId) throw new ImportJobError("Choose a project to compare with.");
    rep.phase("compare", parsed.tasks.length);
    const diff = diffScheduleImport({
      projectId,
      parsed,
      assignOutlineNumbers: job.assignOutlineNumbers,
      progressFrom: resolveProgressFrom(projectId, job.progressFrom),
    });
    writeResultFile(meta, "diff.json", { diff, format: parsed.format });
    return { file: "diff.json" };
  }

  const blocked = blockingValidationError(parsed);
  if (blocked) throw new ImportJobError(blocked, "validation_failed", 422);

  if ((row.kind === "apply" || row.kind === "selective") && projectId && sha && !job.allowDuplicate) {
    const dup = findImportBatchBySha(projectId, sha);
    if (dup) {
      throw new ImportJobError(
        `This exact file was already imported into this project (${dup.filename}, ${new Date(dup.created_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })} UTC by ${dup.created_by_name}). Import it again only if you mean to.`,
        "duplicate_file",
        409,
        { duplicateOf: summarizeBatch(dup) }
      );
    }
  }

  const saveOpts = {
    actor: {
      actor_id: actor.sub,
      actor_name: actor.full_name,
      actor_email: actor.email ?? null,
      actor_role: actor.role_name ?? null,
      org_id: actor.org_id,
      ip: null,
      user_agent: null,
      session_id: actor.sid ?? null,
      request_id: null,
    },
    signal,
    onWriteStart: (total: number) => rep.phase("save", total),
    onProgress: (done: number, total: number) => rep.progress(done, total),
  };

  if (row.kind === "apply") {
    if (!projectId) throw new ImportJobError("Choose a project.");
    const mode = IMPORT_MODES.includes(job.mode as ImportMode) ? (job.mode as ImportMode) : "append";
    if (mode === "replace" && job.replaceConfirm !== REPLACE_CONFIRM_TEXT) {
      throw new ImportJobError(`Replace schedule requires typing ${REPLACE_CONFIRM_TEXT} to confirm.`);
    }
    rep.phase("apply", parsed.tasks.length);
    const result = await commitRamChange(
      () =>
        applyCanonical({
          org_id: actor.org_id,
          project_id: projectId,
          filename,
          actor: actorRef,
          parsed,
          mode,
          replaceConfirm: job.replaceConfirm,
          assignOutlineNumbers: job.assignOutlineNumbers,
          fileSha256: sha,
          update: updateOf(job),
        }),
      saveOpts
    );
    await logAudit({
      session: actor as SessionPayload,
      org_id: actor.org_id,
      action: "schedule_imported",
      entity_type: "project",
      entity_id: projectId,
      entity_label: filename,
      project_id: projectId,
      after_data: {
        mode,
        created: result.created,
        updated: result.updated,
        replaced: result.replaced,
        calendars: result.calendars,
        resources: result.resources,
        backup: result.backup,
        checks: result.checks ? { passed: result.checks.passed, failed: result.checks.failed } : null,
        file_sha256: sha,
        bytes: meta.size,
        unsupported: parsed.unsupported.map((u) => u.field),
      },
    });
    tryRevalidate([`/projects/${projectId}/schedule`, `/projects/${projectId}/tasks`]);
    return { ...result };
  }

  if (row.kind === "selective") {
    if (!projectId) throw new ImportJobError("Choose a project.");
    const selection = scheduleDiffSelectionSchema.safeParse(job.selection);
    if (!selection.success) {
      throw new ImportJobError(selection.error.issues[0]?.message ?? "Invalid selection.");
    }
    rep.phase("apply", parsed.tasks.length);
    const result = await commitRamChange(
      () =>
        applyScheduleDiffSelection({
          org_id: actor.org_id,
          project_id: projectId,
          filename,
          actor: actorRef,
          parsed,
          selection: selection.data,
          assignOutlineNumbers: job.assignOutlineNumbers,
          fileSha256: sha,
          update: updateOf(job),
        }),
      saveOpts
    );
    await logAudit({
      session: actor as SessionPayload,
      org_id: actor.org_id,
      action: "schedule_import_diff_applied",
      entity_type: "project",
      entity_id: projectId,
      entity_label: filename,
      project_id: projectId,
      after_data: {
        mode: selection.data.mode,
        created: result.created,
        updated: result.updated,
        removed: result.removed,
        skipped: result.skipped,
        rejected: result.rejected,
        appliedChangeIds: result.appliedChangeIds,
        skippedChangeIds: result.skippedChangeIds,
        checks: result.checks ? { passed: result.checks.passed, failed: result.checks.failed } : null,
        file_sha256: sha,
      },
    });
    tryRevalidate([`/projects/${projectId}/schedule`, `/projects/${projectId}/tasks`]);
    return { ...result };
  }

  // create: the new project and its schedule in one transaction.
  const needsTitle = ["msp_xml", "mpp", "mpx", "mpt"].includes(parsed.format);
  const name = (job.name || parsed.name || "").trim().slice(0, 200);
  if (needsTitle && !name) {
    throw new ImportJobError(
      "This Microsoft Project file has no Title or Name. Set Title in Project Information before exporting.",
      "no_title",
      422
    );
  }
  rep.phase("apply", parsed.tasks.length);
  const created = await commitRamChange(() => {
    const { project } = createProjectFromWizard({
      org_id: actor.org_id,
      name: name || "Imported project",
      code: job.code || undefined,
      template_id: BLANK_TEMPLATE_ID,
      creator: actorRef,
    });
    const result = applyCanonical({
      org_id: actor.org_id,
      project_id: project.id,
      filename,
      actor: actorRef,
      parsed,
      mode: "append",
      assignOutlineNumbers: job.assignOutlineNumbers,
      fileSha256: sha,
    });
    return { project, result };
  }, saveOpts);
  await logAudit({
    session: actor as SessionPayload,
    org_id: actor.org_id,
    action: "schedule_imported",
    entity_type: "project",
    entity_id: created.project.id,
    entity_label: filename,
    project_id: created.project.id,
    after_data: {
      mode: "append",
      created: created.result.created,
      created_from: "projects_new",
      file_sha256: sha,
      bytes: meta.size,
    },
  });
  tryRevalidate(["/", "/projects", `/projects/${created.project.id}`]);
  return {
    ...created.result,
    project: getProject(created.project.id) ?? created.project,
  };
}

function summarizeBatch(b: ReturnType<typeof findImportBatchBySha>) {
  if (!b) return null;
  return {
    batchId: b.id,
    filename: b.filename,
    createdAt: b.created_at,
    createdBy: b.created_by_name,
    tasks: b.task_ids.length,
  };
}

function errorMessage(err: unknown): { message: string; code: string; extra?: Record<string, unknown> } {
  if (err instanceof ImportJobError) return { message: err.message, code: err.code, extra: err.extra };
  if (err instanceof ZipRejectedError) return { message: err.message, code: "zip_rejected" };
  if (err instanceof StagingError) return { message: err.message, code: "upload" };
  const msg = (err as Error)?.message ?? String(err);
  if (/Microsoft Project XML|<Project|not well-formed|block larger/i.test(msg)) {
    return { message: `Could not read the file: ${msg}`, code: "parse_failed" };
  }
  return { message: `Import failed and nothing was saved: ${msg}`, code: "failed" };
}

async function runClaimed(row: ImportJobRow, st: JobStore) {
  const jg = jobsGlobal();
  const ac = new AbortController();
  jg.running.set(row.id, { ac, org_id: row.org_id, user_id: row.user_id });
  const rep = new Reporter(row, st);
  await publish(row);
  requestStarted();
  const started = Date.now();
  try {
    const result = await execute(row, ac.signal, rep);
    rep.lap();
    await rep.settled();
    row.status = "succeeded";
    row.phase = "done";
    row.result = { ...result, ms: Date.now() - started, phases: rep.timings };
    console.info(
      `[import-jobs] ${row.kind} ${row.id} done in ${Date.now() - started} ms ${JSON.stringify(rep.timings)}`
    );
    row.finished_at = new Date().toISOString();
    await st.update(row.id, {
      status: row.status,
      phase: row.phase,
      result: row.result,
      done: row.total,
      finished_at: row.finished_at,
    });
    if (row.kind === "apply" || row.kind === "selective" || row.kind === "create") {
      deleteStagedUpload(row.upload_id ?? "");
    }
  } catch (err) {
    await rep.settled();
    const cancelled = (err as Error)?.name === "AbortError" || ac.signal.aborted;
    const info = cancelled
      ? { message: "Cancelled. Nothing was saved.", code: "cancelled", extra: undefined }
      : errorMessage(err);
    if (!cancelled && !(err instanceof ImportJobError) && !(err instanceof ZipRejectedError)) {
      console.error(`[import-jobs] ${row.kind} ${row.id} failed:`, err);
    }
    row.status = cancelled ? "cancelled" : "failed";
    row.error = info.message;
    row.error_code = info.code;
    row.result = info.extra ?? null;
    row.finished_at = new Date().toISOString();
    await st
      .update(row.id, {
        status: row.status,
        error: row.error,
        error_code: row.error_code,
        result: row.result,
        finished_at: row.finished_at,
      })
      .catch(() => undefined);
  } finally {
    requestFinished();
    jg.running.delete(row.id);
  }
  await publish(row);
}

async function pumpOnce() {
  const jg = jobsGlobal();
  const st = await store();
  const hb = await st.heartbeat();
  for (const id of hb.cancelIds) jg.running.get(id)?.ac.abort();
  const limit = importLimits().concurrency;
  for (;;) {
    const claimed = await st.claim(limit);
    if (!claimed) break;
    void runClaimed(claimed, st).finally(() => kickJobs());
  }
  // Tell our queued jobs where they stand when that changes.
  if (hb.queued) {
    for (const [id] of [...jg.lastPosition]) {
      const row = await st.get(id);
      if (!row || row.status !== "queued") {
        jg.lastPosition.delete(id);
        continue;
      }
      const pos = await st.queuePosition(row);
      if (pos !== jg.lastPosition.get(id)) {
        jg.lastPosition.set(id, pos);
        await publish(row, { queuePosition: pos });
      }
    }
  }
  return hb.queued > 0 || jg.running.size > 0;
}

/** Run the scheduler now (after a submit, a finish or a cancel). */
export function kickJobs() {
  const jg = jobsGlobal();
  if (jg.pumping) return;
  jg.pumping = pumpOnce()
    .then((busy) => {
      if (busy && !jg.timer) {
        jg.timer = setInterval(() => {
          if (jg.pumping) return;
          jg.pumping = pumpOnce()
            .then((still) => {
              if (!still && jg.timer) {
                clearInterval(jg.timer);
                jg.timer = null;
              }
            })
            .catch((err) => console.warn("[import-jobs] tick failed:", (err as Error).message))
            .finally(() => {
              jg.pumping = null;
            });
        }, TICK_MS);
        jg.timer.unref?.();
      }
    })
    .catch((err) => console.warn("[import-jobs] pump failed:", (err as Error).message))
    .finally(() => {
      jg.pumping = null;
    });
}

// ---------------------------------------------------------------- API

function viewOf(row: ImportJobRow, queuePosition: number): ImportJobView {
  const { input: _i, worker: _w, dedupe_key: _d, ...rest } = row;
  void _i;
  void _w;
  void _d;
  return { ...rest, queuePosition };
}

export async function submitImportJob(
  session: SessionPayload,
  kind: ImportJobKind,
  input: ImportJobInput
): Promise<{ job: ImportJobView; existing: boolean }> {
  if (!IMPORT_JOB_KINDS.includes(kind)) throw new ImportJobError("Unknown job type.");
  const owner = { org_id: session.org_id, user_id: session.sub };
  let meta = getStagedUpload(String(input.uploadId ?? ""), owner);
  if (meta.status !== "complete") meta = await completeStagedUpload(meta.id, owner);
  const projectId = input.projectId ? String(input.projectId) : null;
  if (kind === "create") {
    if (!hasPermission(session, "projects.create") || !hasPermission(session, "schedule.import")) {
      throw new ImportJobError("You cannot create projects from imports.", "forbidden", 403);
    }
  } else if (projectId) {
    if (!canImportInto(session, projectId)) {
      throw new ImportJobError("Choose a valid project.", "forbidden", 403);
    }
  } else if (kind === "preview") {
    if (!hasPermission(session, "projects.create") || !hasPermission(session, "schedule.import")) {
      throw new ImportJobError("You cannot import schedules.", "forbidden", 403);
    }
  } else {
    throw new ImportJobError("Choose a project.");
  }
  const st = await store();
  if ((await st.activeForUser(session.org_id, session.sub)) >= MAX_ACTIVE_PER_USER) {
    throw new ImportJobError(
      "You already have imports waiting or running. Let one finish or cancel it first.",
      "too_many",
      429
    );
  }
  const now = new Date().toISOString();
  // One active job per (kind, upload, project, options): a double click or
  // a second tab joins the running job instead of importing twice. Writes
  // also share one key per project + file, so the same file cannot be
  // applied twice at the same time from different screens.
  const writes = kind === "apply" || kind === "selective" || kind === "create";
  const dedupe = writes
    ? `write:${kind === "create" ? `new:${session.sub}` : projectId}:${meta.sha256}`
    : `${kind}:${meta.id}:${projectId ?? ""}:${JSON.stringify(input.csvRemap ?? {})}:${input.assignOutlineNumbers ? 1 : 0}:${input.progressFrom ?? ""}`;
  const row: ImportJobRow = {
    id: randomUUID(),
    org_id: session.org_id,
    user_id: session.sub,
    project_id: projectId,
    kind,
    status: "queued",
    phase: "queued",
    done: 0,
    total: 0,
    upload_id: meta.id,
    file_sha256: meta.sha256 ?? null,
    dedupe_key: dedupe,
    input: {
      job: {
        uploadId: meta.id,
        projectId,
        csvRemap: parseCsvRemap(input.csvRemap),
        mode: input.mode,
        replaceConfirm: input.replaceConfirm ? String(input.replaceConfirm).slice(0, 200) : undefined,
        assignOutlineNumbers: Boolean(input.assignOutlineNumbers),
        selection: input.selection,
        name: input.name ? String(input.name).slice(0, 200) : undefined,
        code: input.code ? String(input.code).slice(0, 40) : undefined,
        allowDuplicate: Boolean(input.allowDuplicate),
        ...updateFields(input),
      },
      actor: {
        sub: session.sub,
        email: session.email,
        full_name: session.full_name,
        org_id: session.org_id,
        role_id: session.role_id,
        role_name: session.role_name,
        role_ids: session.role_ids,
        role_names: session.role_names,
        status: session.status,
        mfa_required: session.mfa_required,
        mfa_ok: session.mfa_ok,
        sid: session.sid,
      },
    },
    result: null,
    error: null,
    error_code: null,
    cancel_requested: false,
    worker: jobsGlobal().workerId,
    heartbeat_at: now,
    created_at: now,
    started_at: null,
    finished_at: null,
  };
  const ins = await st.insert(row);
  if (!ins.existing) jobsGlobal().lastPosition.set(row.id, -1);
  kickJobs();
  const saved = (await st.get(ins.id)) ?? row;
  return { job: viewOf(saved, await st.queuePosition(saved)), existing: ins.existing };
}

export async function getImportJob(
  session: Pick<SessionPayload, "sub" | "org_id">,
  id: string
): Promise<ImportJobView | null> {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  const st = await store();
  const row = await st.get(id);
  if (!row || row.user_id !== session.sub || row.org_id !== session.org_id) return null;
  return viewOf(row, row.status === "queued" ? await st.queuePosition(row) : 0);
}

export async function cancelImportJob(
  session: Pick<SessionPayload, "sub" | "org_id">,
  id: string
): Promise<ImportJobView | null> {
  // Running here: stop at the next batch boundary before any round trip,
  // so a cancel cannot queue behind the very transaction it is stopping.
  const local = jobsGlobal().running.get(id);
  if (local && local.user_id === session.sub && local.org_id === session.org_id) {
    local.ac.abort();
  }
  const st = await store();
  const row = await st.get(id);
  if (!row || row.user_id !== session.sub || row.org_id !== session.org_id) return null;
  if (row.status === "queued") {
    const now = new Date().toISOString();
    const ok = await st.update(
      id,
      {
        status: "cancelled",
        cancel_requested: true,
        error: "Cancelled. Nothing was saved.",
        error_code: "cancelled",
        finished_at: now,
      },
      ["queued"]
    );
    if (ok) {
      const done = (await st.get(id))!;
      await publish(done);
      kickJobs();
      return viewOf(done, 0);
    }
  }
  if (row.status === "running" || row.status === "queued") {
    // Another worker's job: its heartbeat sees the flag within a tick.
    await st.update(id, { cancel_requested: true }, ["running", "queued"]);
  }
  return getImportJob(session, id);
}

/** Path of a finished preview/diff result, for the owner only. */
export async function importJobResultFile(
  session: Pick<SessionPayload, "sub" | "org_id">,
  id: string
): Promise<string | null> {
  const st = await store();
  const row = await st.get(id);
  if (!row || row.user_id !== session.sub || row.org_id !== session.org_id) return null;
  if (row.status !== "succeeded") return null;
  const name = String(row.result?.file ?? "");
  if (!RESULT_FILE.test(name) || !row.upload_id) return null;
  try {
    const meta = getStagedUpload(row.upload_id, { org_id: row.org_id, user_id: row.user_id });
    const file = stagedWorkPath(meta, name);
    return fs.existsSync(file) ? file : null;
  } catch {
    return null;
  }
}

/** For tests: wait until no job of ours is queued or running. */
export async function drainImportJobsForTest(timeoutMs = 120_000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const jg = jobsGlobal();
    const st = await store();
    const hb = await st.heartbeat();
    if (!hb.queued && !jg.running.size && !jg.pumping) return;
    kickJobs();
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("import jobs did not finish");
}

export function parseImportJobInput(raw: unknown): ImportJobInput {
  const r = (raw ?? {}) as Record<string, unknown>;
  const selection = r.selection as ScheduleDiffSelection | undefined;
  return {
    uploadId: String(r.uploadId ?? ""),
    projectId: r.projectId ? String(r.projectId) : null,
    csvRemap: parseCsvRemap(r.csvRemap),
    mode: typeof r.mode === "string" ? (r.mode as ImportMode) : undefined,
    replaceConfirm: typeof r.replaceConfirm === "string" ? r.replaceConfirm : undefined,
    assignOutlineNumbers: Boolean(r.assignOutlineNumbers),
    selection,
    name: typeof r.name === "string" ? r.name : undefined,
    code: typeof r.code === "string" ? r.code : undefined,
    allowDuplicate: Boolean(r.allowDuplicate),
    ...updateFields(r),
  };
}

/** progressFrom / dataDate / updateNo, checked (1.49.0). */
function updateFields(r: Record<string, unknown> | ImportJobInput): Pick<ImportJobInput, "progressFrom" | "dataDate" | "updateNo"> {
  const raw = r as Record<string, unknown>;
  const out: Pick<ImportJobInput, "progressFrom" | "dataDate" | "updateNo"> = {};
  if (raw.progressFrom === "file" || raw.progressFrom === "app") out.progressFrom = raw.progressFrom;
  if (raw.dataDate === null) out.dataDate = null;
  else if (typeof raw.dataDate === "string") {
    out.dataDate = /^\d{4}-\d{2}-\d{2}$/.test(raw.dataDate) ? raw.dataDate : null;
  }
  const n = Number(raw.updateNo);
  if (raw.updateNo != null && raw.updateNo !== "" && Number.isInteger(n) && n >= 0 && n <= 9999) {
    out.updateNo = n;
  }
  return out;
}
