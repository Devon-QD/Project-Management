import { beforeEach, describe, expect, it, vi } from "vitest";

const { required, audits } = vi.hoisted(() => ({
  required: [] as { key: string; projectId?: string | null }[],
  audits: [] as { action: string; before_data?: unknown; after_data?: unknown }[],
}));

vi.mock("@/modules/auth/actions", () => ({
  requireSession: async () => ({
    sub: "user-1",
    email: "pm@example.com",
    full_name: "Pat Manager",
    org_id: "org-1",
    role_name: "Project Manager",
    status: "active",
  }),
}));

vi.mock("@/lib/permissions/check", () => ({
  requirePermission: async (_s: unknown, key: string, opts?: { projectId?: string | null }) => {
    required.push({ key, projectId: opts?.projectId ?? null });
  },
}));

vi.mock("@/lib/permissions/project-acl", () => ({
  canWriteProject: () => true,
}));

vi.mock("@/lib/audit/log", () => ({
  logAudit: async (row: { action: string; before_data?: unknown; after_data?: unknown }) => {
    audits.push(row);
  },
}));

vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
// Saving a calendar reschedules automatic tasks (auto-reschedule is server-only).
vi.mock("server-only", () => ({}));

vi.mock("@/lib/persistence/sync", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/persistence/sync")>();
  return { ...actual, flushPersistence: async () => undefined, reloadSqlCollections: async () => undefined };
});

import { createProjectFromWizard } from "@/modules/projects/store";
import { createTask, getTask } from "@/modules/tasks/store";
import {
  createProjectCalendarAction,
  saveCalendarWorkingTimesAction,
} from "@/modules/schedule/calendar-actions";
import {
  addCalendar,
  getCalendar,
  updateCalendar,
  workCalendarOf,
  type ScheduleCalendar,
} from "@/modules/schedule/import/store";
import { toWorkCalendar } from "@/lib/working-days";

const LUNCH = [
  { from: "08:00", to: "12:00" },
  { from: "13:00", to: "17:00" },
];

function project() {
  return createProjectFromWizard({
    org_id: "org-1",
    name: "Working times",
    creator: { id: "user-1", name: "Pat" },
  }).project;
}

function dayBased(projectId: string): ScheduleCalendar {
  return addCalendar({
    id: crypto.randomUUID(),
    project_id: projectId,
    msp_uid: 1,
    name: "Standard",
    is_project_calendar: true,
    hours_per_day: 7.5,
    weekdays: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, working: day >= 1 && day <= 5 })),
    exceptions: [{ date: "2027-03-17", name: "Holiday", working: false }],
  });
}

beforeEach(() => {
  required.length = 0;
  audits.length = 0;
});

describe("calendar store", () => {
  it("leaves a day-based calendar exactly as it was", () => {
    const row = dayBased(project().id);
    expect(row.working_times).toBeUndefined();
    expect(row.hours_per_day).toBe(7.5);
    expect(workCalendarOf(row)).toEqual(toWorkCalendar(row));
  });

  it("keeps weekday flags and hours per day in step with the working times", () => {
    const row = dayBased(project().id);
    updateCalendar(row.id, {
      working_times: [[], LUNCH, LUNCH, LUNCH, LUNCH, [{ from: "08:00", to: "12:00" }], [{ from: "07:00", to: "11:00" }]],
    });
    const saved = getCalendar(row.id)!;
    expect(saved.hours_per_day).toBe(8);
    expect(saved.weekdays.map((d) => d.working)).toEqual([false, true, true, true, true, true, true]);
    // Name and exceptions survive a patch that does not mention them.
    expect(saved.name).toBe("Standard");
    expect(saved.exceptions).toEqual([{ date: "2027-03-17", name: "Holiday", working: false }]);
    expect((workCalendarOf(saved) as { times?: unknown }).times).toEqual(saved.working_times);
  });

  it("a patch that leaves fields undefined does not wipe them", () => {
    const row = dayBased(project().id);
    updateCalendar(row.id, { name: undefined, exceptions: undefined, weekdays: row.weekdays });
    expect(getCalendar(row.id)!.name).toBe("Standard");
    expect(getCalendar(row.id)!.exceptions).toHaveLength(1);
  });
});

