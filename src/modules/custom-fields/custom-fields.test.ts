import { describe, expect, it } from "vitest";

import { DEFAULT_FIELD_DEFS, fieldDefsFor, insertFieldDef, listFieldDefs, normalizeDef, removeFieldDef } from "@/modules/custom-fields/store";
import { adoptImportedFields, fieldsAddedNote } from "@/modules/custom-fields/import";
import { computeBuiltinFieldValues, computeProjectFieldValues, computeTaskFieldValues } from "@/modules/custom-fields/compute";
import {
  compareSortValues,
  fieldCellView,
  fieldFilterMatches,
  fieldSortValue,
  formatFieldValue,
} from "@/modules/custom-fields/display";
import type { CustomFieldDef } from "@/lib/formula/fields";
import { createProjectFromWizard } from "@/modules/projects/store";
import { buildGanttRows, isoToDay } from "@/modules/schedule/gantt-model";
import { printGroups, printHighlights, printRows } from "@/modules/schedule/print-model";
import { BUILTIN_DEFS } from "@/modules/schedule/builtin-fields";
import { defaultViewSettings } from "@/modules/schedule/view-settings";
import type { CanonicalSchedule } from "@/modules/schedule/import/types";
import { createTask, listTasks, type Task } from "@/modules/tasks/store";

const RAG: CustomFieldDef = {
  id: "t-rag",
  key: "rag",
  label: "Slack RAG",
  field_type: "number",
  scope: "task",
  formula: "[Risk] * 2",
  indicators: {
    rules: [
      { op: "gt", value: "5", icon: "circle-red" },
      { op: "gt", value: "2", icon: "circle-amber" },
    ],
    otherwise: "circle-green",
    show_value: true,
  },
};
const RISK: CustomFieldDef = { id: "t-risk", key: "risk", label: "Risk", field_type: "number", scope: "task", rollup: "max" };

function seed() {
  const { project } = createProjectFromWizard({
    org_id: "org-cf",
    name: `Fields ${Math.random().toString(36).slice(2, 8)}`,
    creator: { id: "u-cf", name: "Pat" },
  });
  const base = { org_id: project.org_id, project_id: project.id };
  const sum = createTask({ ...base, title: "Works", start_date: "2026-03-02", end_date: "2026-04-24" });
  const a = createTask({ ...base, title: "A", parent_id: sum.id, start_date: "2026-03-02", end_date: "2026-03-13", custom_fields: { risk: "1" } });
  const b = createTask({ ...base, title: "B", parent_id: sum.id, start_date: "2026-03-16", end_date: "2026-03-27", custom_fields: { risk: "4" } });
  const c = createTask({ ...base, title: "C", parent_id: sum.id, start_date: "2026-03-30", end_date: "2026-04-24", custom_fields: { risk: "2" } });
  return { project, tasks: listTasks(project.id), ids: { sum, a, b, c } };
}

function valueAccess(tasks: readonly Task[], projectId: string, defs: CustomFieldDef[]) {
  const cols = computeTaskFieldValues(projectId, tasks, { defs, today: "2026-03-16" });
  const at = new Map(cols.ids.map((id, i) => [id, i]));
  return (taskId: string, key: string) => cols.values[key]?.[at.get(taskId) ?? -1];
}

