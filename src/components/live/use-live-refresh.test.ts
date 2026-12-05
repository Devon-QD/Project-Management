import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {} }),
  usePathname: () => "/projects/p1/schedule",
}));

import {
  pollLiveEvents,
  projectIdFromPath,
  topicsForPath,
} from "@/components/live/use-live-refresh";

describe("live refresh routing", () => {
  it("scopes schedule, procurement, field, budget, and my-work", () => {
    expect(projectIdFromPath("/projects/p1/schedule")).toBe("p1");
    expect(projectIdFromPath("/masters/m1/gantt")).toBe("m1");
    expect(topicsForPath("/projects/p1/schedule")).toEqual([
      "schedule",
      "project",
    ]);
    expect(topicsForPath("/projects/p1/procurement")).toEqual([
      "procurement",
      "schedule",
      "project",
    ]);
    expect(topicsForPath("/projects/p1/field")).toEqual(["field", "project"]);
    expect(topicsForPath("/projects/p1/budget")).toEqual(["budget", "project"]);
    expect(topicsForPath("/my-work")).toEqual(["my-work", "project"]);
    expect(topicsForPath("/inbox")).toEqual(["my-work", "project"]);
    expect(topicsForPath("/account/sessions")).toEqual(["my-work", "project"]);
    expect(topicsForPath("/projects")).toEqual(["my-work", "project"]);
    // Notes saves refresh the notes pane, never the page under it.
    expect(topicsForPath("/projects/p1")).not.toContain("notes");
    expect(topicsForPath("/projects/p1/documents")).not.toContain("notes");
  });

  it("catches up poll from seq 0 without replaying historical events", () => {
    const body = {
      seq: 12,
      events: [
        {
          seq: 10,
          topic: "project",
          orgId: null,
          projectId: "p1",
          entityType: "project",
          entityId: "p1",
          actorId: null,
        },
        {
          seq: 12,
          topic: "my-work",
          orgId: null,
          projectId: null,
          entityType: "notification",
          entityId: "n1",
          actorId: null,
        },
      ],
    };
    const catchUp = pollLiveEvents(0, body);
    expect(catchUp.lastSeq).toBe(12);
    expect(catchUp.events).toEqual([]);
    const next = pollLiveEvents(12, {
      seq: 13,
      events: [
        {
          seq: 13,
          topic: "project",
          orgId: null,
          projectId: "p1",
          entityType: "project",
          entityId: "p1",
          actorId: "u1",
        },
      ],
    });
    expect(next.lastSeq).toBe(13);
    expect(next.events).toHaveLength(1);
    expect(next.events[0]?.seq).toBe(13);
  });
});
