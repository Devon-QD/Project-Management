import { describe, expect, it } from "vitest";

import { projectKpis } from "@/lib/dashboard/kpis";
import { createProjectFromWizard } from "@/modules/projects/store";
import { computeInterfaceOverlay } from "@/modules/schedule/interface-links";
import {
  addInterfaceLink,
  addMasterMember,
  createMaster,
  deleteMaster,
  getMaster,
  listInterfaceLinks,
  listMasterMembers,
  listMastersForProject,
  removeInterfaceLink,
  removeMasterMember,
  replaceMembers,
  taskCount,
  tasksForMaster,
} from "@/modules/schedule/master-store";
import { createTask, listAllTasks } from "@/modules/tasks/store";

function project(name: string) {
  return createProjectFromWizard({
    org_id: "org-master",
    name,
    creator: { id: "u1", name: "Tester" },
  }).project;
}

describe("master schedule membership", () => {
  it("adds a project to two masters without copying tasks", () => {
    const a = project("Jetty programme job");
    createTask({
      org_id: "org-master",
      project_id: a.id,
      title: "Piling",
    });
    const before = taskCount();
    const masterA = createMaster({
      org_id: "org-master",
      name: "2026 Housing Programme",
      created_by: "u1",
      members: [{ project_id: a.id }],
    });
    const masterB = createMaster({
      org_id: "org-master",
      name: "TURHCL portfolio",
      created_by: "u1",
    });
    const added = addMasterMember(masterB.id, a.id);
    expect(added.ok).toBe(true);
    expect(taskCount()).toBe(before);
    expect(listMastersForProject(a.id).map((m) => m.id).sort()).toEqual(
      [masterA.id, masterB.id].sort()
    );
    expect(tasksForMaster(masterA.id).map((t) => t.id)).toEqual(
      tasksForMaster(masterB.id).map((t) => t.id)
    );
  });

  it("removing a member leaves project tasks intact", () => {
    const p = project("Keep tasks job");
    const task = createTask({
      org_id: "org-master",
      project_id: p.id,
      title: "Site setup",
    });
    const master = createMaster({
      org_id: "org-master",
      name: "Remove-member master",
      created_by: "u1",
      members: [{ project_id: p.id }],
    });
    expect(removeMasterMember(master.id, p.id)).toBe(true);
    expect(listMasterMembers(master.id)).toHaveLength(0);
    expect(listAllTasks().some((t) => t.id === task.id)).toBe(true);
  });

  it("deleting a master drops membership rows, not tasks", () => {
    const p = project("Delete-master job");
    const task = createTask({
      org_id: "org-master",
      project_id: p.id,
      title: "Foundation",
    });
    const master = createMaster({
      org_id: "org-master",
      name: "Throwaway master",
      created_by: "u1",
      members: [{ project_id: p.id }],
    });
    expect(deleteMaster(master.id)).toBe(true);
    expect(getMaster(master.id)).toBeNull();
    expect(listMasterMembers(master.id)).toHaveLength(0);
    expect(listAllTasks().some((t) => t.id === task.id)).toBe(true);
  });

  it("empty master health is na with no fake percent", () => {
    const master = createMaster({
      org_id: "org-master",
      name: "Empty programme",
      created_by: "u1",
    });
    const kpis = projectKpis(tasksForMaster(master.id), null);
    expect(kpis.health).toBe("na");
    expect(kpis.taskCount).toBe(0);
    expect(kpis.pctComplete).toBe(0);
  });

  it("replaceMembers skips unknown projects and keeps one row per project", () => {
    const p = project("Unique member job");
    const master = createMaster({
      org_id: "org-master",
      name: "Replace members",
      created_by: "u1",
    });
    replaceMembers(master.id, "org-master", [
      { project_id: p.id, wbs_prefix: "1.2" },
      { project_id: p.id, wbs_prefix: "1.3" },
      { project_id: "missing-project" },
    ]);
    const rows = listMasterMembers(master.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.project_id).toBe(p.id);
    expect(rows[0]?.wbs_prefix).toBe("1.2");
  });
});

