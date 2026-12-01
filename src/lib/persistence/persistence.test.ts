import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterAll, describe, expect, it, vi } from "vitest";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pmtu-persist-"));
process.env.PM_TU_DATA_DIR = dir;
delete process.env.DATABASE_URL;

/** Simulates a process restart: drop every process-global and module. */
async function restart() {
  const g = globalThis as Record<symbol, unknown>;
  const db = (await g[Symbol.for("pm-tu.db")]) as
    { close(): Promise<void> } | undefined;
  const sync = g[Symbol.for("pm-tu.persistence.sync")] as
    { timer?: NodeJS.Timeout } | undefined;
  if (sync?.timer) clearInterval(sync.timer);
  await db?.close();
  for (const key of [
    "pm-tu.db",
    "pm-tu.persistence",
    "pm-tu.persistence.sync",
    "pm-tu.secrets.key",
  ]) {
    delete g[Symbol.for(key)];
  }
  vi.resetModules();
}

async function boot() {
  const { bootPersistence, flushPersistence } =
    await import("@/lib/persistence/sync");
  await bootPersistence({
    onHydrated: async () => {
      (await import("@/lib/persistence/reference")).registerReferenceData();
      await import("@/lib/auth/local-users");
      await import("@/modules/projects/store");
      await import("@/modules/tasks/store");
      await import("@/modules/budget/store");
      await import("@/modules/field/photos");
      await import("@/modules/announcements/store");
      await import("@/modules/directory/store");
      (await import("@/lib/demo/seed")).ensureDemoSeed();
    },
  });
  return { flush: flushPersistence };
}