describe("task field values on the server", () => {
  it("works out formulas, rolls up summaries and leaves #ERROR with a reason", () => {
    const { project, tasks, ids } = seed();
    const bad: CustomFieldDef = { id: "t-bad", key: "bad", label: "Bad", field_type: "number", scope: "task", formula: "1 / ([Risk] - 4)" };
    const value = valueAccess(tasks, project.id, [RISK, RAG, bad]);
    expect(value(ids.a.id, "rag")).toBe(2);
    expect(value(ids.b.id, "rag")).toBe(8);
    // Summary: Risk rolls up by max; the formula works on the rolled-up value.
    expect(value(ids.sum.id, "risk")).toBe(4);
    expect(value(ids.sum.id, "rag")).toBe(8);
    expect(value(ids.b.id, "bad")).toEqual({ e: expect.stringMatching(/Division by zero/) });
    expect(fieldCellView(bad, value(ids.b.id, "bad"), "2026-03-16")).toMatchObject({ text: "#ERROR", error: expect.stringMatching(/zero/) });
    expect(fieldCellView(RAG, value(ids.b.id, "rag"), "2026-03-16")).toMatchObject({ icon: "circle-red", text: "8", showText: true });
    expect(fieldCellView(RAG, value(ids.a.id, "rag"), "2026-03-16").icon).toBe("circle-green");
  });

  it("works out project fields from each project's tasks", () => {
    const { project, tasks } = seed();
    const count: CustomFieldDef = { id: "p-n", key: "n", label: "Count", field_type: "number", scope: "project", formula: "[Tasks] + 0" };
    const out = computeProjectFieldValues([project], () => tasks, { defs: [count], today: "2026-03-16" });
    // Work tasks: the summary is not counted.
    expect(out[project.id]).toEqual({ n: 3 });
  });
});

describe("Gantt filter and sort by a field", () => {
  it("filters by comparison, by the icon shown and by #ERROR", () => {
    const today = "2026-03-16";
    expect(fieldFilterMatches(RAG, 8, { op: "icon", value: "circle-red" }, today)).toBe(true);
    expect(fieldFilterMatches(RAG, 2, { op: "icon", value: "circle-red" }, today)).toBe(false);
    expect(fieldFilterMatches(RAG, 2, { op: "le", value: "2" }, today)).toBe(true);
    expect(fieldFilterMatches(RAG, { e: "x" }, { op: "error", value: "" }, today)).toBe(true);
    expect(fieldFilterMatches(RAG, { e: "x" }, { op: "gt", value: "0" }, today)).toBe(false);
    expect(fieldFilterMatches(RAG, null, { op: "empty", value: "" }, today)).toBe(true);
  });

  it("sorts siblings by a field and keeps the outline and WBS numbers", () => {
    const { project, tasks, ids } = seed();
    const value = valueAccess(tasks, project.id, [RISK, RAG]);
    const order = (x: Task, y: Task) =>
      compareSortValues(fieldSortValue(RAG, value(x.id, "rag")), fieldSortValue(RAG, value(y.id, "rag")), "desc");
    const rows = buildGanttRows(tasks, new Set(), order);
    expect(rows.map((r) => `${r.wbs} ${r.task.title}`)).toEqual(["1 Works", "1.2 B", "1.3 C", "1.1 A"]);
    expect(buildGanttRows(tasks, new Set()).map((r) => r.task.id)).toEqual([ids.sum.id, ids.a.id, ids.b.id, ids.c.id]);
    // Empty values go last both ways.
    expect([3, null, 1].sort((x, y) => compareSortValues(x, y, "asc"))).toEqual([1, 3, null]);
    expect([3, null, 1].sort((x, y) => compareSortValues(x, y, "desc"))).toEqual([3, 1, null]);
  });

  it("prints the view's field filter and sort", () => {
    const { project, tasks } = seed();
    const value = valueAccess(tasks, project.id, [RISK, RAG]);
    const rows = printRows({
      tasks,
      settings: {
        ...defaultViewSettings(),
        fields: ["rag"],
        filters: [{ key: "rag", op: "ge", value: "4" }],
        sort: { key: "rag", dir: "asc" },
      },
      today: isoToDay("2026-03-16"),
      critical: () => false,
      fields: { defs: [RISK, RAG], value },
    });
    // Matches (C = 4, B = 8, and the summary at 8) with their parent, lowest first.
    expect(rows.map((r) => r.task.title)).toEqual(["Works", "C", "B"]);
  });

  it("formats values by type", () => {
    const cost: CustomFieldDef = { id: "c", key: "c", label: "C", field_type: "cost", scope: "task", decimals: 2 };
    expect(formatFieldValue(cost, 1500)).toMatch(/1,500\.00/);
    expect(formatFieldValue({ ...RISK, field_type: "flag" }, true)).toBe("Yes");
    expect(formatFieldValue(RISK, { e: "x" })).toBe("#ERROR");
  });
});

