import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { fanoutPresence, subscribeLiveSse } from "@/lib/live/hub";
import { fitPresencePush } from "@/lib/live/presence";
import {
  cleanViewLabel,
  describeViewer,
  othersOnly,
  parsePresencePush,
  presenceViewLabel,
  type PresencePush,
  type ProjectViewer,
} from "@/lib/live/presence-types";

const kevin: ProjectViewer = {
  userId: "kevin",
  name: "Kevin Ramdial",
  role: "Project Manager",
  views: ["Schedule · Gantt"],
};
const anya: ProjectViewer = {
  userId: "anya",
  name: "Anya Admin",
  role: "Admin",
  views: ["Tasks", "Budget"],
};

describe("project presence labels", () => {
  it("names the tab, plus the work view when it adds something", () => {
    expect(presenceViewLabel("Schedule", "Gantt")).toBe("Schedule · Gantt");
    expect(presenceViewLabel("Tasks", "Table")).toBe("Tasks · Table");
    expect(presenceViewLabel("Roadmap", "Roadmap")).toBe("Roadmap");
    expect(presenceViewLabel("Budget", null)).toBe("Budget");
  });

  it("keeps labels from the browser short and plain", () => {
    expect(cleanViewLabel("Schedule · Gantt")).toBe("Schedule · Gantt");
    expect(cleanViewLabel("<script>alert(1)</script>Tasks")).toBe(
      "scriptalert(1)/scriptTasks"
    );
    expect(cleanViewLabel("x".repeat(80))).toHaveLength(48);
    expect(cleanViewLabel("   ")).toBeNull();
    expect(cleanViewLabel(42)).toBeNull();
  });

  it("says who is viewing which tab", () => {
    expect(describeViewer(kevin)).toBe(
      "Kevin Ramdial is viewing Schedule · Gantt"
    );
    expect(describeViewer(anya)).toBe("Anya Admin is viewing Tasks and Budget");
    expect(describeViewer({ name: "Sara Site", views: [] })).toBe(
      "Sara Site is viewing this project"
    );
    expect(othersOnly([kevin, anya], "kevin")).toEqual([anya]);
  });

  it("reads only well-formed pushes", () => {
    expect(
      parsePresencePush({
        orgId: "o",
        projectId: "p",
        viewers: [kevin, { name: 3 }],
      })
    ).toEqual({
      orgId: "o",
      projectId: "p",
      viewers: [kevin],
    });
    expect(parsePresencePush({ projectId: "p", viewers: [] })).toBeNull();
    expect(parsePresencePush("nope")).toBeNull();
  });

  it("trims a crowded list to fit a NOTIFY payload", () => {
    const many: ProjectViewer[] = Array.from({ length: 60 }, (_, i) => ({
      userId: `user-${i}-${"x".repeat(40)}`,
      name: `Person ${i} ${"y".repeat(40)}`,
      role: "Project Manager",
      views: ["Schedule · Gantt", "Tasks · Board", "Budget", "Procurement"],
    }));
    const json = fitPresencePush({ orgId: "o", projectId: "p", viewers: many });
    expect(new TextEncoder().encode(json).length).toBeLessThanOrEqual(7500);
    const back = parsePresencePush(JSON.parse(json))!;
    expect(back.viewers.length).toBeGreaterThan(10);
    expect(back.viewers.length).toBeLessThan(60);
  });
});

describe("presence fan-out over the live hub", () => {
  it("sends each open stream its own chunk and skips streams without presence", () => {
    const got: string[] = [];
    const plain: string[] = [];
    const push: PresencePush = {
      orgId: "o",
      projectId: "p",
      viewers: [kevin, anya],
    };
    const offA = subscribeLiveSse({
      enqueue: (c) => got.push(c),
      close: () => {},
      presence: (p) =>
        `event: presence\ndata: ${JSON.stringify({ projectId: p.projectId, viewers: othersOnly(p.viewers, "kevin") })}\n\n`,
    });
    const offB = subscribeLiveSse({
      enqueue: (c) => got.push(`B:${c}`),
      close: () => {},
      // Cannot open this project: nothing sent.
      presence: () => null,
    });
    const offC = subscribeLiveSse({
      enqueue: (c) => plain.push(c),
      close: () => {},
    });
    fanoutPresence(push);
    offA();
    offB();
    offC();
    expect(got).toHaveLength(1);
    expect(got[0]).toContain('"projectId":"p"');
    expect(got[0]).toContain("Anya Admin");
    expect(got[0]).not.toContain("Kevin Ramdial");
    expect(plain).toEqual([]);
  });
});
