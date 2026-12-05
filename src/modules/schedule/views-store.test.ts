import { describe, expect, it } from "vitest";

import { defaultViewSettings } from "@/modules/schedule/view-settings";
import {
  cleanViewName,
  countViews,
  createScheduleView,
  deleteScheduleView,
  getScheduleView,
  listViewsFor,
  updateScheduleView,
  viewAccess,
  viewNameTaken,
} from "@/modules/schedule/views-store";

const project = () => `proj-views-${Math.random().toString(36).slice(2, 10)}`;

function view(projectId: string, over: { name: string; owner: string; shared: boolean; settings?: unknown }) {
  return createScheduleView({
    org_id: "org-views",
    project_id: projectId,
    settings: defaultViewSettings(),
    ...over,
  });
}

describe("who can see and change a view", () => {
  const shared = { owner: "ann", shared: true };
  const priv = { owner: "ann", shared: false };
  it.each([
    // view, user, can edit the schedule, sees, changes
    [shared, "ann", true, true, true],
    [shared, "ann", false, true, false],
    [shared, "bob", true, true, true],
    [shared, "bob", false, true, false],
    [priv, "ann", false, true, true],
    [priv, "ann", true, true, true],
    [priv, "bob", true, false, false],
    [priv, "bob", false, false, false],
  ])("%o as %s (schedule.edit %s)", (v, userId, canEditShared, see, change) => {
    const a = viewAccess(v, { userId, canEditShared });
    expect({ see: a.see, change: a.change }).toEqual({ see, change });
  });
});

describe("schedule_views store", () => {
  it("lists shared views and only your own private ones, shared first, by name", () => {
    const p = project();
    view(p, { name: "zeta (team)", owner: "ann", shared: true });
    view(p, { name: "Alpha (team)", owner: "bob", shared: true });
    view(p, { name: "Ann's", owner: "ann", shared: false });
    view(p, { name: "Bob's", owner: "bob", shared: false });
    view(project(), { name: "Elsewhere", owner: "ann", shared: true });

    const ann = listViewsFor(p, { userId: "ann", canEditShared: false });
    expect(ann.map((v) => [v.name, v.mine, v.canChange])).toEqual([
      ["Alpha (team)", false, false],
      ["zeta (team)", true, false],
      ["Ann's", true, true],
    ]);
    const bobEditor = listViewsFor(p, { userId: "bob", canEditShared: true });
    expect(bobEditor.map((v) => [v.name, v.canChange])).toEqual([
      ["Alpha (team)", true],
      ["zeta (team)", true],
      ["Bob's", true],
    ]);
  });

  it("saves and reads back the settings, cleaned", () => {
    const p = project();
    const v = view(p, {
      name: "  Site   meeting  ",
      owner: "ann",
      shared: true,
      settings: { zoom: "day", columns: ["finish", "start"], filter: "critical", secret: 1 },
    });
    expect(v.name).toBe("Site meeting");
    const back = getScheduleView(v.id)!;
    expect(back.settings).toEqual({
      ...defaultViewSettings(),
      zoom: "day",
      columns: ["start", "finish"],
      filter: "critical",
    });
    expect(back.settings).not.toHaveProperty("secret");
  });

  it("names are unique per list, ignoring case and spacing", () => {
    const p = project();
    view(p, { name: "Look ahead", owner: "ann", shared: true });
    view(p, { name: "Mine", owner: "ann", shared: false });
    const taken = (name: string, shared: boolean, owner: string) =>
      viewNameTaken({ projectId: p, name, shared, owner });
    expect(taken("look  AHEAD", true, "bob")).toBe(true);
    // A private view may share a shared view's name, and two people may
    // each have their own "Mine".
    expect(taken("Look ahead", false, "ann")).toBe(false);
    expect(taken("mine", false, "ann")).toBe(true);
    expect(taken("mine", false, "bob")).toBe(false);
    expect(countViews({ projectId: p, shared: true, owner: "zed" })).toBe(1);
    expect(countViews({ projectId: p, shared: false, owner: "ann" })).toBe(1);
    expect(cleanViewName("x".repeat(200))).toHaveLength(80);
  });

  it("renames, overwrites settings and deletes", () => {
    const p = project();
    const v = view(p, { name: "Draft", owner: "ann", shared: false });
    const renamed = updateScheduleView(v.id, { name: "Final" })!;
    expect(renamed.name).toBe("Final");
    expect(renamed.settings).toEqual(defaultViewSettings());
    const updated = updateScheduleView(v.id, { settings: { zoom: "quarter", baseline: false } })!;
    expect(updated.settings.zoom).toBe("quarter");
    expect(updated.settings.baseline).toBe(false);
    expect(updated.name).toBe("Final");
    expect(deleteScheduleView(v.id)?.name).toBe("Final");
    expect(getScheduleView(v.id)).toBeNull();
    expect(deleteScheduleView(v.id)).toBeNull();
    expect(updateScheduleView(v.id, { name: "Ghost" })).toBeNull();
  });

  it("remembers All links / Selected only (views saved before 1.10.0 read as All)", () => {
    const p = project();
    const v = view(p, {
      name: "Chain only",
      owner: "ann",
      shared: true,
      settings: { ...defaultViewSettings(), links: "selected" },
    });
    expect(getScheduleView(v.id)!.settings.links).toBe("selected");
    expect(updateScheduleView(v.id, { settings: { links: "all" } })!.settings.links).toBe("all");
    const { links: _dropped, ...old } = defaultViewSettings();
    void _dropped;
    const legacy = view(p, { name: "Old view", owner: "ann", shared: true, settings: old });
    expect(getScheduleView(legacy.id)!.settings.links).toBe("all");
  });
});
