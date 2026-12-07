import { describe, expect, it } from "vitest";

import { createProjectFromWizard } from "@/modules/projects/store";
import { applyCanonical } from "@/modules/schedule/import/apply";
import { diffScheduleImport } from "@/modules/schedule/import/diff";
import {
  FIELD_PROTECTION_MATRIX,
  inspectTaskProtection,
} from "@/modules/schedule/import/protection";
import {
  applyScheduleDiffSelection,
  scheduleDiffSelectionSchema,
} from "@/modules/schedule/import/selective-apply";
import {
  parseMspProject,
  sampleMspXml,
} from "@/modules/schedule/import/msp-xml";
import {
  addComment,
  listTasks,
  updateTask,
} from "@/modules/tasks/store";

function project() {
  return createProjectFromWizard({
    org_id: "org-1",
    name: "Diff apply",
    creator: { id: "user-1", name: "Pat" },
  }).project;
}

function seed(pId: string, stamp = "App") {
  applyCanonical({
    org_id: "org-1",
    project_id: pId,
    filename: "first.xml",
    actor: { id: "user-1", name: "Pat" },
    parsed: parseMspProject(sampleMspXml(stamp)),
  });
}

describe("match-mode schedule diff", () => {
  it("classifies unchanged, modified, added, and removed by task ID then WBS", () => {
    const p = project();
    seed(p.id, "App");

    const again = parseMspProject(
      sampleMspXml("App")
        .replace("App Piling", "App Piling v2")
        .replace(
          "</Tasks>",
          `<Task>
          <UID>9</UID><ID>9</ID>
          <Name>App Extra</Name>
          <OutlineLevel>2</OutlineLevel>
          <WBS>1.3</WBS>
          <Start>2026-02-21T08:00:00</Start>
          <Finish>2026-02-22T17:00:00</Finish>
          <PercentComplete>0</PercentComplete>
        </Task></Tasks>`
        )
        // Drop Mobilise so it becomes removed
        .replace(
          /<Task>\s*<UID>2<\/UID>[\s\S]*?<\/Task>/,
          ""
        )
    );

    const diff = diffScheduleImport({ projectId: p.id, parsed: again });
    expect(diff.summary.modified).toBeGreaterThanOrEqual(1);
    expect(diff.changes.some((c) => c.kind === "modified" && c.name.includes("Piling"))).toBe(
      true
    );
    expect(diff.changes.some((c) => c.kind === "added" && c.name === "App Extra")).toBe(
      true
    );
    expect(
      diff.changes.some((c) => c.kind === "removed" && c.name === "App Mobilise")
    ).toBe(true);
    const pile = diff.changes.find(
      (c) => c.kind === "modified" && c.name.includes("Piling")
    )!;
    expect(pile.matchKey).toBe("import_uid");
    expect(pile.fields.some((f) => f.field === "name")).toBe(true);
    expect(
      diff.changes.some((c) => c.kind === "unchanged" || c.kind === "modified")
    ).toBe(true);
    expect(
      diff.summary.added +
        diff.summary.removed +
        diff.summary.modified +
        diff.summary.unchanged
    ).toBe(diff.changes.length);
  });

  it("flags field-level progress and date changes", () => {
    const p = project();
    seed(p.id, "Pct");
    const again = parseMspProject(
      sampleMspXml("Pct").replace(
        /<PercentComplete>25<\/PercentComplete>/,
        "<PercentComplete>80</PercentComplete>"
      )
    );
    const diff = diffScheduleImport({ projectId: p.id, parsed: again });
    const pile = diff.changes.find((c) => c.name.includes("Piling"));
    expect(pile?.kind).toBe("modified");
    expect(pile?.fields.some((f) => f.field === "progress")).toBe(true);
  });
});

