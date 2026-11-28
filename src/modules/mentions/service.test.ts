import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { events, emails } = vi.hoisted(() => ({
  events: [] as Record<string, unknown>[],
  emails: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/events/emit", () => ({
  emitEvent: async (row: Record<string, unknown>) => {
    events.push(row);
  },
}));
vi.mock("@/lib/email/send", () => ({
  queueEmail: async (row: Record<string, unknown>) => {
    emails.push(row);
    return row;
  },
}));

import { DEMO_ORG_ID } from "@/lib/permissions";
import type { SessionPayload } from "@/lib/auth/session";
import { formatMentionToken } from "@/lib/mentions/tokens";
import { plainMentions } from "@/modules/mentions/plain";
import { listMentionsForUser } from "@/modules/mentions/store";
import { renderReportEmailHtml } from "@/modules/reports/email";
import { mentionHref, processMentions } from "@/modules/mentions/service";
import { persistGlobal } from "@/lib/persistence/state";
import { addProjectMember } from "@/modules/projects/store";
import { listNotifications } from "@/modules/notifications/store";
import { resolveChannels } from "@/modules/notifications/rules";

const ADMIN = "00000000-0000-4000-8000-000000000101";
const PM = "00000000-0000-4000-8000-000000000102";
const SITE = "00000000-0000-4000-8000-000000000103";
const VINCE = "00000000-0000-4000-8000-000000000104";

const session = {
  sub: PM,
  email: "pm@pm-tu.local",
  full_name: "Kevin Ramdial",
  org_id: DEMO_ORG_ID,
  role_name: "Project Manager",
} as SessionPayload;

describe("processMentions", () => {
  beforeEach(() => {
    events.length = 0;
    emails.length = 0;
  });

  it("stores a mention + notification per user, skips self, unknown ids and repeats", async () => {
    addProjectMember({
      project_id: "p-1",
      user_id: SITE,
      user_name: "Sara Site",
      project_role: "member",
    });
    const text = `Please check ${formatMentionToken("Sara Site", SITE)} and ${formatMentionToken("Me", PM)} ${formatMentionToken("Ghost", "nope")}`;
    const input = {
      session,
      source_type: "task_comment" as const,
      source_id: "c-1",
      source_label: "Pour slab",
      text,
      project_id: "p-1",
      parent_type: "task",
      parent_id: "t-1",
    };
    const created = await processMentions(input);
    expect(created.map((m) => m.mentioned_user_id)).toEqual([SITE]);
    expect(created[0]).toMatchObject({
      author_id: PM,
      project_id: "p-1",
      href: "/projects/p-1/tasks?task=t-1&highlight=comment-c-1",
    });
    expect(created[0]!.notification_id).toBeTruthy();

    const [note] = listNotifications(SITE, 1);
    expect(note).toMatchObject({
      event_key: "mention.created",
      title: "Kevin Ramdial mentioned you in a comment on task “Pour slab”",
      href: created[0]!.href,
    });
    expect(events.map((e) => e.event_key)).toEqual(["mention.created"]);
    expect(emails).toHaveLength(1);
    expect(String(emails[0]!.html)).toContain("@Sara Site");

    expect(await processMentions(input)).toEqual([]);
    expect(
      listMentionsForUser(SITE).filter((m) => m.source_id === "c-1")
    ).toHaveLength(1);
    expect(persistGlobal().touched.has("mentions")).toBe(true);
    expect(persistGlobal().touched.has("notifications")).toBe(true);
    expect(resolveChannels("mention.created", SITE)).toEqual(
      expect.arrayContaining(["in_app", "toast"])
    );
  });

  it("builds deep links for every source type", () => {
    expect(
      mentionHref({ source_type: "rfi", source_id: "r", project_id: "p" })
    ).toBe("/projects/p/control?tab=rfis&highlight=rfi-r");
    expect(
      mentionHref({
        source_type: "announcement",
        source_id: "a",
        project_id: null,
      })
    ).toBe("/announcements?highlight=announcement-a");
    expect(
      mentionHref({ source_type: "report", source_id: "run1", project_id: "p" })
    ).toBe("/projects/p/reports?run=run1&highlight=report-text-run1");
  });

  it("skips people whose role cannot open the source", async () => {
    addProjectMember({
      project_id: "p-1",
      user_id: SITE,
      user_name: "Sara Site",
      project_role: "member",
    });
    const created = await processMentions({
      session,
      source_type: "report",
      source_id: "run-x",
      source_label: "Report",
      text: `${formatMentionToken("Sara Site", SITE)} ${formatMentionToken("Vince", VINCE)} ${formatMentionToken("Anya Admin", ADMIN)}`,
      project_id: "p-1",
      requiredPermission: "reports.view",
    });
    expect(created.map((m) => m.mentioned_user_id)).toEqual([ADMIN]);
  });

  it("skips off-roster mentions even when the org role could open the source", async () => {
    const created = await processMentions({
      session,
      source_type: "task",
      source_id: "t-off",
      source_label: "Hidden task",
      text: formatMentionToken("Vince", VINCE),
      project_id: "p-1",
    });
    expect(created).toEqual([]);
  });

  it("prints report text with live names and no tokens", () => {
    expect(
      plainMentions(`Ask ${formatMentionToken("Old Name", SITE)} today`)
    ).toBe("Ask @Sara Site today");
  });

  it("report e-mail HTML never leaks raw tokens", () => {
    const html = renderReportEmailHtml(
      {
        project: { name: "P", code: "C" },
        period: { from: "2026-11-01", to: "2026-11-25" },
        asOf: "2026-11-25",
        generatedAt: "2026-11-25T12:00:00Z",
        summary: {
          pctComplete: 10,
          plannedPct: 20,
          taskCount: 0,
          svPts: 0,
          svDays: 0,
          budgetUsedPct: null,
          actual: 0,
          bac: 0,
          openIssues: { total: 0 },
          health: "na",
          healthReasons: [],
        },
        risks: [],
      } as unknown as Parameters<typeof renderReportEmailHtml>[0],
      {
        narrative: `Owner ${formatMentionToken("Sara Site", SITE)}`,
        reportUrl: "/r",
      }
    );
    expect(html).toContain("Owner @Sara Site");
    expect(html).not.toContain(SITE);
  });
});
