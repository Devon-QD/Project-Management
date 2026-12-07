import { describe, expect, it } from "vitest";

import { createProjectFromWizard } from "@/modules/projects/store";
import { createCostCode, getCostCode } from "@/modules/budget/store";
import {
  addAssignment,
  addCalendar,
  addResource,
  listAssignmentDays,
  listAssignments,
  listResourceRates,
  listResources,
  setAssignmentDays,
  setResourceRates,
} from "@/modules/schedule/import/store";
import { createBaseline } from "@/modules/schedule/baselines";
import { listTaskSegments, setTaskSegments } from "@/modules/schedule/segments-store";
import { packPmtuSchedule } from "@/modules/schedule/pmtu/pack";
import { unpackPmtu } from "@/modules/schedule/pmtu/unpack";
import { restorePmtuPackage } from "@/modules/schedule/pmtu/restore";
import { PMTU_FORMAT_VERSION } from "@/modules/schedule/pmtu/types";
import {
  addComment,
  addStatusUpdate,
  createTask,
  listComments,
  listStatusUpdates,
  listTasks,
  setCommentPinned,
  updateTask,
} from "@/modules/tasks/store";
import {
  assertSafeZipPath,
  zipEntries,
  zipUnsafeForTests,
} from "@/modules/schedule/pmtu/zip-safe";
import { sha256Digest } from "@/modules/schedule/pmtu/checksum";
import { encodeJsonForPack } from "@/modules/schedule/pmtu/unpack";
import { DEMO_ORG_ID } from "@/lib/permissions";
import { addInputRequest, listTaskInputRequests } from "@/modules/input-requests/store";
import { taskMarker } from "@/modules/notes/action-items";
import {
  addNoteTaskLink,
  createMeetingNote,
  listMeetingNotes,
  listNoteTaskLinks,
} from "@/modules/notes/store";
import { REPLACE_CONFIRM_TEXT } from "@/modules/schedule/import/types";
import {
  changeHandoverNote,
  createHandoverNote,
  listProjectHandoverNotes,
} from "@/modules/handover/store";
import { defaultViewSettings } from "@/modules/schedule/view-settings";
import {
  createScheduleView,
  listProjectViews,
  updateScheduleView,
} from "@/modules/schedule/views-store";

function seedProject(stamp: string) {
  const { project } = createProjectFromWizard({
    org_id: "org-pmtu-1",
    name: `PMTU ${stamp}`,
    code: `PMTU-${stamp.slice(0, 6)}`,
    creator: { id: "user-pmtu", name: "Pat" },
  });
  const calId = crypto.randomUUID();
  addCalendar({
    id: calId,
    org_id: project.org_id,
    project_id: project.id,
    msp_uid: 1,
    name: "Standard",
    is_project_calendar: true,
    hours_per_day: 8,
    weekdays: [
      { day: 0, working: false },
      { day: 1, working: true },
      { day: 2, working: true },
      { day: 3, working: true },
      { day: 4, working: true },
      { day: 5, working: true },
      { day: 6, working: false },
    ],
    exceptions: [],
  });
  const resId = crypto.randomUUID();
  addResource({
    id: resId,
    org_id: project.org_id,
    project_id: project.id,
    msp_uid: 1,
    name: "Crew A",
    type: "work",
    user_id: "should-not-export",
    calendar_id: calId,
    max_units: 1,
    standard_rate: 85,
    cost_per_use: 250,
    // A cost code from another org is dropped on restore.
    cost_code_id: "not-in-target-org",
    max_overtime_week: 10,
  });
  setResourceRates(
    { id: resId, org_id: project.org_id, project_id: project.id },
    [
      { effective_from: null, standard_rate: 85, overtime_rate: null },
      { effective_from: "2026-03-15", standard_rate: 95, overtime_rate: 140 },
    ],
    "2026-03-01"
  );
  // Saved before rate tables: a standard rate and no rows.
  addResource({
    id: crypto.randomUUID(),
    org_id: project.org_id,
    project_id: project.id,
    msp_uid: 2,
    name: "Pump",
    type: "work",
    user_id: null,
    calendar_id: null,
    standard_rate: 40,
  });
  const piles = createCostCode({ org_id: project.org_id, code: "03-310", name: "Piling" });
  const t1 = createTask({
    org_id: project.org_id,
    project_id: project.id,
    title: "Mobilise",
    start_date: "2026-03-01",
    end_date: "2026-03-05",
    wbs_code: "1",
    auto_wbs: false,
    calendar_id: calId,
  });
  const t2 = createTask({
    org_id: project.org_id,
    project_id: project.id,
    title: "Piling",
    start_date: "2026-03-06",
    end_date: "2026-03-20",
    wbs_code: "2",
    auto_wbs: false,
    dependencies: [
      { depends_on_task_id: t1.id, type: "FS", lag_days: 0 },
    ],
    effort_type: "fixed_work",
    effort_driven: true,
    work_hours: 88,
    production_rate: 12.5,
    cost_code_id: piles.id,
  });
  const piling = addAssignment({
    id: crypto.randomUUID(),
    org_id: project.org_id,
    project_id: project.id,
    task_id: t2.id,
    resource_id: resId,
    units: 1,
    work_hours: 88,
    overtime_hours: 8,
    contour: "back_loaded",
  });
  setAssignmentDays(piling, [{ date: "2026-03-09", hours: 2 }]);
  // Split: paused Wed 11 – Thu 12 March while the rig is away.
  setTaskSegments(t2, [
    { start: "2026-03-06", finish: "2026-03-10" },
    { start: "2026-03-13", finish: "2026-03-20", reason: "Rig away", source: "manual" },
  ]);
  createBaseline(project.id, "BL1", [t1, t2]);
  return project;
}