describe("saveCalendarWorkingTimesAction", () => {
  it("saves shift hours and exception hours, audited, under schedule.manage", async () => {
    const p = project();
    const row = dayBased(p.id);
    const res = await saveCalendarWorkingTimesAction({
      calendarId: row.id,
      working_times: [[], LUNCH, LUNCH, LUNCH, LUNCH, [{ from: "08:00", to: "12:00" }], []],
      exceptions: [
        { date: "2027-03-17", name: "Holiday", working: false },
        { date: "2027-03-18", name: "Half day", working: true, times: [{ from: "08:00", to: "12:00" }] },
      ],
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.calendar.hours_per_day).toBe(8);
    expect(res.calendar.exceptions[1]).toEqual({
      date: "2027-03-18",
      name: "Half day",
      working: true,
      times: [{ from: "08:00", to: "12:00" }],
    });
    expect(required).toContainEqual({ key: "schedule.manage", projectId: p.id });
    expect(audits.map((a) => a.action)).toEqual(["schedule_calendar_working_times_updated"]);
    expect(audits[0]!.before_data).toMatchObject({ hours_per_day: 7.5, week: ["Day-based (hours per day only)"] });
    expect(audits[0]!.after_data).toMatchObject({
      hours_per_day: 8,
      week: expect.arrayContaining(["Fri: 08:00–12:00", "Mon: 08:00–12:00, 13:00–17:00", "Sun: Day off"]),
    });
  });

  it("refuses overlaps, overnight pieces and a week with no hours, saying why", async () => {
    const row = dayBased(project().id);
    const overlap = await saveCalendarWorkingTimesAction({
      calendarId: row.id,
      working_times: [[], [{ from: "08:00", to: "12:00" }, { from: "11:00", to: "15:00" }], [], [], [], [], []],
    });
    expect(overlap).toEqual({ ok: false, error: "Mon: 08:00–12:00 and 11:00–15:00 overlap." });
    const overnight = await saveCalendarWorkingTimesAction({
      calendarId: row.id,
      working_times: [[], [{ from: "22:00", to: "06:00" }], [], [], [], [], []],
    });
    expect(overnight.ok).toBe(false);
    const none = await saveCalendarWorkingTimesAction({ calendarId: row.id, working_times: [[], [], [], [], [], [], []] });
    expect(none).toEqual({ ok: false, error: "Give at least one working day some hours, or remove the working times." });
    expect(getCalendar(row.id)!.working_times).toBeUndefined();
    expect(audits).toEqual([]);
  });

  it("goes back to a day-based calendar that keeps its hours per day", async () => {
    const row = dayBased(project().id);
    await saveCalendarWorkingTimesAction({ calendarId: row.id, working_times: [[], LUNCH, LUNCH, LUNCH, LUNCH, LUNCH, []] });
    const res = await saveCalendarWorkingTimesAction({ calendarId: row.id, working_times: null });
    expect(res.ok && res.calendar.working_times).toBeNull();
    expect(getCalendar(row.id)!.hours_per_day).toBe(8);
    expect(workCalendarOf(getCalendar(row.id)!)).toEqual(toWorkCalendar(getCalendar(row.id)!));
  });

  it("does not touch another org's calendar", async () => {
    const other = createProjectFromWizard({ org_id: "org-2", name: "Theirs", creator: { id: "u9", name: "Sam" } }).project;
    const row = dayBased(other.id);
    const res = await saveCalendarWorkingTimesAction({ calendarId: row.id, working_times: [[], LUNCH, [], [], [], [], []] });
    expect(res.ok).toBe(false);
    expect(getCalendar(row.id)!.working_times).toBeUndefined();
  });
});

describe("createProjectCalendarAction", () => {
  it("gives a project with no calendar its project calendar from a preset", async () => {
    const p = project();
    const res = await createProjectCalendarAction({ projectId: p.id, preset: "site" });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.calendar).toMatchObject({ name: "Standard", is_project_calendar: true, hours_per_day: 8 });
    expect(res.calendar.working_times![1]).toEqual([
      { from: "07:00", to: "12:00" },
      { from: "13:00", to: "16:00" },
    ]);
    expect(res.calendar.weekdays.filter((d) => d.working).map((d) => d.day)).toEqual([1, 2, 3, 4, 5]);
    expect(audits.map((a) => a.action)).toEqual(["schedule_calendar_created"]);
  });
});