afterAll(async () => {
  await restart();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("DB persistence", () => {
  it("keeps user data across restarts and seeds demo data once", async () => {
    let { flush } = await boot();
    let projects = await import("@/modules/projects/store");
    let tasks = await import("@/modules/tasks/store");
    const demoCount = projects.listProjects().length;
    expect(demoCount).toBe(2);
    const budget = await import("@/modules/budget/store");
    const photos = await import("@/modules/field/photos");
    const { DEMO_PROJECT_ID } = await import("@/lib/demo/seed");
    const budgetIds = budget.budgetLineRows().map((r) => r.id).sort();
    const photoIds = photos.listPhotos(DEMO_PROJECT_ID).map((r) => r.id).sort();
    expect(budgetIds.length).toBeGreaterThan(0);
    expect(photoIds.length).toBeGreaterThan(0);

    const { project } = projects.createProjectFromWizard({
      org_id: "org",
      name: "Persisted tower",
      creator: { id: "u1", name: "Tester" },
    });
    const pred = tasks.createTask({
      org_id: "org",
      project_id: project.id,
      title: "Formwork",
    });
    const task = tasks.createTask({
      org_id: "org",
      project_id: project.id,
      title: "Pour slab",
      dependencies: [
        { depends_on_task_id: pred.id, type: "FS", lag_days: 0 },
      ],
    });
    tasks.updateTask(task.id, {
      checklist: [{ id: "chk-1", text: "Vibrate", done: false }],
    });
    const proc = await import("@/modules/procurement/store");
    const budgetMod = await import("@/modules/budget/store");
    const code = budgetMod.listCostCodes()[0]!;
    const pr = proc.createPR({
      org_id: "org",
      project_id: project.id,
      title: "Rebar PR",
      requested_by: "u1",
      items: [
        {
          id: "pri-1",
          description: "T10 bars",
          qty: 20,
          unit: "ea",
          cost_code_id: code.id,
          est_unit_price_base: 15,
        },
      ],
    });
    const secrets = await import("@/lib/secrets/store");
    secrets.setOrgSecret("org", "smtp_password", "s3cret", "Tester");
    const filesStore = await import("@/lib/files/store");
    const upload = await filesStore.saveUpload(
      new File(["hello pile"], "pile.txt", { type: "text/plain" }),
      { org_id: "org", project_id: project.id, purpose: "other", uploaded_by: "u1" }
    );
    await flush(null);
    tasks.updateTask(task.id, { progress: 40 });
    await flush({
      actor_id: "u1",
      actor_name: "Tester",
      actor_email: "t@test.local",
      actor_role: "Admin",
      org_id: "org",
      ip: "127.0.0.1",
      user_agent: "vitest",
      session_id: null,
      request_id: null,
    });

    await restart();
    ({ flush } = await boot());
    projects = await import("@/modules/projects/store");
    tasks = await import("@/modules/tasks/store");
    expect(projects.listProjects().length).toBe(demoCount + 1);
    expect(projects.getProject(project.id)?.name).toBe("Persisted tower");
    expect(tasks.getTask(task.id)?.progress).toBe(40);
    expect(tasks.getTask(task.id)?.dependencies).toEqual([
      expect.objectContaining({ depends_on_task_id: pred.id, type: "FS", lag_days: 0 }),
    ]);
    expect(tasks.getTask(task.id)?.checklist).toEqual([
      { id: "chk-1", text: "Vibrate", done: false },
    ]);
    const procAfter = await import("@/modules/procurement/store");
    expect(procAfter.listItemsForPR(pr.id)).toMatchObject([
      { id: "pri-1", description: "T10 bars", qty: 20 },
    ]);
    expect(projects.listProjectMembers(project.id)).toHaveLength(1);
    const secretsAfter = await import("@/lib/secrets/store");
    expect(secretsAfter.getOrgSecret("org", "smtp_password")).toBe("s3cret");
    const filesAfter = await import("@/lib/files/store");
    const fileRow = filesAfter.getFileObject(upload.id)!;
    expect(fileRow.sha256).toBe(upload.sha256);
    expect(filesAfter.readFileBytes(fileRow)?.toString()).toBe("hello pile");
    const budgetAfter = await import("@/modules/budget/store");
    const photosAfter = await import("@/modules/field/photos");
    expect(budgetAfter.budgetLineRows().map((r) => r.id).sort()).toEqual(budgetIds);
    expect(
      photosAfter.listPhotos(DEMO_PROJECT_ID).map((r) => r.id).sort()
    ).toEqual(photoIds);

    const { project: offProj } = projects.createProjectFromWizard({
      org_id: "org",
      name: "Proc later",
      creator: { id: "u1", name: "Tester" },
      procurement_enabled: false,
    });
    expect(offProj.procurement_enabled).toBe(false);
    await flush(null);
    await restart();
    ({ flush } = await boot());
    projects = await import("@/modules/projects/store");
    expect(projects.getProject(offProj.id)?.procurement_enabled).toBe(false);
    projects.setProcurementEnabled(offProj.id, true);
    await flush(null);
    await restart();
    ({ flush } = await boot());
    projects = await import("@/modules/projects/store");
    expect(projects.getProject(offProj.id)?.procurement_enabled).toBe(true);

    projects.softDeleteProject("00000000-0000-4000-8000-000000000502");
    await flush(null);
    await restart();
    await boot();
    projects = await import("@/modules/projects/store");
    expect(
      projects.getProject("00000000-0000-4000-8000-000000000502")
    ).toBeNull();
    expect(projects.listProjects().length).toBe(demoCount + 1);

    const { queryAuditLog, verifyAuditLogChain } =
      await import("@/lib/audit/query");
    const { rows } = await queryAuditLog({ entityType: "task" });
    const update = rows.find(
      (r) =>
        r.action === "task.update" &&
        Array.isArray(r.changed_fields) &&
        r.changed_fields.includes("progress")
    );
    expect(update?.changed_fields).toContain("progress");
    expect(update?.after_data?.progress).toBe(40);
    expect(update?.actor_name).toBe("Tester");
    expect((await queryAuditLog({ action: "project.delete" })).total).toBe(1);
    expect(await verifyAuditLogChain()).toMatchObject({ ok: true });
  }, 60_000);

  it("persists procurement hub archive without dropping packages", async () => {
    let { flush } = await boot();
    let projects = await import("@/modules/projects/store");
    const pkgs = await import("@/modules/procurement/packages/store");
    const { project } = projects.createProjectFromWizard({
      org_id: "org",
      name: "Hub archive persist",
      code: "HUB-ARC",
      creator: { id: "u1", name: "Tester" },
    });
    const created = pkgs.createPackage({
      org_id: "org",
      project_id: project.id,
      title: "Kept package",
    });
    pkgs.setActionableStepsStatus(created.id, "done");
    projects.archiveProcurementHub(project.id);
    await flush(null);
    await restart();
    ({ flush } = await boot());
    projects = await import("@/modules/projects/store");
    const pkgsAfter = await import("@/modules/procurement/packages/store");
    expect(
      projects.getProject(project.id)?.procurement_hub_archived_at
    ).toBeTruthy();
    expect(pkgsAfter.listPackages(project.id).map((p) => p.title)).toEqual([
      "Kept package",
    ]);
  }, 60_000);

  it("persists inspection items, sessions, integrations and repairs legacy FK values", async () => {
    let { flush } = await boot();
    const { DEMO_ORG_ID } = await import("@/lib/permissions");
    const { DEMO_PROJECT_ID } = await import("@/lib/demo/seed");
    let fc = await import("@/modules/field-control/store");
    const insp = fc.createInspection({
      org_id: DEMO_ORG_ID,
      project_id: DEMO_PROJECT_ID,
      title: "Pour 3",
      result: "fail",
      template_id: "tmpl-pour",
      items: [
        { label: "Formwork secure", passed: true, note: "" },
        { label: "Rebar clearances", passed: false, note: "35mm at grid C" },
        { label: "Weather OK", passed: null, note: "" },
      ],
    });
    let us = await import("@/lib/auth/user-sessions");
    const payload = {
      sub: "00000000-0000-4000-8000-000000000101",
      email: "admin@pm-tu.local",
      full_name: "Admin",
      org_id: DEMO_ORG_ID,
      role_id: "r",
      role_name: "Admin",
      status: "active",
      mfa_required: false,
      mfa_ok: true,
      sid: "sid-test-1",
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600,
    };
    expect(us.touchSession(payload, { ip: "127.0.0.1", user_agent: "vitest" })).toBe(true);
    us.revokeUserSession("sid-test-1", "Admin", "test");
    let integ = await import("@/modules/scale/integrations");
    integ.connectIntegration({
      org_id: DEMO_ORG_ID,
      kind: "accounting",
      provider: "xero",
      account_label: "tenant-1",
      credential: "tok-123",
      by: "Admin",
    });
    await import("@/modules/directory/store");
    await import("@/modules/scale/store");
    await flush(null);

    const { persistenceDb, persistenceHealth } = await import("@/lib/persistence/sync");
    expect(persistenceHealth()).toMatchObject({ status: "ok", failing_rows: 0 });
    const db = persistenceDb()!;
    await db.exec(
      "ALTER TABLE company_compliance_docs DROP CONSTRAINT IF EXISTS company_compliance_docs_company_id_fkey"
    );
    await db.exec(`INSERT INTO company_compliance_docs (id, org_id, company_id, company_name, doc_type, expiry_date, status)
      VALUES ('cc-legacy-1', '${DEMO_ORG_ID}', 'co-legacy', 'Chaguaramas Development Authority', 'insurance', '2027-01-01', 'valid'),
             ('cc-legacy-2', '${DEMO_ORG_ID}', 'co-legacy', 'Nobody Ltd', 'permit', '2027-01-01', 'valid')`);

    await restart();
    ({ flush } = await boot());
    fc = await import("@/modules/field-control/store");
    const back = fc.listInspections(DEMO_PROJECT_ID).find((i) => i.id === insp.id)!;
    expect(back.items).toEqual([
      { label: "Formwork secure", passed: true, note: "" },
      { label: "Rebar clearances", passed: false, note: "35mm at grid C" },
      { label: "Weather OK", passed: null, note: "" },
    ]);
    us = await import("@/lib/auth/user-sessions");
    expect(us.touchSession(payload, { ip: null, user_agent: null })).toBe(false);
    integ = await import("@/modules/scale/integrations");
    expect(integ.getIntegration(DEMO_ORG_ID, "accounting")).toMatchObject({
      provider: "xero",
      status: "connected",
      has_credentials: true,
    });
    const scale = await import("@/modules/scale/store");
    const dir = await import("@/modules/directory/store");
    const cda = dir.listCompanies().find((c) => c.name === "Chaguaramas Development Authority")!;
    const legacy = scale.listCompliance(DEMO_ORG_ID).filter((c) => c.id.startsWith("cc-legacy"));
    expect(legacy.find((c) => c.id === "cc-legacy-1")?.company_id).toBe(cda.id);
    expect(legacy.find((c) => c.id === "cc-legacy-2")?.company_id).toBeNull();
    const { persistenceDb: dbAfter } = await import("@/lib/persistence/sync");
    const fk = await dbAfter()!.query(
      "SELECT 1 FROM pg_constraint WHERE conname = 'company_compliance_docs_company_id_fkey'"
    );
    expect(fk.rows).toHaveLength(1);
  }, 60_000);
});

describe("flushPersistence drain", () => {
  it("awaits coalesced follow-up so a second create is committed", async () => {
    await restart();
    const { flush } = await boot();
    const projects = await import("@/modules/projects/store");
    const first = projects.createProjectFromWizard({
      org_id: "org",
      name: "Flush first",
      creator: { id: "u1", name: "Tester" },
    }).project;
    const pending = flush(null);
    const second = projects.createProjectFromWizard({
      org_id: "org",
      name: "Flush second",
      creator: { id: "u1", name: "Tester" },
    }).project;
    await Promise.all([pending, flush(null)]);
    await restart();
    await boot();
    const after = await import("@/modules/projects/store");
    expect(after.getProject(first.id)?.name).toBe("Flush first");
    expect(after.getProject(second.id)?.name).toBe("Flush second");
  }, 60_000);
});

describe("foreign-key write order", () => {
  it("saves imported tasks that use a calendar created in the same flush", async () => {
    await restart();
    const { flush } = await boot();
    const projects = await import("@/modules/projects/store");
    const tasks = await import("@/modules/tasks/store");
    const sched = await import("@/modules/schedule/import/store");
    const project = projects.createProjectFromWizard({
      org_id: "org",
      name: "FK order",
      creator: { id: "u1", name: "Tester" },
    }).project;
    await flush(null);
    // Calendar is created AFTER the tasks spec in schema order — the old
    // single-pass write quarantined (deleted) every task that used it.
    const calendarId = crypto.randomUUID();
    sched.addCalendar({
      id: calendarId,
      project_id: project.id,
      msp_uid: 1,
      name: "Site 6-day",
      is_project_calendar: true,
      hours_per_day: 8,
      weekdays: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, working: day !== 0 })),
      exceptions: [],
    });
    const task = tasks.createTask({
      org_id: "org",
      project_id: project.id,
      title: "Uses site calendar",
      start_date: "2026-03-02",
      end_date: "2026-03-06",
      calendar_id: calendarId,
    });
    await flush(null);
    await restart();
    await boot();
    const after = await import("@/modules/tasks/store");
    expect(after.listTasks(project.id).find((t) => t.id === task.id)?.calendar_id).toBe(calendarId);
  }, 60_000);
});