describe("pmtu pack/unpack", () => {
  it("round-trips schedule package with checksums", () => {
    const project = seedProject(`R${Date.now()}`);
    const packed = packPmtuSchedule(project);
    expect(packed.filename).toMatch(/\.pmtu$/);
    expect(packed.manifest.formatVersion).toBe(PMTU_FORMAT_VERSION);
    expect(packed.manifest.mode).toBe("schedule-only");
    expect(packed.manifest.checksums["schedule/tasks.json"]).toMatch(
      /^sha256:[a-f0-9]{64}$/
    );

    const unpacked = unpackPmtu(packed.bytes);
    expect(unpacked.manifest.projectId).toBe(project.id);
    expect(unpacked.files.has("files/index.json")).toBe(true);

    const resources = JSON.parse(
      new TextDecoder().decode(unpacked.files.get("schedule/resources.json")!)
    ) as { user_id: null }[];
    expect(resources.every((r) => r.user_id === null)).toBe(true);

    const restored = restorePmtuPackage({
      archive: packed.bytes,
      org_id: "org-pmtu-1",
      actor: { id: "user-pmtu", name: "Pat" },
      mode: "create",
      filename: packed.filename,
    });
    expect(restored.created).toBe(2);
    expect(restored.calendars).toBe(1);
    expect(restored.resources).toBe(2);
    expect(restored.assignments).toBe(1);
    expect(restored.baselines).toBeGreaterThanOrEqual(1);
    expect(listTasks(restored.project.id).map((t) => t.title).sort()).toEqual([
      "Mobilise",
      "Piling",
    ]);
    const piling = listTasks(restored.project.id).find((t) => t.title === "Piling")!;
    expect(piling.dependencies[0]?.depends_on_task_id).toBeTruthy();
    expect({
      type: piling.effort_type,
      driven: piling.effort_driven,
      work: piling.work_hours,
      rate: piling.production_rate,
    }).toEqual({ type: "fixed_work", driven: true, work: 88, rate: 12.5 });
    const crew = listResources(restored.project.id).find((r) => r.name === "Crew A")!;
    expect({ rate: crew.standard_rate, perUse: crew.cost_per_use, code: crew.cost_code_id }).toEqual({
      rate: 85,
      perUse: 250,
      code: null,
    });
    // The rate table comes back whole; a resource with none gets its rate as the first row.
    const rows = (id: string) =>
      listResourceRates(id).map((r) => [r.effective_from, r.standard_rate, r.overtime_rate ?? null]);
    expect(rows(crew.id)).toEqual([
      [null, 85, null],
      ["2026-03-15", 95, 140],
    ]);
    const pump = listResources(restored.project.id).find((r) => r.name === "Pump")!;
    expect(rows(pump.id)).toEqual([[null, 40, null]]);
    // The task's cost code is in the target org, so it is kept.
    expect(getCostCode(piling.cost_code_id ?? "")?.code).toBe("03-310");
    expect(listAssignments(restored.project.id)[0]?.work_hours).toBe(88);
    // The contour and the hours typed by day come back too.
    const asg = listAssignments(restored.project.id)[0]!;
    expect(asg.contour).toBe("back_loaded");
    // Planned overtime and the resource's weekly overtime cap too.
    expect(asg.overtime_hours).toBe(8);
    expect(crew.max_overtime_week).toBe(10);
    expect(listAssignmentDays(asg.id)).toMatchObject([{ date: "2026-03-09", hours: 2 }]);
    // The split comes back with its pause and why.
    expect(listTaskSegments(piling.id)).toEqual([
      { start: "2026-03-06", finish: "2026-03-10", reason: null, source: null },
      { start: "2026-03-13", finish: "2026-03-20", reason: "Rig away", source: "manual" },
    ]);
    expect(listTaskSegments(listTasks(restored.project.id).find((t) => t.title === "Mobilise")!.id)).toEqual([]);
  });

  it("rejects zip-slip paths", () => {
    expect(() => assertSafeZipPath("../etc/passwd")).toThrow(/Unsafe/);
    expect(() => assertSafeZipPath("/etc/passwd")).toThrow(/Unsafe/);
    expect(() => assertSafeZipPath("schedule/../../secret")).toThrow(/Unsafe/);

    const evil = zipUnsafeForTests({
      "../evil.json": '{"x":1}',
      "manifest.json": "{}",
    });
    expect(() => unpackPmtu(evil)).toThrow(/Unsafe|Invalid|Schema/);
  });

  it("rejects checksum mismatch", () => {
    const project = seedProject(`C${Date.now()}`);
    const packed = packPmtuSchedule(project);
    const unpacked = unpackPmtu(packed.bytes);
    const tasks = unpacked.files.get("schedule/tasks.json")!;
    const tampered = new Uint8Array(tasks);
    tampered[0] = tampered[0]! ^ 0xff;

    // Rebuild zip with tampered tasks but original manifest checksums.
    const files: Record<string, Uint8Array> = {};
    for (const [k, v] of unpacked.files) {
      files[k] = k === "schedule/tasks.json" ? tampered : v;
    }
    const bad = zipEntries(files);
    expect(() => unpackPmtu(bad)).toThrow(/Checksum mismatch/);
    expect(sha256Digest(tampered)).not.toBe(sha256Digest(tasks));
  });

  it("keeps saved views: shared for the team, private back to their owner", () => {
    const KEVIN = "00000000-0000-4000-8000-000000000102";
    const { project } = createProjectFromWizard({
      org_id: DEMO_ORG_ID,
      name: `PMTU views ${Date.now()}`,
      creator: { id: KEVIN, name: "Kevin Ramdial" },
    });
    const crane = crypto.randomUUID();
    addResource({
      id: crane,
      org_id: project.org_id,
      project_id: project.id,
      msp_uid: 7,
      name: "Crane",
      type: "work",
      user_id: null,
      calendar_id: null,
    });
    createTask({
      org_id: project.org_id,
      project_id: project.id,
      title: "Lift steel",
      start_date: "2026-05-04",
      end_date: "2026-05-15",
    });
    const meeting = {
      ...defaultViewSettings(),
      zoom: "month" as const,
      columns: ["start" as const, "finish" as const],
      window: { from: "2026-05-01", to: "2026-07-31" },
    };
    const base = { org_id: project.org_id, project_id: project.id };
    createScheduleView({ ...base, name: "Site meeting", owner: KEVIN, shared: true, settings: meeting });
    createScheduleView({
      ...base,
      name: "Crane",
      owner: KEVIN,
      shared: true,
      settings: { ...meeting, filter: `res:${crane}` },
    });
    createScheduleView({ ...base, name: "Kevin's", owner: KEVIN, shared: false, settings: meeting });
    createScheduleView({ ...base, name: "Gone", owner: "left-the-company", shared: false, settings: meeting });

    const packed = packPmtuSchedule(project);
    expect(packed.manifest.contents).toContain("schedule/views.json");
    const raw = new TextDecoder().decode(unpackPmtu(packed.bytes).files.get("schedule/views.json")!);
    // Names, never user ids; a private view with no owner left is not packed.
    expect(raw).not.toContain(KEVIN);
    expect(raw).toContain("Kevin Ramdial");
    expect(raw).not.toContain("Gone");

    const restored = restorePmtuPackage({
      archive: packed.bytes,
      org_id: DEMO_ORG_ID,
      actor: { id: "restorer", name: "Rita" },
      mode: "create",
    });
    expect(restored.views).toBe(3);
    const views = listProjectViews(restored.project.id);
    const byName = new Map(views.map((v) => [v.name, v]));
    expect(byName.get("Site meeting")).toMatchObject({ shared: true, owner: "restorer", settings: meeting });
    expect(byName.get("Kevin's")).toMatchObject({ shared: false, owner: KEVIN });
    const newCrane = listResources(restored.project.id).find((r) => r.name === "Crane")!;
    expect(byName.get("Crane")?.settings.filter).toBe(`res:${newCrane.id}`);

    // Another organisation: Kevin isn't there, so his private view is skipped.
    const other = restorePmtuPackage({
      archive: packed.bytes,
      org_id: "org-pmtu-elsewhere",
      actor: { id: "x", name: "X" },
      mode: "create",
    });
    expect(other.views).toBe(2);
    expect(other.warnings).toContain(
      'Skipped private view "Kevin\'s": its owner is not in this organisation.'
    );

    // Restoring over the project again refreshes same-named views, no duplicates.
    const site = byName.get("Site meeting")!;
    updateScheduleView(site.id, { settings: { ...meeting, zoom: "day" } });
    const again = restorePmtuPackage({
      archive: packed.bytes,
      org_id: DEMO_ORG_ID,
      actor: { id: "restorer", name: "Rita" },
      mode: "update",
      projectId: restored.project.id,
      replaceConfirm: REPLACE_CONFIRM_TEXT,
    });
    expect(again.views).toBe(3);
    const after = listProjectViews(restored.project.id);
    expect(after).toHaveLength(3);
    expect(after.find((v) => v.name === "Site meeting")?.settings.zoom).toBe("month");
  });

  it("restores packages from before saved views (no views.json)", () => {
    const project = seedProject(`V${Date.now()}`);
    const packed = packPmtuSchedule(project);
    const unpacked = unpackPmtu(packed.bytes);
    const files: Record<string, Uint8Array> = {};
    for (const [k, v] of unpacked.files) {
      if (k !== "schedule/views.json" && k !== "manifest.json") files[k] = v;
    }
    const manifest = { ...unpacked.manifest, appVersion: "1.7.0" };
    manifest.contents = manifest.contents.filter((c) => c !== "schedule/views.json");
    const { ["schedule/views.json"]: _dropped, ...checksums } = manifest.checksums;
    void _dropped;
    manifest.checksums = checksums;
    const old = zipEntries({ "manifest.json": encodeJsonForPack(manifest), ...files });
    const restored = restorePmtuPackage({
      archive: old,
      org_id: "org-pmtu-1",
      actor: { id: "user-pmtu", name: "Pat" },
      mode: "create",
    });
    expect(restored.views).toBe(0);
    expect(restored.created).toBe(2);
  });

  it("keeps comments, replies, key decisions and status pulses (no user ids)", () => {
    const KEVIN = "00000000-0000-4000-8000-000000000102";
    const ANYA = "00000000-0000-4000-8000-000000000101";
    const { project } = createProjectFromWizard({
      org_id: DEMO_ORG_ID,
      name: `PMTU activity ${Date.now()}`,
      creator: { id: KEVIN, name: "Kevin Ramdial" },
    });
    const task = createTask({
      org_id: project.org_id,
      project_id: project.id,
      title: "Pour slab",
      start_date: "2026-05-04",
      end_date: "2026-05-08",
    });
    updateTask(task.id, { at_risk: true });
    const top = addComment({
      task_id: task.id,
      author_id: KEVIN,
      author_name: "Kevin Ramdial",
      body: `Which mix, @[Anya Admin](${ANYA})?`,
      created_at: "2026-05-01T10:00:00.000Z",
    });
    const reply = addComment({
      task_id: task.id,
      author_id: ANYA,
      author_name: "Anya Admin",
      body: "32 MPa, agreed with the engineer",
      parent_id: top.id,
      created_at: "2026-05-01T11:00:00.000Z",
    });
    setCommentPinned(reply.id, true, { id: KEVIN, name: "Kevin Ramdial" }, "2026-05-01T12:00:00.000Z");
    addComment({
      task_id: task.id,
      author_id: "gone-user",
      author_name: "Former Staff",
      body: "Old note",
      created_at: "2026-04-30T09:00:00.000Z",
    });
    addStatusUpdate({
      task,
      pulse: "at_risk",
      summary: "Pump booking not confirmed",
      author: { id: KEVIN, name: "Kevin Ramdial" },
      created_at: "2026-05-02T08:00:00.000Z",
    });

    const packed = packPmtuSchedule(project);
    expect(packed.manifest.contents).toContain("schedule/activity.json");
    const unpacked = unpackPmtu(packed.bytes);
    const text = new TextDecoder().decode(unpacked.files.get("schedule/activity.json")!);
    expect(text).not.toContain(KEVIN);
    expect(text).not.toContain(ANYA);
    expect(text).not.toContain("gone-user");
    expect(text).toContain("Which mix, @Anya Admin?");

    const restored = restorePmtuPackage({
      archive: packed.bytes,
      org_id: DEMO_ORG_ID,
      actor: { id: "restorer", name: "Rita" },
      mode: "create",
    });
    expect(restored.comments).toBe(3);
    expect(restored.statusUpdates).toBe(1);
    const [newTask] = listTasks(restored.project.id);
    expect(newTask?.at_risk).toBe(true);
    const comments = listComments(newTask!.id);
    const newTop = comments.find((c) => c.body.startsWith("Which mix"))!;
    const newReply = comments.find((c) => c.body.startsWith("32 MPa"))!;
    const old = comments.find((c) => c.body === "Old note")!;
    expect(newTop).toMatchObject({ author_id: KEVIN, author_name: "Kevin Ramdial", created_at: "2026-05-01T10:00:00.000Z" });
    expect(newReply).toMatchObject({
      parent_id: newTop.id,
      author_id: ANYA,
      pinned_at: "2026-05-01T12:00:00.000Z",
      pinned_by: KEVIN,
      pinned_by_name: "Kevin Ramdial",
    });
    expect(newTop.pinned_at ?? null).toBeNull();
    // Someone not in this organisation keeps their name, with no user behind it.
    expect(old).toMatchObject({ author_id: "", author_name: "Former Staff" });
    expect(listStatusUpdates(newTask!.id)).toEqual([
      expect.objectContaining({
        pulse: "at_risk",
        summary: "Pump booking not confirmed",
        author_id: KEVIN,
        project_id: restored.project.id,
        created_at: "2026-05-02T08:00:00.000Z",
      }),
    ]);
  });

  it("keeps input requests by name, answered or open, and notifies no one", () => {
    const KEVIN = "00000000-0000-4000-8000-000000000102";
    const SARA = "00000000-0000-4000-8000-000000000103";
    const { project } = createProjectFromWizard({
      org_id: DEMO_ORG_ID,
      name: `PMTU requests ${Date.now()}`,
      creator: { id: KEVIN, name: "Kevin Ramdial" },
    });
    const task = createTask({
      org_id: project.org_id,
      project_id: project.id,
      title: "Pour slab",
      start_date: "2026-05-04",
      end_date: "2026-05-08",
    });
    addInputRequest({
      task,
      from: { id: KEVIN, name: "Kevin Ramdial" },
      to: { id: SARA, name: "Sara Site" },
      question: "Which mix?",
      deadline: "2026-05-03",
      blocking: true,
      status: "answered",
      answer: "32 MPa",
      created_at: "2026-05-01T10:00:00.000Z",
      answered_at: "2026-05-01T12:00:00.000Z",
    });
    addInputRequest({
      task,
      from: { id: SARA, name: "Sara Site" },
      to: { id: "gone-user", name: "Former Staff" },
      question: "Pump booked?",
      deadline: null,
      blocking: false,
      created_at: "2026-05-02T10:00:00.000Z",
    });

    const packed = packPmtuSchedule(project);
    const text = new TextDecoder().decode(unpackPmtu(packed.bytes).files.get("schedule/activity.json")!);
    expect(text).not.toContain(KEVIN);
    expect(text).not.toContain(SARA);
    expect(text).not.toContain("gone-user");

    const restored = restorePmtuPackage({
      archive: packed.bytes,
      org_id: DEMO_ORG_ID,
      actor: { id: "restorer", name: "Rita" },
      mode: "create",
    });
    expect(restored.inputRequests).toBe(2);
    const [newTask] = listTasks(restored.project.id);
    const rows = listTaskInputRequests(newTask!.id);
    expect(rows.find((r) => r.question === "Which mix?")).toMatchObject({
      project_id: restored.project.id,
      from_user_id: KEVIN,
      to_user_id: SARA,
      to_name: "Sara Site",
      deadline: "2026-05-03",
      blocking: true,
      status: "answered",
      answer: "32 MPa",
      answered_at: "2026-05-01T12:00:00.000Z",
      pulse_id: null,
      notification_id: null,
    });
    expect(rows.find((r) => r.question === "Pump booked?")).toMatchObject({
      from_user_id: SARA,
      to_user_id: "",
      to_name: "Former Staff",
      status: "open",
    });
  });

  it("restores packages from before comments and pulses (no activity.json)", () => {
    const project = seedProject(`A${Date.now()}`);
    const packed = packPmtuSchedule(project);
    const unpacked = unpackPmtu(packed.bytes);
    const files: Record<string, Uint8Array> = {};
    for (const [k, v] of unpacked.files) {
      if (k !== "schedule/activity.json" && k !== "manifest.json") files[k] = v;
    }
    const manifest = { ...unpacked.manifest, appVersion: "1.10.0" };
    manifest.contents = manifest.contents.filter((c) => c !== "schedule/activity.json");
    const { ["schedule/activity.json"]: _dropped, ...checksums } = manifest.checksums;
    void _dropped;
    manifest.checksums = checksums;
    const old = zipEntries({ "manifest.json": encodeJsonForPack(manifest), ...files });
    const restored = restorePmtuPackage({
      archive: old,
      org_id: "org-pmtu-1",
      actor: { id: "user-pmtu", name: "Pat" },
      mode: "create",
    });
    expect(restored.comments).toBe(0);
    expect(restored.statusUpdates).toBe(0);
    expect(restored.riskEpisodes).toBe(0);
    expect(restored.inputRequests).toBe(0);
    expect(restored.created).toBe(2);
  });
  it("keeps handover notes with their task, state and people by name (no user ids)", () => {
    const KEVIN = "00000000-0000-4000-8000-000000000102";
    const ANYA = "00000000-0000-4000-8000-000000000101";
    const { project } = createProjectFromWizard({
      org_id: DEMO_ORG_ID,
      name: `PMTU handover ${Date.now()}`,
      creator: { id: KEVIN, name: "Kevin Ramdial" },
    });
    const task = createTask({
      org_id: project.org_id,
      project_id: project.id,
      title: "Pour slab",
      start_date: "2026-05-04",
      end_date: "2026-05-08",
    });
    createHandoverNote({
      org_id: project.org_id,
      project_id: project.id,
      body: `Hold Pour slab until the vendor confirms receipt, @[Anya Admin](${ANYA})`,
      task_id: task.id,
      author: { id: KEVIN, name: "Kevin Ramdial" },
      created_at: "2026-05-01T10:00:00.000Z",
    });
    const done = createHandoverNote({
      org_id: project.org_id,
      project_id: project.id,
      body: "Crane permit renewed",
      author: { id: ANYA, name: "Anya Admin" },
      created_at: "2026-05-02T10:00:00.000Z",
    });
    changeHandoverNote(done.id, "done", { id: KEVIN, name: "Kevin Ramdial" }, "2026-05-03T10:00:00.000Z");
    const gone = createHandoverNote({
      org_id: project.org_id,
      project_id: project.id,
      body: "Old gate code",
      author: { id: "gone-user", name: "Former Staff" },
      created_at: "2026-04-30T10:00:00.000Z",
    });
    changeHandoverNote(gone.id, "archive", { id: ANYA, name: "Anya Admin" }, "2026-05-04T10:00:00.000Z");

    const packed = packPmtuSchedule(project);
    expect(packed.manifest.contents).toContain("schedule/handover.json");
    const text = new TextDecoder().decode(unpackPmtu(packed.bytes).files.get("schedule/handover.json")!);
    expect(text).not.toContain(KEVIN);
    expect(text).not.toContain(ANYA);
    expect(text).not.toContain("gone-user");
    expect(text).toContain("confirms receipt, @Anya Admin");

    const restored = restorePmtuPackage({
      archive: packed.bytes,
      org_id: DEMO_ORG_ID,
      actor: { id: "restorer", name: "Rita" },
      mode: "create",
    });
    expect(restored.handoverNotes).toBe(3);
    const [newTask] = listTasks(restored.project.id);
    const notes = listProjectHandoverNotes(restored.project.id);
    expect(notes.find((n) => n.body.startsWith("Hold"))).toMatchObject({
      task_id: newTask!.id,
      author_id: KEVIN,
      author_name: "Kevin Ramdial",
      created_at: "2026-05-01T10:00:00.000Z",
      done_at: null,
      archived_at: null,
    });
    expect(notes.find((n) => n.body === "Crane permit renewed")).toMatchObject({
      author_id: ANYA,
      done_at: "2026-05-03T10:00:00.000Z",
      done_by: KEVIN,
      done_by_name: "Kevin Ramdial",
    });
    // Someone not in this organisation keeps their name, with no user behind it.
    expect(notes.find((n) => n.body === "Old gate code")).toMatchObject({
      author_id: "",
      author_name: "Former Staff",
      archived_at: "2026-05-04T10:00:00.000Z",
      archived_by: ANYA,
    });

    // Restoring the same package into the project again: the note follows
    // its task to the restored copy and nothing is added twice.
    const again = restorePmtuPackage({
      archive: packPmtuSchedule(restored.project).bytes,
      org_id: DEMO_ORG_ID,
      actor: { id: "restorer", name: "Rita" },
      mode: "update",
      projectId: restored.project.id,
      replaceConfirm: REPLACE_CONFIRM_TEXT,
    });
    expect(again.handoverNotes).toBe(0);
    const after = listProjectHandoverNotes(restored.project.id);
    expect(after).toHaveLength(3);
    const [copy] = listTasks(restored.project.id);
    expect(copy!.id).not.toBe(newTask!.id);
    expect(after.find((n) => n.body.startsWith("Hold"))?.task_id).toBe(copy!.id);
  });

  it("restores packages from before handover notes (no handover.json)", () => {
    const project = seedProject(`H${Date.now()}`);
    const packed = packPmtuSchedule(project);
    const unpacked = unpackPmtu(packed.bytes);
    const files: Record<string, Uint8Array> = {};
    for (const [k, v] of unpacked.files) {
      if (k !== "schedule/handover.json" && k !== "manifest.json") files[k] = v;
    }
    const manifest = { ...unpacked.manifest, appVersion: "1.11.0" };
    manifest.contents = manifest.contents.filter((c) => c !== "schedule/handover.json");
    const { ["schedule/handover.json"]: _dropped, ...checksums } = manifest.checksums;
    void _dropped;
    manifest.checksums = checksums;
    const old = zipEntries({ "manifest.json": encodeJsonForPack(manifest), ...files });
    const restored = restorePmtuPackage({
      archive: old,
      org_id: "org-pmtu-1",
      actor: { id: "user-pmtu", name: "Pat" },
      mode: "create",
    });
    expect(restored.handoverNotes).toBe(0);
    expect(listProjectHandoverNotes(restored.project.id)).toEqual([]);
  });

  it("keeps meeting notes: attendees by name, task links follow the tasks", () => {
    const KEVIN = "00000000-0000-4000-8000-000000000102";
    const ANYA = "00000000-0000-4000-8000-000000000101";
    const { project } = createProjectFromWizard({
      org_id: DEMO_ORG_ID,
      name: `PMTU notes ${Date.now()}`,
      creator: { id: KEVIN, name: "Kevin Ramdial" },
    });
    const task = createTask({
      org_id: project.org_id,
      project_id: project.id,
      title: "Book the crane",
      start_date: "2026-05-04",
      end_date: "2026-05-08",
    });
    const other = "00000000-0000-4000-8000-0000000009aa";
    const note = createMeetingNote({
      org_id: project.org_id,
      project_id: project.id,
      title: "Site meeting 4",
      meeting_date: "2026-05-01",
      attendee_ids: [KEVIN, ANYA, "gone-user"],
      body: [
        `Asked @[Anya Admin](${ANYA}) about the pour.`,
        `- [ ] Book the crane @Kevin by Friday ${taskMarker(project.id, task.id)}`,
        `- [ ] Old line ${taskMarker(project.id, other)}`,
      ].join("\n"),
      actor: { id: KEVIN, name: "Kevin Ramdial" },
      created_at: "2026-05-01T10:00:00.000Z",
      updated_at: "2026-05-01T11:00:00.000Z",
    });
    addNoteTaskLink({
      note,
      task_id: task.id,
      line_text: "- [ ] Book the crane @Kevin by Friday",
      actor: { id: KEVIN, name: "Kevin Ramdial" },
      created_at: "2026-05-01T10:30:00.000Z",
    });

    const packed = packPmtuSchedule(project);
    expect(packed.manifest.contents).toContain("notes/meeting-notes.json");
    const unpacked = unpackPmtu(packed.bytes);
    const text = new TextDecoder().decode(unpacked.files.get("notes/meeting-notes.json")!);
    expect(text).not.toContain(KEVIN);
    expect(text).not.toContain(ANYA);
    expect(text).toContain("Asked @Anya Admin about the pour.");

    const restored = restorePmtuPackage({
      archive: packed.bytes,
      org_id: DEMO_ORG_ID,
      actor: { id: "restorer", name: "Rita" },
      mode: "create",
    });
    expect(restored.notes).toBe(1);
    const [newTask] = listTasks(restored.project.id);
    const [copy] = listMeetingNotes(restored.project.id);
    expect(copy).toMatchObject({
      title: "Site meeting 4",
      meeting_date: "2026-05-01",
      attendee_ids: [KEVIN, ANYA],
      created_by: KEVIN,
      created_at: "2026-05-01T10:00:00.000Z",
      updated_at: "2026-05-01T11:00:00.000Z",
    });
    const lines = copy!.body.split("\n");
    expect(lines[1]).toBe(
      `- [ ] Book the crane @Kevin by Friday ${taskMarker(restored.project.id, newTask!.id)}`
    );
    // A link to a task that is not in the package is dropped.
    expect(lines[2]).toBe("- [ ] Old line");
    expect(listNoteTaskLinks(copy!.id)).toEqual([
      expect.objectContaining({
        task_id: newTask!.id,
        project_id: restored.project.id,
        created_by: KEVIN,
        created_at: "2026-05-01T10:30:00.000Z",
      }),
    ]);

    // Restoring over the same project re-links the note; no second copy.
    const again = restorePmtuPackage({
      archive: packPmtuSchedule(restored.project).bytes,
      org_id: DEMO_ORG_ID,
      actor: { id: "restorer", name: "Rita" },
      mode: "update",
      projectId: restored.project.id,
      replaceConfirm: REPLACE_CONFIRM_TEXT,
    });
    expect(again.notes).toBe(1);
    const notesAfter = listMeetingNotes(restored.project.id);
    expect(notesAfter).toHaveLength(1);
    const [liveTask] = listTasks(restored.project.id);
    expect(liveTask!.id).not.toBe(newTask!.id);
    expect(notesAfter[0]!.body).toContain(taskMarker(restored.project.id, liveTask!.id));
    expect(notesAfter[0]!.body).not.toContain(newTask!.id);
    expect(listNoteTaskLinks(copy!.id).map((l) => l.task_id)).toContain(liveTask!.id);
  });

  it("restores packages from before meeting notes (no meeting-notes.json)", () => {
    const project = seedProject(`N${Date.now()}`);
    const packed = packPmtuSchedule(project);
    const unpacked = unpackPmtu(packed.bytes);
    const drop = "notes/meeting-notes.json";
    const files: Record<string, Uint8Array> = {};
    for (const [k, v] of unpacked.files) {
      if (k !== drop && k !== "manifest.json") files[k] = v;
    }
    const manifest = { ...unpacked.manifest, appVersion: "1.13.0" };
    manifest.contents = manifest.contents.filter((c) => c !== drop);
    const { [drop]: _dropped, ...checksums } = manifest.checksums;
    void _dropped;
    manifest.checksums = checksums;
    const old = zipEntries({ "manifest.json": encodeJsonForPack(manifest), ...files });
    const restored = restorePmtuPackage({
      archive: old,
      org_id: "org-pmtu-1",
      actor: { id: "user-pmtu", name: "Pat" },
      mode: "create",
    });
    expect(restored.notes).toBe(0);
    expect(restored.created).toBe(2);
    expect(listMeetingNotes(restored.project.id)).toEqual([]);
  });
});
