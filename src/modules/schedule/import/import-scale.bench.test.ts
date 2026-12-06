/**
 * Import load measurement through the real job path (not part of the normal
 * run). Needs a throwaway Postgres; never point it at the live database.
 *
 *   DATABASE_URL=postgres://…/bench PM_TU_IMPORT_BENCH_FILE=/abs/plan-25000.xml \
 *     npx vitest run import-scale.bench
 *
 * Generate files with scripts/gen-large-mspdi.mjs. Stages the file in 4 MB
 * chunks, runs a preview job, then a create-project job (parse → build →
 * one batched transaction), and prints one JSON line: wall time per phase,
 * rows written, and peak RSS (VmHWM) of this process. Run one file per
 * process so the peak belongs to that size.
 */
import fs from "node:fs";

import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/permissions/check", () => ({
  hasPermission: () => true,
  requirePermission: async () => undefined,
}));
vi.mock("@/modules/projects/resolve", async () => {
  const store = await import("@/modules/projects/store");
  return { projectForSession: (_s: unknown, id: string) => store.getProject(id) ?? null };
});
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("server-only", () => ({}));

const FILE = process.env.PM_TU_IMPORT_BENCH_FILE ?? "";
const URL = process.env.DATABASE_URL ?? "";

function hwmMb() {
  const m = /VmHWM:\s+(\d+) kB/.exec(fs.readFileSync("/proc/self/status", "utf8"));
  return m ? Math.round(Number(m[1]) / 1024) : null;
}
const rssMb = () => Math.round(process.memoryUsage().rss / 1048576);

const session = {
  sub: "u-bench",
  email: "bench@example.com",
  full_name: "Bench",
  org_id: "org-bench",
  role_id: "r",
  role_name: "Admin",
  status: "active",
  mfa_required: false,
  mfa_ok: true,
  sid: "sid-bench",
} as unknown as import("@/lib/auth/session").SessionPayload;

afterAll(async () => {
  const g = globalThis as Record<symbol, unknown>;
  const sync = g[Symbol.for("pm-tu.persistence.sync")] as { timer?: NodeJS.Timeout } | undefined;
  if (sync?.timer) clearInterval(sync.timer);
});

describe.skipIf(!FILE || !URL)("import scale (job path, Postgres)", () => {
  it("stages, previews and creates", { timeout: 1_800_000 }, async () => {
    const t0 = performance.now();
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
    const bootMs = Math.round(performance.now() - t0);
    const rssAfterBoot = rssMb();

    // Phase timings from the same NOTIFY channel the browser streams use.
    const pg = await import("pg");
    const Client = pg.default?.Client ?? pg.Client;
    const listen = new Client({ connectionString: URL });
    await listen.connect();
    await listen.query("LISTEN pm_tu_import");
    const marks: { job: string; phase: string; at: number }[] = [];
    let peakDuring = 0;
    listen.on("notification", (msg) => {
      const p = JSON.parse(msg.payload ?? "{}") as { jobId: string; phase: string };
      const last = marks.filter((m) => m.job === p.jobId).at(-1);
      if (!last || last.phase !== p.phase) marks.push({ job: p.jobId, phase: p.phase, at: performance.now() });
      peakDuring = Math.max(peakDuring, rssMb());
    });

    const staging = await import("@/modules/schedule/import/staging");
    const jobs = await import("@/modules/schedule/import/jobs");
    const owner = { org_id: session.org_id, user_id: session.sub };
    const size = fs.statSync(FILE).size;

    let t = performance.now();
    const meta = staging.createStagedUpload(owner, { filename: "bench.xml", size });
    const fd = fs.openSync(FILE, "r");
    for (let i = 0; i < meta.chunks; i++) {
      const len = Math.min(meta.chunk_bytes, size - i * meta.chunk_bytes);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, i * meta.chunk_bytes);
      staging.putStagedChunk(meta.id, owner, i, buf);
    }
    fs.closeSync(fd);
    await staging.completeStagedUpload(meta.id, owner);
    const uploadMs = Math.round(performance.now() - t);

    const run = async (kind: "preview" | "create", input: Record<string, unknown>) => {
      const start = performance.now();
      const { job } = await jobs.submitImportJob(session, kind, { uploadId: meta.id, ...input });
      await jobs.drainImportJobsForTest(1_700_000);
      const done = (await jobs.getImportJob(session, job.id))!;
      await new Promise((r) => setTimeout(r, 200)); // last NOTIFYs
      const mine = marks.filter((m) => m.job === job.id);
      const phases: Record<string, number> = {};
      for (let i = 0; i < mine.length; i++) {
        const next = mine[i + 1]?.at ?? performance.now();
        phases[mine[i]!.phase] = Math.round(next - mine[i]!.at);
      }
      delete phases.done;
      // The job's own clock: NOTIFYs queue behind synchronous work.
      const own = (done.result?.phases ?? null) as Record<string, number> | null;
      return { status: done.status, error: done.error, result: done.result, ms: Math.round(performance.now() - start), phases: own ?? phases };
    };

    t = performance.now();
    const preview = await run("preview", {});
    const create = await run("create", { name: "Bench import" });
    const db = await (await import("@/lib/persistence/db")).getDb();
    const projectId = (create.result?.project as { id: string } | undefined)?.id ?? "";
    const count = async (sql: string) =>
      Number((await db.query<{ n: number }>(sql, [projectId])).rows[0]?.n ?? 0);
    const rows = {
      tasks: await count("SELECT count(*)::int AS n FROM tasks WHERE project_id = $1"),
      dependencies: await count(
        "SELECT count(*)::int AS n FROM task_dependencies d JOIN tasks t ON t.id = d.task_id WHERE t.project_id = $1"
      ),
    };
    await listen.end();
    console.log(
      JSON.stringify({
        file: FILE.split("/").pop(),
        mb: Math.round((size / 1048576) * 10) / 10,
        bootMs,
        rssAfterBootMb: rssAfterBoot,
        uploadMs,
        preview: { status: preview.status, ms: preview.ms, phases: preview.phases, tasks: preview.result?.taskCount },
        create: {
          status: create.status,
          error: create.error,
          ms: create.ms,
          phases: create.phases,
          created: create.result?.created,
        },
        rows,
        peakRssMb: hwmMb(),
        peakRssDuringJobsMb: peakDuring,
        totalMs: Math.round(performance.now() - t0),
      })
    );
    expect(create.status).toBe("succeeded");
  });
});
