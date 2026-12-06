import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { strToU8, zipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Import jobs end to end on PGlite (1.27.0): chunked staging → preview →
 * apply in one transaction, duplicate-file guard, cancel with rollback,
 * ZIP safety, and create-project atomicity.
 */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pmtu-import-jobs-"));
process.env.PM_TU_DATA_DIR = dir;
delete process.env.DATABASE_URL;

// Like the real check, refuse a session that is not active: the job keeps
// a copy of the submitter's session and re-checks it when it runs.
vi.mock("@/lib/permissions/check", () => ({
  hasPermission: (s: { status?: string } | null) => s?.status === "active",
  requirePermission: async () => undefined,
}));
vi.mock("@/modules/projects/resolve", async () => {
  const store = await import("@/modules/projects/store");
  return { projectForSession: (_s: unknown, id: string) => store.getProject(id) ?? null };
});
vi.mock("@/lib/audit/log", () => ({ logAudit: async () => undefined }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

const session = {
  sub: "u-import",
  email: "pm@example.com",
  full_name: "Pat Importer",
  org_id: "org-import",
  role_id: "r",
  role_name: "Admin",
  status: "active",
  mfa_required: false,
  mfa_ok: true,
  sid: "sid-1",
} as unknown as import("@/lib/auth/session").SessionPayload;
const owner = { org_id: session.org_id, user_id: session.sub };

let planFile = "";
let planTasks = 0;

async function boot() {
  const sync = await import("@/lib/persistence/sync");
  await sync.bootPersistence({
    onHydrated: async () => {
      (await import("@/lib/persistence/reference")).registerReferenceData();
      await import("@/lib/auth/local-users");
      await import("@/modules/projects/store");
      await import("@/modules/tasks/store");
      await import("@/modules/budget/store");
      await import("@/modules/directory/store");
      await import("@/modules/schedule/import/store");
      (await import("@/lib/demo/seed")).ensureDemoSeed();
    },
  });
}

async function stage(name: string, bytes: Uint8Array) {
  const staging = await import("@/modules/schedule/import/staging");
  const meta = staging.createStagedUpload(owner, { filename: name, size: bytes.byteLength });
  for (let i = 0; i < meta.chunks; i++) {
    staging.putStagedChunk(
      meta.id,
      owner,
      i,
      bytes.subarray(i * meta.chunk_bytes, Math.min(bytes.byteLength, (i + 1) * meta.chunk_bytes))
    );
  }
  return staging.completeStagedUpload(meta.id, owner);
}

async function run(
  kind: import("@/modules/schedule/import/jobs").ImportJobKind,
  input: Partial<import("@/modules/schedule/import/jobs").ImportJobInput> & { uploadId: string }
) {
  const jobs = await import("@/modules/schedule/import/jobs");
  const { job } = await jobs.submitImportJob(session, kind, input);
  await jobs.drainImportJobsForTest();
  return (await jobs.getImportJob(session, job.id))!;
}

async function sqlCount(sql: string, params: unknown[]) {
  const db = await (await import("@/lib/persistence/db")).getDb();
  const { rows } = await db.query<{ n: number }>(sql, params);
  return rows[0]!.n;
}

beforeAll(async () => {
  planFile = path.join(dir, "plan.xml");
  // ~2,300 tasks ≈ 4.3 MB: two upload chunks.
  execFileSync(process.execPath, [
    path.join(process.cwd(), "scripts/gen-large-mspdi.mjs"),
    "--tasks",
    "2300",
    "--out",
    planFile,
  ]);
  planTasks = 2300;
  await boot();
}, 120_000);

afterAll(async () => {
  const g = globalThis as Record<symbol, unknown>;
  const db = (await g[Symbol.for("pm-tu.db")]) as { close(): Promise<void> } | undefined;
  const sync = g[Symbol.for("pm-tu.persistence.sync")] as { timer?: NodeJS.Timeout } | undefined;
  if (sync?.timer) clearInterval(sync.timer);
  await db?.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("schedule import jobs", { timeout: 180_000 }, () => {
  it("stages in chunks, previews, and applies in one transaction", async () => {
    const bytes = new Uint8Array(fs.readFileSync(planFile));
    const meta = await stage("Programme.xml", bytes);
    expect(meta.chunks).toBeGreaterThan(1);
    expect(meta.format).toBe("msp_xml");
    expect(meta.sha256).toMatch(/^[0-9a-f]{64}$/);

    const preview = await run("preview", { uploadId: meta.id });
    expect(preview.status, preview.error ?? "").toBe("succeeded");
    expect(preview.result?.taskCount).toBe(planTasks);
    const jobs = await import("@/modules/schedule/import/jobs");
    const file = await jobs.importJobResultFile(session, preview.id);
    const body = JSON.parse(fs.readFileSync(file!, "utf8"));
    expect(body.uploadId).toBe(meta.id);
    expect(body.tasks).toHaveLength(planTasks);
    expect(body.payloadB64).toBe("");

    const projects = await import("@/modules/projects/store");
    const { project } = projects.createProjectFromWizard({
      org_id: session.org_id,
      name: "Job target",
      creator: { id: session.sub, name: session.full_name },
    });
    await (await import("@/lib/persistence/sync")).flushPersistence();
    const applied = await run("apply", { uploadId: meta.id, projectId: project.id });
    expect(applied.status, applied.error ?? "").toBe("succeeded");
    expect(applied.result?.created).toBe(planTasks);
    expect(
      await sqlCount("SELECT count(*)::int AS n FROM tasks WHERE project_id = $1", [project.id])
    ).toBe(planTasks);
    // Apply removes the staged file.
    const staging = await import("@/modules/schedule/import/staging");
    expect(() => staging.getStagedUpload(meta.id, owner)).toThrow();

    // Same file again → duplicate guard, nothing written.
    const again = await stage("Programme copy.xml", bytes);
    const dup = await run("apply", { uploadId: again.id, projectId: project.id });
    expect(dup.status).toBe("failed");
    expect(dup.error_code).toBe("duplicate_file");
    staging.deleteStagedUpload(again.id);
    expect(
      await sqlCount("SELECT count(*)::int AS n FROM tasks WHERE project_id = $1", [project.id])
    ).toBe(planTasks);
  });

  it("cancel during the save rolls back SQL and RAM", async () => {
    const { subscribeLiveSse } = await import("@/lib/live/hub");
    const jobs = await import("@/modules/schedule/import/jobs");
    const tasks = await import("@/modules/tasks/store");
    const projects = await import("@/modules/projects/store");
    const { project } = projects.createProjectFromWizard({
      org_id: session.org_id,
      name: "Cancel target",
      creator: { id: session.sub, name: session.full_name },
    });
    await (await import("@/lib/persistence/sync")).flushPersistence();
    const meta = await stage("Cancel.xml", new Uint8Array(fs.readFileSync(planFile)));
    const phases: string[] = [];
    const off = subscribeLiveSse({
      enqueue: () => undefined,
      close: () => undefined,
      importJob: (push) => {
        if (!phases.includes(push.phase)) phases.push(push.phase);
        if (push.phase === "save" && push.status === "running") {
          void jobs.cancelImportJob(session, push.jobId);
        }
        return null;
      },
    });
    const job = await run("apply", { uploadId: meta.id, projectId: project.id });
    off();
    expect(phases).toEqual(expect.arrayContaining(["parse", "apply", "save"]));
    expect(job.status).toBe("cancelled");
    expect(tasks.listTasks(project.id)).toHaveLength(0);
    expect(
      await sqlCount("SELECT count(*)::int AS n FROM tasks WHERE project_id = $1", [project.id])
    ).toBe(0);
    // The upload stays for a retry.
    const staging = await import("@/modules/schedule/import/staging");
    expect(staging.getStagedUpload(meta.id, owner).status).toBe("complete");
    staging.deleteStagedUpload(meta.id);
  });

  it("creates the project and its schedule together", async () => {
    const meta = await stage("New programme.xml", new Uint8Array(fs.readFileSync(planFile)));
    const job = await run("create", { uploadId: meta.id, name: "Created by job" });
    expect(job.status, job.error ?? "").toBe("succeeded");
    const projectId = (job.result?.project as { id: string }).id;
    expect(
      await sqlCount("SELECT count(*)::int AS n FROM tasks WHERE project_id = $1", [projectId])
    ).toBe(planTasks);
    expect(
      await sqlCount("SELECT count(*)::int AS n FROM projects WHERE id = $1", [projectId])
    ).toBe(1);
  });

  it("imports the one schedule inside a ZIP", async () => {
    const xml = fs.readFileSync(planFile);
    const zip = zipSync({
      "__MACOSX/._plan.xml": strToU8("junk"),
      "export/plan.xml": new Uint8Array(xml),
      "readme.txt": strToU8("hello"),
    });
    const meta = await stage("plan.zip", zip);
    expect(meta.format).toBe("zip");
    const job = await run("preview", { uploadId: meta.id });
    expect(job.status, job.error ?? "").toBe("succeeded");
    expect(job.result?.taskCount).toBe(planTasks);
    (await import("@/modules/schedule/import/staging")).deleteStagedUpload(meta.id);
  });

  it("reads an Excel workbook as a spreadsheet, not as a ZIP of schedules", async () => {
    // .xlsx is a ZIP package with several XML parts inside.
    const xlsx = new Uint8Array(
      fs.readFileSync(path.join(process.cwd(), "fixtures/schedule/csv/programme-two-sheets.xlsx"))
    );
    const meta = await stage("programme-two-sheets.xlsx", xlsx);
    expect(meta.format).not.toBe("zip");
    const job = await run("preview", { uploadId: meta.id });
    expect(job.status, job.error ?? "").toBe("succeeded");
    expect(Number(job.result?.taskCount)).toBeGreaterThan(0);
    (await import("@/modules/schedule/import/staging")).deleteStagedUpload(meta.id);
  });

  it("refuses unsafe ZIPs", async () => {
    const cases: [string, Record<string, Uint8Array>, RegExp][] = [
      ["bomb", { "plan.xml": new Uint8Array(40 * 1024 * 1024).fill(32) }, /compressed more than|ZIP bomb/],
      ["slip", { "../plan.xml": strToU8("<Project/>") }, /Unsafe path/],
      ["two", { "a.xml": strToU8("<Project/>"), "b.mpp": strToU8("x") }, /2 schedule files/],
      ["none", { "notes.txt": strToU8("x") }, /no Microsoft Project file/],
    ];
    for (const [name, files, re] of cases) {
      const meta = await stage(`${name}.zip`, zipSync(files, { level: 9 }));
      const job = await run("preview", { uploadId: meta.id });
      expect(job.status, name).toBe("failed");
      expect(job.error_code, name).toBe("zip_rejected");
      expect(job.error, name).toMatch(re);
      (await import("@/modules/schedule/import/staging")).deleteStagedUpload(meta.id);
    }
  });

  it("checks size, type and owner when staging", async () => {
    const staging = await import("@/modules/schedule/import/staging");
    expect(() =>
      staging.createStagedUpload(owner, { filename: "big.xml", size: 101 * 1024 * 1024 })
    ).toThrow(/limit is 100 MB/);
    expect(() =>
      staging.createStagedUpload(owner, { filename: "big.csv", size: 40 * 1024 * 1024 })
    ).toThrow(/read whole/);
    const meta = staging.createStagedUpload(owner, { filename: "x.xml", size: 10 });
    expect(() =>
      staging.putStagedChunk(meta.id, { org_id: "other", user_id: session.sub }, 0, new Uint8Array(10))
    ).toThrow(/not found/i);
    expect(() => staging.putStagedChunk(meta.id, owner, 0, new Uint8Array(9))).toThrow(/expected 10/);
    expect(() => staging.getStagedUpload("../../etc", owner)).toThrow();
    staging.deleteStagedUpload(meta.id);
  });

  it("joins a second identical submit instead of running twice", async () => {
    const jobs = await import("@/modules/schedule/import/jobs");
    const meta = await stage("Twice.xml", new Uint8Array(fs.readFileSync(planFile)));
    const a = await jobs.submitImportJob(session, "preview", { uploadId: meta.id });
    const b = await jobs.submitImportJob(session, "preview", { uploadId: meta.id });
    expect(b.job.id).toBe(a.job.id);
    expect(b.existing).toBe(true);
    await jobs.drainImportJobsForTest();
    (await import("@/modules/schedule/import/staging")).deleteStagedUpload(meta.id);
  });
});