describe("custom fields from an imported Project file", () => {
  function canonical(): CanonicalSchedule {
    return {
      format: "msp_xml",
      name: "Import",
      minutesPerDay: 480,
      projectCalendarUid: null,
      calendars: [],
      resources: [],
      assignments: [],
      mapping: [],
      unsupported: [],
      recomputed: [],
      warnings: [],
      customFieldDefs: [
        { key: "Import RAG", label: "Import RAG", fieldName: "Text1", fieldType: "text", formula: 'IIf([Import score] > 2, "High", "Low")', rollup: "none", fieldId: "188743731" },
        { key: "Import score", label: "Import score", fieldName: "Number1", fieldType: "number", formula: null, rollup: "sum", fieldId: "188743767" },
        // Same name as an existing task field: its values go there.
        { key: "Text9", label: "ref NO.", fieldName: "Text9", fieldType: "text", formula: null, rollup: "none", fieldId: "188743749" },
      ],
      tasks: [
        {
          uid: 1,
          id: 1,
          name: "T",
          notes: "",
          wbs: "1",
          outlineLevel: 1,
          start: "2026-03-02",
          finish: "2026-03-06",
          percent: 0,
          priority: "medium",
          milestone: false,
          summary: false,
          calendarUid: null,
          predecessors: [],
          baselineStart: null,
          baselineFinish: null,
          constraintType: null,
          constraintDate: null,
          deadline: null,
          cost: null,
          customFields: { "Import RAG": "High", "Import score": "3", Text9: "X-1", Field1: "loose" },
        } as CanonicalSchedule["tasks"][number],
      ],
    };
  }

  it("adds new fields, matches existing ones by name and drops formula values", () => {
    insertFieldDef(normalizeDef({ id: "t-ref", key: "ref_no", label: "Ref no.", field_type: "text", scope: "task" }));
    const before = listFieldDefs().length;
    const { parsed, created } = adoptImportedFields(canonical());
    try {
      expect(created).toEqual(["Import RAG", "Import score"]);
      expect(listFieldDefs().length).toBe(before + 2);
      const rag = fieldDefsFor("task").find((d) => d.label === "Import RAG")!;
      expect(rag).toMatchObject({ scope: "task", field_type: "text", formula: 'IIf([Import score] > 2, "High", "Low")' });
      expect(fieldDefsFor("task").find((d) => d.label === "Import score")).toMatchObject({ rollup: "sum" });
      // The formula's value is not stored; the typed-in ones are, under the matched keys.
      expect(parsed.tasks[0]!.customFields).toEqual({ "Import score": "3", ref_no: "X-1", Field1: "loose" });
      expect(fieldsAddedNote(created)).toEqual([
        "Added 2 task fields to Settings → Custom fields: “Import RAG”, “Import score”.",
      ]);
      // Importing again reuses them.
      const again = adoptImportedFields(canonical());
      expect(again.created).toEqual([]);
      expect(listFieldDefs().length).toBe(before + 2);
    } finally {
      for (const d of listFieldDefs().filter((x) => x.label.startsWith("Import "))) removeFieldDef(d.id);
      removeFieldDef("t-ref");
    }
  });

  it("keeps the two original project fields as ordinary rows", () => {
    expect(DEFAULT_FIELD_DEFS.map((d) => d.key)).toEqual(["contract_no", "ward"]);
    expect(fieldDefsFor("project").map((d) => d.key)).toEqual(expect.arrayContaining(["contract_no", "ward"]));
    const extra = insertFieldDef(normalizeDef({ id: "tmp", key: "tmp", label: "Tmp", field_type: "text", scope: "task" }));
    expect(extra).toMatchObject({ formula: null, indicators: null, options: null, rollup: null, decimals: null });
    removeFieldDef("tmp");
  });
});

