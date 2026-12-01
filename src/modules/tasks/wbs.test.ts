import { describe, expect, it } from "vitest";

import { createProjectFromWizard } from "@/modules/projects/store";
import {
  createTask,
  fillEmptyWbsCodes,
  listTasks,
  reparentTask,
} from "@/modules/tasks/store";
import {
  fileHasWbsCodes,
  nextSiblingCode,
  outlineCodesFromLevels,
  plannedOutlineCodes,
} from "@/modules/tasks/wbs";

describe("WBS outline helpers", () => {
  it("assigns 1, 1.1, 1.2.1 as next sibling under parent", () => {
    expect(nextSiblingCode([], null)).toBe("1");
    expect(nextSiblingCode([{ wbs_code: "1" }], null)).toBe("2");
    expect(nextSiblingCode([{ wbs_code: "1.1" }, { wbs_code: "1.2" }], "1")).toBe(
      "1.3"
    );
    expect(nextSiblingCode([{ wbs_code: "1.2.1" }], "1.2")).toBe("1.2.2");
  });

  it("builds outline codes from levels without overwriting file WBS", () => {
    expect(
      outlineCodesFromLevels([
        { outlineLevel: 1, wbs: "" },
        { outlineLevel: 2, wbs: "" },
        { outlineLevel: 2, wbs: "" },
        { outlineLevel: 1, wbs: "" },
      ])
    ).toEqual(["1", "1.1", "1.2", "2"]);
    expect(
      outlineCodesFromLevels([
        { outlineLevel: 1, wbs: "A" },
        { outlineLevel: 2, wbs: "A.1" },
        { outlineLevel: 2, wbs: "" },
      ])
    ).toEqual(["A", "A.1", "A.2"]);
  });

  it("fills empty tree codes and keeps imported Adventure-style WBS", () => {
    const planned = plannedOutlineCodes([
      { id: "root", parent_id: null, wbs_code: "1" },
      { id: "a", parent_id: "root", wbs_code: "1.1" },
      { id: "b", parent_id: "root", wbs_code: "1.2" },
      { id: "empty-root", parent_id: null, wbs_code: null },
      { id: "empty-child", parent_id: "empty-root", wbs_code: "" },
    ]);
    expect(planned.get("root")).toBe("1");
    expect(planned.get("a")).toBe("1.1");
    expect(planned.get("b")).toBe("1.2");
    expect(planned.get("empty-root")).toBe("2");
    expect(planned.get("empty-child")).toBe("2.1");
  });

  it("detects whether a file already has WBS codes", () => {
    expect(fileHasWbsCodes([{ wbs: "" }, { wbs: "  " }])).toBe(false);
    expect(fileHasWbsCodes([{ wbs: "" }, { wbs: "1.2" }])).toBe(true);
  });
});

describe("create / reparent WBS", () => {
  function project() {
    return createProjectFromWizard({
      org_id: "org-1",
      name: "WBS auto",
      creator: { id: "u1", name: "Pat" },
    }).project;
  }

  it("persists next sibling on create and Add subtask", () => {
    const p = project();
    const a = createTask({
      org_id: "org-1",
      project_id: p.id,
      title: "Root A",
    });
    const b = createTask({
      org_id: "org-1",
      project_id: p.id,
      title: "Root B",
    });
    const child = createTask({
      org_id: "org-1",
      project_id: p.id,
      title: "Child",
      parent_id: a.id,
    });
    expect(a.wbs_code).toBe("1");
    expect(b.wbs_code).toBe("2");
    expect(child.wbs_code).toBe("1.1");
  });

  it("keeps an explicit import code, including empty", () => {
    const p = project();
    const kept = createTask({
      org_id: "org-1",
      project_id: p.id,
      title: "Imported",
      wbs_code: "1.2.1",
    });
    const blank = createTask({
      org_id: "org-1",
      project_id: p.id,
      title: "No file WBS",
      wbs_code: null,
    });
    expect(kept.wbs_code).toBe("1.2.1");
    expect(blank.wbs_code).toBeNull();
  });

  it("recomputes the moved branch when auto WBS is on", () => {
    const p = project();
    const a = createTask({
      org_id: "org-1",
      project_id: p.id,
      title: "A",
    });
    const b = createTask({
      org_id: "org-1",
      project_id: p.id,
      title: "B",
    });
    const child = createTask({
      org_id: "org-1",
      project_id: p.id,
      title: "A.1",
      parent_id: a.id,
    });
    const grand = createTask({
      org_id: "org-1",
      project_id: p.id,
      title: "A.1.1",
      parent_id: child.id,
    });
    const res = reparentTask(child.id, b.id, child.version, { autoWbs: true });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.task.wbs_code).toBe("2.1");
    expect(listTasks(p.id).find((t) => t.id === grand.id)?.wbs_code).toBe(
      "2.1.1"
    );
  });

  it("does not recompute on reparent when auto is off", () => {
    const p = project();
    const a = createTask({
      org_id: "org-1",
      project_id: p.id,
      title: "A",
      wbs_code: "10",
    });
    const b = createTask({
      org_id: "org-1",
      project_id: p.id,
      title: "B",
      wbs_code: "20",
    });
    const child = createTask({
      org_id: "org-1",
      project_id: p.id,
      title: "Custom",
      parent_id: a.id,
      wbs_code: "10.9",
    });
    const res = reparentTask(child.id, b.id, child.version, { autoWbs: false });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.task.parent_id).toBe(b.id);
    expect(res.task.wbs_code).toBe("10.9");
  });

  it("fillEmptyWbsCodes assigns outline and skips imported codes", () => {
    const p = project();
    const imported = createTask({
      org_id: "org-1",
      project_id: p.id,
      title: "Adventure Housing Development",
      wbs_code: "1",
    });
    const child = createTask({
      org_id: "org-1",
      project_id: p.id,
      title: "Contract Award",
      parent_id: imported.id,
      wbs_code: "1.1",
    });
    const empty = createTask({
      org_id: "org-1",
      project_id: p.id,
      title: "Manual root",
      wbs_code: null,
    });
    const emptyChild = createTask({
      org_id: "org-1",
      project_id: p.id,
      title: "Manual child",
      parent_id: empty.id,
      wbs_code: null,
    });
    const { updated } = fillEmptyWbsCodes(p.id);
    expect(updated).toBeGreaterThanOrEqual(2);
    expect(listTasks(p.id).find((t) => t.id === imported.id)?.wbs_code).toBe(
      "1"
    );
    expect(listTasks(p.id).find((t) => t.id === child.id)?.wbs_code).toBe("1.1");
    expect(listTasks(p.id).find((t) => t.id === empty.id)?.wbs_code).toBe("2");
    expect(listTasks(p.id).find((t) => t.id === emptyChild.id)?.wbs_code).toBe(
      "2.1"
    );
  });

  it("attaches dependencies for every listed task in one pass", () => {
    const p = project();
    const a = createTask({
      org_id: "org-1",
      project_id: p.id,
      title: "Pred",
    });
    const b = createTask({
      org_id: "org-1",
      project_id: p.id,
      title: "Succ",
      dependencies: [
        { depends_on_task_id: a.id, type: "FS", lag_days: 1 },
      ],
    });
    const listed = listTasks(p.id);
    expect(listed.find((t) => t.id === b.id)?.dependencies).toEqual([
      expect.objectContaining({ depends_on_task_id: a.id, type: "FS", lag_days: 1 }),
    ]);
    expect(listed.find((t) => t.id === a.id)?.dependencies).toEqual([]);
  });
});
