import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { emails } = vi.hoisted(() => ({ emails: [] as Record<string, unknown>[] }));

vi.mock("@/lib/email/send", () => ({
  queueEmail: async (row: Record<string, unknown>) => {
    emails.push(row);
    return row;
  },
}));

import { DEMO_ORG_ID } from "@/lib/permissions";
import { listNotifications } from "@/modules/notifications/store";
import { addProjectMember, createProjectFromWizard } from "@/modules/projects/store";
import {
  EPISODE_DUE_SOON_EVENT,
  EPISODE_OVERDUE_EVENT,
  runEpisodeReminders,
} from "@/modules/tasks/episode-reminders";
import {
  closeEpisode,
  createTask,
  getEpisode,
  openEpisode,
  patchEpisode,
  updateTask,
} from "@/modules/tasks/store";

const ADMIN = "00000000-0000-4000-8000-000000000101";
const PM = "00000000-0000-4000-8000-000000000102";
const SITE = "00000000-0000-4000-8000-000000000103";
const VIEWER = "00000000-0000-4000-8000-000000000104";

/** 08:00 in Trinidad and Tobago on `day`. */
const at = (day: string) => new Date(`${day}T12:00:00Z`);
const notes = (userId: string, event: string, taskId: string) =>
  listNotifications(userId).filter((n) => n.event_key === event && n.entity_id === taskId);

function setup(code: string) {
  const { project } = createProjectFromWizard({
    org_id: DEMO_ORG_ID,
    code,
    name: `Reminders ${code}`,
    creator: { id: PM, name: "Kevin Ramdial" },
  });
  addProjectMember({ project_id: project.id, user_id: SITE, user_name: "Sara Site", project_role: "member" });
  const make = (title: string) => {
    const t = createTask({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      title,
      start_date: "2031-01-01",
      end_date: "2031-03-01",
    });
    // The assignee is not on the project team.
    updateTask(t.id, { assignee_id: VIEWER, assignee_name: "Vince Viewer" });
    return t;
  };
  return { project, make };
}

beforeEach(() => {
  emails.length = 0;
});

describe("runEpisodeReminders", () => {
  it("heads-up to the assignee the day before; the team the day after, then weekly", async () => {
    const { project, make } = setup("REM1");
    const steel = make("Steel erection");
    const ep = openEpisode({
      task: steel,
      level: "blocked",
      since: "2031-01-05",
      target: "2031-01-15",
      source: "health",
      actor: { id: PM, name: "Kevin Ramdial" },
    });

    expect((await runEpisodeReminders({ now: at("2031-01-13") })).headsUp).toBe(0);

    const eve = await runEpisodeReminders({ now: at("2031-01-14"), baseUrl: "https://pm.example/" });
    expect(eve).toMatchObject({ date: "2031-01-14", headsUp: 1, overdue: 0 });
    expect(notes(VIEWER, EPISODE_DUE_SOON_EVENT, steel.id)).toHaveLength(1);
    expect(notes(PM, EPISODE_DUE_SOON_EVENT, steel.id)).toHaveLength(0);
    expect(notes(VIEWER, EPISODE_DUE_SOON_EVENT, steel.id)[0]).toMatchObject({
      project_id: project.id,
      href: `/projects/${project.id}/tasks?task=${steel.id}`,
    });
    expect(emails.map((e) => e.to_email)).toEqual(["viewer@pm-tu.local"]);
    expect(String(emails[0]!.html)).toContain(`https://pm.example/projects/${project.id}/tasks?task=${steel.id}`);
    // Once only.
    expect((await runEpisodeReminders({ now: at("2031-01-14") })).headsUp).toBe(0);
    expect(getEpisode(ep.id)?.heads_up_on).toBe("2031-01-14");

    // The target day itself: nothing yet.
    expect((await runEpisodeReminders({ now: at("2031-01-15") })).overdue).toBe(0);

    emails.length = 0;
    const after = await runEpisodeReminders({ now: at("2031-01-16") });
    expect(after).toMatchObject({ overdue: 1, notified: 3, emailed: 3 });
    for (const id of [PM, SITE, VIEWER]) {
      const [n] = notes(id, EPISODE_OVERDUE_EVENT, steel.id);
      expect(n?.title).toBe("Still blocked: “Steel erection” is 1 day past its back-on-track date");
    }
    expect(notes(ADMIN, EPISODE_OVERDUE_EVENT, steel.id)).toHaveLength(0);
    expect(getEpisode(ep.id)).toMatchObject({ reminded_on: "2031-01-16", reminder_count: 1 });

    // Same morning again (another worker, a restart): no repeat.
    expect((await runEpisodeReminders({ now: at("2031-01-16") })).overdue).toBe(0);
    expect((await runEpisodeReminders({ now: at("2031-01-22") })).overdue).toBe(0);
    expect((await runEpisodeReminders({ now: at("2031-01-23") })).overdue).toBe(1);
    expect(getEpisode(ep.id)?.reminder_count).toBe(2);
    expect(notes(SITE, EPISODE_OVERDUE_EVENT, steel.id)).toHaveLength(2);

    // Back on track: no more reminders.
    closeEpisode(ep.id, { reason: "on_track", actor: { id: PM, name: "Kevin Ramdial" }, at: "2031-01-24T15:00:00.000Z" });
    expect((await runEpisodeReminders({ now: at("2031-02-10") })).overdue).toBe(0);
  });

  it("bundles one e-mail per person, and stops once back on track, finished or the date moves", async () => {
    const { make } = setup("REM2");
    const a = make("Formwork");
    const b = make("Rebar");
    const c = make("Pour");
    const d = make("Cure");
    const actor = { id: PM, name: "Kevin Ramdial" };
    const epA = openEpisode({ task: a, level: "at_risk", since: "2032-02-01", target: "2032-02-10", source: "health", actor });
    openEpisode({ task: b, level: "at_risk", since: "2032-02-01", target: "2032-02-10", source: "health", actor });
    const epC = openEpisode({ task: c, level: "at_risk", since: "2032-02-01", target: "2032-02-10", source: "health", actor });
    closeEpisode(epC.id, { reason: "on_track", actor, at: "2032-02-09T15:00:00.000Z" });
    openEpisode({ task: d, level: "at_risk", since: "2032-02-01", target: "2032-02-10", source: "health", actor });
    updateTask(d.id, { status: "done", progress: 100 });

    const res = await runEpisodeReminders({ now: at("2032-02-11") });
    expect(res).toMatchObject({ overdue: 2, emailed: 3 });
    const pmMail = emails.filter((e) => e.to_email === "pm@pm-tu.local");
    expect(pmMail).toHaveLength(1);
    expect(pmMail[0]!.subject).toBe("[EdgeProjects] 2 tasks at risk or blocked need attention");
    expect(String(pmMail[0]!.html)).toContain("Formwork");
    expect(String(pmMail[0]!.html)).toContain("Rebar");
    expect(notes(PM, EPISODE_OVERDUE_EVENT, c.id)).toHaveLength(0);
    expect(notes(PM, EPISODE_OVERDUE_EVENT, d.id)).toHaveLength(0);

    // Moving the date (the panel clears the reminder days) starts over.
    patchEpisode(epA.id, { target: "2032-02-20", heads_up_on: null, reminded_on: null });
    const moved = await runEpisodeReminders({ now: at("2032-02-12") });
    expect(moved.overdue).toBe(0);
    expect((await runEpisodeReminders({ now: at("2032-02-19") })).headsUp).toBe(1);
  });
});