describe("working times and automatic tasks (1.23 + 1.24)", () => {
  it("moves automatic tasks when a save makes another day a working day", async () => {
    const p = project();
    const row = dayBased(p.id);
    // Fri 5 Mar 2027, held there; its follower starts on the next working day.
    const a = createTask({
      org_id: "org-1",
      project_id: p.id,
      title: "Pour footings",
      start_date: "2027-03-05",
      end_date: "2027-03-05",
      constraint_type: "SNET",
      constraint_date: "2027-03-05",
    });
    const b = createTask({
      org_id: "org-1",
      project_id: p.id,
      title: "Strip forms",
      start_date: "2027-03-08",
      end_date: "2027-03-08",
      dependencies: [{ depends_on_task_id: a.id, type: "FS", lag_days: 0 }],
    });
    for (const t of [a, b]) Object.assign(getTask(t.id)!, { schedule_mode: "auto" });

    // Saturday mornings become working time.
    const res = await saveCalendarWorkingTimesAction({
      calendarId: row.id,
      working_times: [[], LUNCH, LUNCH, LUNCH, LUNCH, LUNCH, [{ from: "07:00", to: "12:00" }]],
    });
    expect(res.ok).toBe(true);
    expect(getTask(a.id)!.start_date).toBe("2027-03-05");
    expect(getTask(b.id)!.start_date).toBe("2027-03-06");
    expect(getTask(b.id)!.end_date).toBe("2027-03-06");
  });
});

describe("a calendar change keeps automatic tasks' durations (1.25)", () => {
  it("keeps working days when a day in the task stops being a working day", async () => {
    const p = project();
    const row = dayBased(p.id);
    // Mon 1 – Fri 5 Mar 2027: five working days.
    const t = createTask({
      org_id: "org-1",
      project_id: p.id,
      title: "Blockwork",
      start_date: "2027-03-01",
      end_date: "2027-03-05",
      constraint_type: "SNET",
      constraint_date: "2027-03-01",
    });
    Object.assign(getTask(t.id)!, { schedule_mode: "auto" });
    const res = await saveCalendarWorkingTimesAction({
      calendarId: row.id,
      working_times: [[], LUNCH, LUNCH, LUNCH, LUNCH, LUNCH, []],
      exceptions: [
        { date: "2027-03-17", name: "Holiday", working: false },
        { date: "2027-03-03", name: "Site closed", working: false },
      ],
    });
    expect(res.ok).toBe(true);
    // Still five working days, so it now finishes on Monday.
    expect(getTask(t.id)!.start_date).toBe("2027-03-01");
    expect(getTask(t.id)!.end_date).toBe("2027-03-08");
  });

  it("keeps a part-day task's working hours when the hours change", async () => {
    const p = project();
    const row = dayBased(p.id);
    updateCalendar(row.id, { working_times: [[], LUNCH, LUNCH, LUNCH, LUNCH, LUNCH, []] });
    // Mon 1 Mar 08:00–12:00: four working hours.
    const t = createTask({
      org_id: "org-1",
      project_id: p.id,
      title: "Inspect",
      start_date: "2027-03-01",
      end_date: "2027-03-01",
      end_time: "12:00",
      constraint_type: "SNET",
      constraint_date: "2027-03-01",
    });
    Object.assign(getTask(t.id)!, { schedule_mode: "auto" });
    // Mondays become 08:00–10:00 only.
    const res = await saveCalendarWorkingTimesAction({
      calendarId: row.id,
      working_times: [[], [{ from: "08:00", to: "10:00" }], LUNCH, LUNCH, LUNCH, LUNCH, []],
    });
    expect(res.ok).toBe(true);
    const after = getTask(t.id)!;
    // Still four hours: two on Monday, two on Tuesday morning.
    expect(after.start_date).toBe("2027-03-01");
    expect(after.start_time ?? null).toBeNull();
    expect(after.end_date).toBe("2027-03-02");
    expect(after.end_time).toBe("10:00");
  });
});
