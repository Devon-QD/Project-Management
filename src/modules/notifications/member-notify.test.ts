import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const emails = vi.hoisted(() => [] as Record<string, unknown>[]);

vi.mock("@/lib/email/send", () => ({
  queueEmail: async (row: Record<string, unknown>) => {
    emails.push(row);
    return row;
  },
}));

import type { SessionPayload } from "@/lib/auth/session";
import { persistGlobal } from "@/lib/persistence/state";
import { notifyProjectMemberChange } from "@/modules/notifications/engine";
import { resolveChannels } from "@/modules/notifications/rules";
import { listNotifications } from "@/modules/notifications/store";
import { createProjectFromWizard } from "@/modules/projects/store";

const ORG = "00000000-0000-4000-8000-000000000001";
const ACTOR = "00000000-0000-4000-8000-000000000102";
const MEMBER = "00000000-0000-4000-8000-000000000104";
const TEAMMATE = "00000000-0000-4000-8000-000000000103";

const session = {
  sub: ACTOR,
  email: "pm@pm-tu.local",
  full_name: "Kevin Ramdial",
  org_id: ORG,
  role_name: "Project Manager",
} as SessionPayload;

describe("notifyProjectMemberChange", () => {
  beforeEach(() => {
    emails.length = 0;
  });

  it("toasts member.added on the same channels as mention.created", () => {
    expect(resolveChannels("member.added", MEMBER)).toEqual(
      expect.arrayContaining(["in_app", "toast", "email"])
    );
    expect(resolveChannels("mention.created", MEMBER)).toEqual(
      expect.arrayContaining(["in_app", "toast", "email"])
    );
  });

  it("pushes an in-app notice and skips self", async () => {
    const project = createProjectFromWizard({
      org_id: ORG,
      name: "Member notify",
      creator: { id: ACTOR, name: "Kevin Ramdial" },
    }).project;
    persistGlobal().touched.delete("notifications");
    await notifyProjectMemberChange({
      org_id: ORG,
      project_id: project.id,
      project_code: project.code,
      project_name: project.name,
      event_key: "member.added",
      actor: session,
      user: {
        id: MEMBER,
        email: "viewer@pm-tu.local",
        full_name: "Vince Viewer",
      },
      project_role: "viewer",
      remainingUserIds: [ACTOR, TEAMMATE, MEMBER],
    });
    const [note] = listNotifications(MEMBER, 1);
    expect(note).toMatchObject({
      event_key: "member.added",
      title: `Kevin Ramdial added you to ${project.code} · ${project.name}`,
      href: `/projects/${project.id}`,
    });
    expect(note?.channels).toEqual(expect.arrayContaining(["in_app", "toast"]));
    const teammateNote = listNotifications(TEAMMATE).find(
      (n) => n.event_key === "member.added"
    );
    expect(teammateNote).toMatchObject({
      title: `Kevin Ramdial added Vince Viewer to ${project.code} · ${project.name}`,
      body: "Vince Viewer was added as Viewer.",
      href: `/projects/${project.id}`,
    });
    expect(persistGlobal().touched.has("notifications")).toBe(true);
    expect(emails.length).toBeGreaterThanOrEqual(2);

    await notifyProjectMemberChange({
      org_id: ORG,
      project_id: project.id,
      project_code: project.code,
      project_name: project.name,
      event_key: "member.added",
      actor: session,
      user: {
        id: ACTOR,
        email: "pm@pm-tu.local",
        full_name: "Kevin Ramdial",
      },
      project_role: "pm",
    });
    expect(
      listNotifications(ACTOR).filter((n) => n.event_key === "member.added")
    ).toEqual([]);
  });

  it("notifies the removed person after dismiss would have run", async () => {
    const project = createProjectFromWizard({
      org_id: ORG,
      name: "Member removed",
      creator: { id: ACTOR, name: "Kevin Ramdial" },
    }).project;
    await notifyProjectMemberChange({
      org_id: ORG,
      project_id: project.id,
      project_code: project.code,
      project_name: project.name,
      event_key: "member.removed",
      actor: session,
      user: {
        id: MEMBER,
        email: "viewer@pm-tu.local",
        full_name: "Vince Viewer",
      },
      remainingUserIds: [ACTOR, TEAMMATE],
    });
    const note = listNotifications(MEMBER).find(
      (n) => n.event_key === "member.removed"
    );
    expect(note).toMatchObject({
      href: `/projects/${project.id}`,
      body: "You are no longer on this project team.",
    });
    const teammateNote = listNotifications(TEAMMATE).find(
      (n) => n.event_key === "member.removed"
    );
    expect(teammateNote).toMatchObject({
      title: `Kevin Ramdial removed Vince Viewer from ${project.code} · ${project.name}`,
      href: `/projects/${project.id}`,
    });
    expect(
      listNotifications(ACTOR).filter((n) => n.event_key === "member.removed")
    ).toEqual([]);
  });
});