describe("master interface links", () => {
  it("stores FS/SS/FF/SF + lag without copying tasks", () => {
    const a = project("Interface A");
    const b = project("Interface B");
    const pred = createTask({
      org_id: "org-master",
      project_id: a.id,
      title: "Commencement",
      start_date: "2026-03-01",
      end_date: "2026-03-10",
    });
    const succ = createTask({
      org_id: "org-master",
      project_id: b.id,
      title: "Site setup",
      start_date: "2026-03-08",
      end_date: "2026-03-12",
    });
    const before = taskCount();
    const master = createMaster({
      org_id: "org-master",
      name: "Interface programme",
      created_by: "u1",
      members: [{ project_id: a.id }, { project_id: b.id }],
    });
    const added = addInterfaceLink({
      master_id: master.id,
      pred_task_id: pred.id,
      succ_task_id: succ.id,
      type: "FS",
      lag_days: 2,
    });
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(added.link.label).toBe("FS+2d");
    expect(taskCount()).toBe(before);
    expect(succ.start_date).toBe("2026-03-08");
    const overlay = computeInterfaceOverlay(tasksForMaster(master.id), [
      added.link,
    ]);
    expect(overlay.find((o) => o.id === succ.id)?.start).toBe("2026-03-13");
  });

  it("refuses same-project links and A→B→A cycles with names", () => {
    const a = project("Cycle A");
    const b = project("Cycle B");
    const pred = createTask({
      org_id: "org-master",
      project_id: a.id,
      title: "Commencement",
    });
    const succ = createTask({
      org_id: "org-master",
      project_id: b.id,
      title: "Site setup",
    });
    const master = createMaster({
      org_id: "org-master",
      name: "Cycle master",
      created_by: "u1",
      members: [{ project_id: a.id }, { project_id: b.id }],
    });
    const same = addInterfaceLink({
      master_id: master.id,
      pred_task_id: pred.id,
      succ_task_id: pred.id,
      type: "SS",
      lag_days: 0,
    });
    expect(same.ok).toBe(false);
    if (same.ok) return;
    expect(same.error).toBe("same_project");
    expect(
      addInterfaceLink({
        master_id: master.id,
        pred_task_id: pred.id,
        succ_task_id: succ.id,
        type: "FF",
        lag_days: 1,
      }).ok
    ).toBe(true);
    const loop = addInterfaceLink({
      master_id: master.id,
      pred_task_id: succ.id,
      succ_task_id: pred.id,
      type: "SF",
      lag_days: 0,
    });
    expect(loop.ok).toBe(false);
    if (loop.ok) return;
    expect(loop.error).toBe("cycle");
    expect(loop.message).toMatch(/Circular interface/);
    expect(loop.message).toMatch(/Commencement/);
    expect(loop.message).toMatch(/Site setup/);
  });

  it("dropping a member drops interface rows, not tasks", () => {
    const a = project("Drop A");
    const b = project("Drop B");
    const pred = createTask({
      org_id: "org-master",
      project_id: a.id,
      title: "Piling",
    });
    const succ = createTask({
      org_id: "org-master",
      project_id: b.id,
      title: "Deck",
    });
    const master = createMaster({
      org_id: "org-master",
      name: "Drop-member master",
      created_by: "u1",
      members: [{ project_id: a.id }, { project_id: b.id }],
    });
    addInterfaceLink({
      master_id: master.id,
      pred_task_id: pred.id,
      succ_task_id: succ.id,
      type: "FS",
      lag_days: 0,
    });
    expect(listInterfaceLinks(master.id)).toHaveLength(1);
    expect(removeMasterMember(master.id, b.id)).toBe(true);
    expect(listInterfaceLinks(master.id)).toHaveLength(0);
    expect(listAllTasks().some((t) => t.id === succ.id)).toBe(true);
    expect(removeInterfaceLink(master.id, "missing")).toBe(false);
  });
});
