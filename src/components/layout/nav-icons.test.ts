import { describe, expect, it } from "vitest";

import {
  LEFT_NAV_ICONS,
  isNavHrefActive,
  navIconForPath,
} from "@/components/layout/nav-icons";

describe("navIconForPath", () => {
  it("maps each left-nav href to that item's icon", () => {
    for (const item of LEFT_NAV_ICONS) {
      expect(navIconForPath(item.href)).toBe(item.icon);
    }
  });

  it("uses Projects for home redirect and workspace subpages", () => {
    const projects = LEFT_NAV_ICONS.find((i) => i.href === "/projects")!.icon;
    expect(navIconForPath("/projects")).toBe(projects);
    expect(navIconForPath("/projects/abc")).toBe(projects);
    expect(navIconForPath("/")).toBe(null);
  });

  it("treats admin as Settings, matching the sidebar", () => {
    const settings = LEFT_NAV_ICONS.find((i) => i.href === "/settings")!.icon;
    expect(navIconForPath("/settings")).toBe(settings);
    expect(navIconForPath("/settings/organization")).toBe(settings);
    expect(navIconForPath("/settings/security")).toBe(settings);
    expect(navIconForPath("/admin/users")).toBe(settings);
  });

  it("uses Projects for new-project and workspace subpages", () => {
    const projects = LEFT_NAV_ICONS.find((i) => i.href === "/projects")!.icon;
    expect(navIconForPath("/projects/new")).toBe(projects);
    expect(navIconForPath("/projects/p1/budget")).toBe(projects);
  });

  it("uses Roadmap for org roadmap", () => {
    const roadmap = LEFT_NAV_ICONS.find((i) => i.href === "/roadmap")!.icon;
    expect(navIconForPath("/roadmap")).toBe(roadmap);
  });

  it("uses Masters for master schedule pages", () => {
    const masters = LEFT_NAV_ICONS.find((i) => i.href === "/masters")!.icon;
    expect(navIconForPath("/masters")).toBe(masters);
    expect(navIconForPath("/masters/new")).toBe(masters);
    expect(navIconForPath("/masters/abc/edit")).toBe(masters);
  });

  it("uses Procurement and Directory prefixes", () => {
    const procurement = LEFT_NAV_ICONS.find(
      (i) => i.href === "/procurement"
    )!.icon;
    const directory = LEFT_NAV_ICONS.find((i) => i.href === "/directory")!.icon;
    expect(navIconForPath("/procurement/orders/1")).toBe(procurement);
    expect(navIconForPath("/directory/deleted")).toBe(directory);
  });

  it("falls back to chrome icons for inbox / account / announcements", () => {
    expect(navIconForPath("/inbox")).toBeTruthy();
    expect(navIconForPath("/account/notifications")).toBeTruthy();
    expect(navIconForPath("/announcements")).toBeTruthy();
  });
});

describe("isNavHrefActive", () => {
  it("matches sidebar home and prefix rules", () => {
    expect(isNavHrefActive("/projects", "/projects")).toBe(true);
    expect(isNavHrefActive("/projects/abc", "/projects")).toBe(true);
    expect(isNavHrefActive("/admin/roles", "/settings")).toBe(true);
    expect(isNavHrefActive("/my-work", "/my-work")).toBe(true);
  });
});