describe("task reads do not look like edits", () => {
  it("listTasks keeps dependency rows exactly as loaded (no phantom rewrite)", async () => {
    await restart();
    const { flush } = await boot();
    const projects = await import("@/modules/projects/store");
    const tasks = await import("@/modules/tasks/store");
    const project = projects.createProjectFromWizard({
      org_id: "org",
      name: "Phantom deps",
      creator: { id: "u1", name: "Tester" },
    }).project;
    const a = tasks.createTask({ org_id: "org", project_id: project.id, title: "A", start_date: "2026-03-02", end_date: "2026-03-04" });
    const b = tasks.createTask({ org_id: "org", project_id: project.id, title: "B", start_date: "2026-03-05", end_date: "2026-03-06" });
    const c = tasks.createTask({ org_id: "org", project_id: project.id, title: "C", start_date: "2026-03-07", end_date: "2026-03-09" });
    tasks.setTaskDependencies(b.id, [{ depends_on_task_id: a.id, type: "FS", lag_days: 0 }]);
    tasks.setTaskDependencies(c.id, [{ depends_on_task_id: b.id, type: "FS", lag_days: 1 }]);
    await flush(null);
    await restart();
    await boot();
    const after = await import("@/modules/tasks/store");
    const { persistGlobal } = await import("@/lib/persistence/state");
    const raw = persistGlobal().containers.get("tasks")!.value as unknown as { id: string; dependencies: unknown }[];
    const loaded = JSON.stringify(raw.filter((t) => t.id === b.id || t.id === c.id).map((t) => t.dependencies));
    after.listTasks(project.id); // batched path
    after.getTask(b.id); // single path
    const read = JSON.stringify(raw.filter((t) => t.id === b.id || t.id === c.id).map((t) => t.dependencies));
    expect(read).toBe(loaded);
    expect(loaded).toContain('"id"');
  }, 60_000);
});

describe("SQL SoT leftover caches", () => {
  it("reloads documents, field, and notifications from SQL", async () => {
    const { SQL_SOT_KEYS } = await import("@/lib/persistence/sync");
    for (const key of [
      "documents",
      "document_task_links",
      "file_objects",
      "daily_logs",
      "site_photos",
      "rfis",
      "punch_items",
      "notifications",
      "mentions",
      "task_comments",
      "task_status_events",
      "task_date_changes",
      "procurement_packages",
      "deliveries",
      "approvals",
      "report_runs",
    ]) {
      expect(SQL_SOT_KEYS.has(key)).toBe(true);
    }
  });

  it("migrates live_events for LISTEN/NOTIFY plus poll", async () => {
    await boot();
    const { persistenceDb } = await import("@/lib/persistence/sync");
    const db = persistenceDb();
    expect(db).toBeTruthy();
    const res = await db!.query<{ n: string | number | null }>(
      "SELECT COUNT(*)::int AS n FROM live_events"
    );
    expect(Number(res.rows[0]?.n) || 0).toBeGreaterThanOrEqual(0);
  });
});