describe("built-in fields as Gantt columns and groups (1.37)", () => {
  function linked() {
    const { project, tasks, ids } = seed();
    const list = tasks.map((t) =>
      t.id === ids.b.id
        ? { ...t, dependencies: [{ depends_on_task_id: ids.a.id, type: "FS" as const, lag_days: 2 }], assignee_name: "Sam" }
        : t.id === ids.c.id
          ? { ...t, dependencies: [{ depends_on_task_id: ids.b.id, type: null, lag_days: 0 }], constraint_type: "SNET", constraint_date: "2026-03-30" }
          : t
    );
    return { project, tasks: list, ids };
  }

  it("works out Predecessors, Successors, Constraint and the formula engine's fields", () => {
    const { project, tasks, ids } = linked();
    const keys = ["@predecessors", "@successors", "@constraint", "@status", "@outline_level", "@summary", "@resource_names", "@nope", "rag"];
    const out = computeBuiltinFieldValues(project.id, tasks, keys, { today: "2026-03-16" });
    const at = (key: string, id: string) => out.values[key]?.[out.ids.indexOf(id)];
    expect(at("@predecessors", ids.b.id)).toBe("1.1FS+2d");
    expect(at("@predecessors", ids.c.id)).toBe("1.2");
    expect(at("@successors", ids.a.id)).toBe("1.2FS+2d");
    expect(at("@successors", ids.b.id)).toBe("1.3");
    expect(at("@successors", ids.c.id)).toBe("");
    expect(at("@constraint", ids.c.id)).toBe("SNET 2026-03-30");
    expect(at("@constraint", ids.a.id)).toBe("");
    expect(at("@status", ids.a.id)).toBe("To do");
    expect(at("@outline_level", ids.a.id)).toBe(2);
    expect(at("@summary", ids.sum.id)).toBe(true);
    expect(at("@resource_names", ids.b.id)).toBe("Sam");
    // Unknown and custom keys are not built-in: nothing is sent for them.
    expect(Object.keys(out.values).sort()).toEqual(
      ["@constraint", "@outline_level", "@predecessors", "@resource_names", "@status", "@successors", "@summary"]
    );
    expect(computeBuiltinFieldValues(project.id, tasks, ["rag"]).values).toEqual({});
  });

  it("prints groups with totals and highlights matches without hiding the rest", () => {
    const { project, tasks, ids } = seed();
    const custom = valueAccess(tasks, project.id, [RISK, RAG]);
    const builtins = computeBuiltinFieldValues(project.id, tasks, ["@status"]);
    const value = (taskId: string, key: string) =>
      key.startsWith("@") ? builtins.values[key]?.[builtins.ids.indexOf(taskId)] : custom(taskId, key);
    const fields = { defs: [RISK, RAG, ...BUILTIN_DEFS], value };
    const settings = {
      ...defaultViewSettings(),
      fields: ["risk"],
      filters: [{ key: "rag", op: "ge" as const, value: "8" }, { key: "risk", op: "le" as const, value: "1" }],
      filterMatch: "any" as const,
      highlight: true,
      group: { key: "risk", dir: "desc" as const },
    };
    const today = isoToDay("2026-03-16");
    const rows = printRows({ tasks, settings, today, critical: () => false, fields });
    // Highlight keeps every row.
    expect(rows).toHaveLength(4);
    expect(printHighlights({ tasks, settings, today, fields })).toEqual(new Set([ids.a.id, ids.b.id, ids.sum.id]));
    expect(printHighlights({ tasks, settings: { ...settings, highlight: false }, today, fields })).toBeNull();

    const grouped = printGroups(rows, settings, fields)!;
    expect(grouped.rows.map((r) => `${r.depth} ${r.task.title}`)).toEqual([
      "0 Risk: 4 (1)",
      "1 B",
      "0 Risk: 2 (1)",
      "1 C",
      "0 Risk: 1 (1)",
      "1 A",
    ]);
    const head = grouped.rows[0]!.task.id;
    // A group's Risk is its tasks' max (Risk rolls up by max); a task's is its own.
    expect(grouped.value(head, "risk")).toBe(4);
    expect(grouped.value(ids.c.id, "risk")).toBe(2);
    expect(printGroups(rows, { ...settings, group: null }, fields)).toBeNull();
  });
});
