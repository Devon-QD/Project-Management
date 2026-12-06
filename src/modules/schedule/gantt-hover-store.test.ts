import { describe, expect, it, vi } from "vitest";

import { createGanttHoverStore } from "@/modules/schedule/gantt-hover-store";

describe("gantt hover store", () => {
  it("tells subscribers only when the hover really changes", () => {
    const store = createGanttHoverStore();
    const fn = vi.fn();
    const off = store.subscribe(fn);
    store.setHover({ kind: "task", id: "t1", x: 10, y: 20 });
    store.setHover({ kind: "task", id: "t1", x: 10, y: 20 });
    expect(fn).toHaveBeenCalledTimes(1);
    store.setHover({ kind: "task", id: "t1", x: 11, y: 20 });
    expect(fn).toHaveBeenCalledTimes(2);
    store.setLink({ key: "a>b", x: 1, y: 2 });
    store.setLink({ key: "a>b", x: 1, y: 2 });
    expect(fn).toHaveBeenCalledTimes(3);
    expect(store.get().hover).toMatchObject({ id: "t1" });
    expect(store.get().link?.key).toBe("a>b");
    store.clear();
    store.clear();
    expect(fn).toHaveBeenCalledTimes(4);
    expect(store.get()).toEqual({ hover: null, link: null });
    off();
    store.setHover({ kind: "package", pkgId: "p", x: 0, y: 0 });
    expect(fn).toHaveBeenCalledTimes(4);
  });
});