describe("field protection matrix", () => {
  it("documents never-wipe and skip/block lists", () => {
    expect(FIELD_PROTECTION_MATRIX.neverWipe).toContain("comments");
    expect(FIELD_PROTECTION_MATRIX.neverWipe).toContain("documents");
    expect(FIELD_PROTECTION_MATRIX.neverWipe).toContain("procurement_links");
    expect(FIELD_PROTECTION_MATRIX.skipScheduleUpdate).toContain("date_locked");
    expect(FIELD_PROTECTION_MATRIX.blockRemoval).toContain("time_bar");
    expect(FIELD_PROTECTION_MATRIX.confirmRemoval).toContain("comments");
  });

  it("skips schedule updates on date-locked tasks and blocks their removal", () => {
    const p = project();
    seed(p.id, "Lock");
    const pile = listTasks(p.id).find((t) => t.title.includes("Piling"))!;
    updateTask(pile.id, { date_locked: true });
    const protection = inspectTaskProtection(p.id, {
      ...pile,
      date_locked: true,
    });
    expect(protection.skipScheduleUpdate).toBe(true);
    expect(protection.blockRemoval).toBe(true);

    const renamed = parseMspProject(
      sampleMspXml("Lock").replace("Lock Piling", "Lock Piling NEW")
    );
    const diff = diffScheduleImport({ projectId: p.id, parsed: renamed });
    const change = diff.changes.find((c) => c.liveTaskId === pile.id)!;
    expect(change.skipScheduleUpdate).toBe(true);
    expect(change.kind).toBe("modified");

    const result = applyScheduleDiffSelection({
      org_id: "org-1",
      project_id: p.id,
      filename: "lock.xml",
      actor: { id: "user-1", name: "Pat" },
      parsed: renamed,
      selection: { mode: "accept_all" },
    });
    expect(result.skippedChangeIds).toContain(change.id);
    expect(listTasks(p.id).find((t) => t.id === pile.id)?.title).toBe(
      "Lock Piling"
    );
  });

  it("requires confirmRemovals when the removed task has comments", () => {
    const p = project();
    seed(p.id, "Cmt");
    const mob = listTasks(p.id).find((t) => t.title.includes("Mobilise"))!;
    addComment({
      task_id: mob.id,
      author_id: "user-1",
      author_name: "Pat",
      body: "Keep me",
    });
    const withoutMob = parseMspProject(
      sampleMspXml("Cmt").replace(/<Task>\s*<UID>2<\/UID>[\s\S]*?<\/Task>/, "")
    );
    const diff = diffScheduleImport({ projectId: p.id, parsed: withoutMob });
    const removal = diff.changes.find(
      (c) => c.kind === "removed" && c.liveTaskId === mob.id
    )!;
    expect(removal.confirmRemoval).toBe(true);
    expect(removal.protection).toContain("comments");

    const denied = applyScheduleDiffSelection({
      org_id: "org-1",
      project_id: p.id,
      filename: "cmt.xml",
      actor: { id: "user-1", name: "Pat" },
      parsed: withoutMob,
      selection: { mode: "accept_all" },
      diff,
    });
    expect(denied.removed).toBe(0);
    expect(denied.skippedChangeIds).toContain(removal.id);
    expect(listTasks(p.id).some((t) => t.id === mob.id)).toBe(true);

    const allowed = applyScheduleDiffSelection({
      org_id: "org-1",
      project_id: p.id,
      filename: "cmt.xml",
      actor: { id: "user-1", name: "Pat" },
      parsed: withoutMob,
      selection: { mode: "accept_all", confirmRemovals: true },
      diff,
    });
    expect(allowed.removed).toBeGreaterThanOrEqual(1);
    expect(listTasks(p.id).some((t) => t.id === mob.id)).toBe(false);
  });
});

describe("selective apply", () => {
  it("validates selection with zod", () => {
    expect(
      scheduleDiffSelectionSchema.safeParse({ mode: "reject_all" }).success
    ).toBe(true);
    expect(
      scheduleDiffSelectionSchema.safeParse({
        mode: "accept_selected",
        changeIds: [],
      }).success
    ).toBe(false);
    expect(
      scheduleDiffSelectionSchema.safeParse({
        mode: "accept_selected",
        changeIds: ["mod:abc"],
      }).success
    ).toBe(true);
  });

  it("reject_all applies nothing", () => {
    const p = project();
    seed(p.id, "Rej");
    const before = listTasks(p.id).map((t) => t.title).sort();
    const parsed = parseMspProject(
      sampleMspXml("Rej").replace("Rej Piling", "Rej Piling X")
    );
    const result = applyScheduleDiffSelection({
      org_id: "org-1",
      project_id: p.id,
      filename: "rej.xml",
      actor: { id: "user-1", name: "Pat" },
      parsed,
      selection: { mode: "reject_all" },
    });
    expect(result.rejected).toBe(true);
    expect(result.updated).toBe(0);
    expect(listTasks(p.id).map((t) => t.title).sort()).toEqual(before);
  });

  it("accept_selected applies only chosen change IDs", () => {
    const p = project();
    seed(p.id, "Sel");
    const parsed = parseMspProject(
      sampleMspXml("Sel")
        .replace("Sel Piling", "Sel Piling Only")
        .replace("Sel Mobilise", "Sel Mobilise Also")
    );
    const diff = diffScheduleImport({ projectId: p.id, parsed });
    const pile = diff.changes.find(
      (c) => c.kind === "modified" && c.name.includes("Piling")
    )!;
    const mob = diff.changes.find(
      (c) => c.kind === "modified" && c.name.includes("Mobilise")
    )!;
    expect(pile).toBeTruthy();
    expect(mob).toBeTruthy();

    const result = applyScheduleDiffSelection({
      org_id: "org-1",
      project_id: p.id,
      filename: "sel.xml",
      actor: { id: "user-1", name: "Pat" },
      parsed,
      selection: { mode: "accept_selected", changeIds: [pile.id] },
      diff,
    });
    expect(result.appliedChangeIds).toContain(pile.id);
    expect(result.skippedChangeIds).toContain(mob.id);
    expect(listTasks(p.id).some((t) => t.title === "Sel Piling Only")).toBe(
      true
    );
    expect(listTasks(p.id).some((t) => t.title === "Sel Mobilise Also")).toBe(
      false
    );
    expect(listTasks(p.id).some((t) => t.title === "Sel Mobilise")).toBe(true);
  });

  it("accept_all updates matched names like match mode", () => {
    const p = project();
    seed(p.id, "All");
    const parsed = parseMspProject(
      sampleMspXml("All").replace("All Piling", "All Piling v2")
    );
    const result = applyScheduleDiffSelection({
      org_id: "org-1",
      project_id: p.id,
      filename: "all.xml",
      actor: { id: "user-1", name: "Pat" },
      parsed,
      selection: { mode: "accept_all" },
    });
    expect(result.updated).toBeGreaterThan(0);
    expect(listTasks(p.id).some((t) => t.title === "All Piling v2")).toBe(true);
  });
});
