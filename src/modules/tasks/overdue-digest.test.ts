import { describe, expect, it, vi } from "vitest";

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
import { createProjectFromWizard } from "@/modules/projects/store";
import { hasDigestRun, runOverdueDigest } from "@/modules/tasks/overdue-digest";
import { createTask, updateTask } from "@/modules/tasks/store";

const PM = "00000000-0000-4000-8000-000000000102";
const SITE = "00000000-0000-4000-8000-000000000103";

describe("runOverdueDigest", () => {
  it("sends one digest per user per day and escalates seriously overdue to the PM", async () => {
    const { project } = createProjectFromWizard({
      org_id: DEMO_ORG_ID,
      name: "Digest test",
      creator: { id: PM, name: "Kevin Ramdial" },
    });
    const late = createTask({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      title: "Rebar inspection",
      start_date: "2030-01-01",
      end_date: "2030-01-02",
    });
    updateTask(late.id, { assignee_id: SITE, assignee_name: "Site" });
    const soon = createTask({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      title: "Order formwork",
      start_date: "2030-01-10",
      end_date: "2030-01-16",
    });
    updateTask(soon.id, { ball_in_court_id: SITE, ball_in_court_name: "Site" });

    const now = new Date("2030-01-15T12:00:00Z");
    const first = await runOverdueDigest({ now });
    expect(first.date).toBe("2030-01-15");
    expect(hasDigestRun("2030-01-15", SITE)).toBe(true);
    expect(hasDigestRun("2030-01-15", PM)).toBe(true);

    const siteNote = listNotifications(SITE).find((n) => n.event_key === "task.overdue_digest");
    expect(siteNote?.title).toContain("1 overdue");
    expect(siteNote?.title).toContain("1 due soon");
    expect(siteNote?.body).toContain("Rebar inspection");
    expect(siteNote?.entity_id).toBe(late.id);
    expect(siteNote?.project_id).toBe(project.id);
    expect(siteNote?.href).toBe(`/projects/${project.id}/tasks?task=${late.id}`);

    const pmNote = listNotifications(PM).find((n) => n.event_key === "task.overdue_digest");
    expect(pmNote?.title).toContain("seriously overdue escalated");
    expect(pmNote?.body).toContain("Escalated: Rebar inspection");
    expect(pmNote?.body).not.toContain("Order formwork");
    expect(pmNote?.entity_id).toBe(late.id);
    expect(pmNote?.href).toBe(`/projects/${project.id}/tasks?task=${late.id}`);

    const again = await runOverdueDigest({ now });
    expect(again.notified).toBe(0);
    expect(again.skipped).toBeGreaterThanOrEqual(2);
    expect(
      listNotifications(SITE).filter((n) => n.event_key === "task.overdue_digest")
    ).toHaveLength(1);
  });

  it("lists flagged and blocked tasks for the ball holder", async () => {
    const { project } = createProjectFromWizard({
      org_id: DEMO_ORG_ID,
      name: "Digest blocked test",
      creator: { id: PM, name: "Kevin Ramdial" },
    });
    const pred = createTask({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      title: "Survey set-out",
      start_date: "2031-03-01",
      end_date: "2031-03-20",
    });
    const succ = createTask({
      org_id: DEMO_ORG_ID,
      project_id: project.id,
      title: "Pile driving",
      start_date: "2031-03-05",
      end_date: "2031-03-25",
    });
    updateTask(succ.id, {
      ball_in_court_id: SITE,
      ball_in_court_name: "Site",
      dependencies: [{ depends_on_task_id: pred.id, type: "FS", lag_days: 0 }],
    });
    updateTask(pred.id, {
      ball_in_court_id: SITE,
      ball_in_court_name: "Site",
      overdue_flag_reason: "Surveyor not on site",
    });

    await runOverdueDigest({ now: new Date("2031-03-10T12:00:00Z") });
    const note = listNotifications(SITE).find(
      (n) => n.event_key === "task.overdue_digest" && n.body.includes("Pile driving")
    );
    expect(note?.title).toContain("1 blocked");
    expect(note?.body).toContain("Survey set-out (");
    expect(note?.body).toContain("marked overdue");
    expect(note?.body).toContain("Blocked: Pile driving");
    expect(note?.body).toContain("waiting on Survey set-out");
  });
});
