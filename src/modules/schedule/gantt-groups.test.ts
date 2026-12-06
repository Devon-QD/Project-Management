import { describe, expect, it } from "vitest";

import type { CustomFieldDef } from "@/lib/formula/fields";
import { BUILTIN_DEFS, BUILTIN_FIELDS, builtinKeysIn, builtinSpec, isBuiltinKey } from "@/modules/schedule/builtin-fields";
import { groupBucket, groupRows, groupTotal } from "@/modules/schedule/gantt-groups";
import { buildGanttRows, isoToDay } from "@/modules/schedule/gantt-model";
import { passesFieldFilter, viewFieldKeys, defaultViewSettings } from "@/modules/schedule/view-settings";
import type { Task } from "@/modules/tasks/store";

const def = (key: string) => BUILTIN_DEFS.find((d) => d.key === key)!;
const TEXT: CustomFieldDef = { id: "team", key: "team", label: "Team", field_type: "text", scope: "task" };

function task(id: string, title: string, start: string, end: string, extra: Partial<Task> = {}): Task {
  return {
    id,
    org_id: "o",
    project_id: "p",
    title,
    status: "todo",
    priority: "medium",
    progress: 0,
    parent_id: null,
    start_date: start,
    end_date: end,
    dependencies: [],
    ...extra,
  } as unknown as Task;
}

describe("built-in fields (1.37)", () => {
  it("keys each one with @ and reads back its spec", () => {
    expect(isBuiltinKey("@total_slack")).toBe(true);
    expect(isBuiltinKey("rag")).toBe(false);
    expect(builtinSpec("@total_slack")).toMatchObject({ label: "Total Float", type: "number", total: "min" });
    expect(builtinSpec("@nope")).toBeNull();
    expect(builtinSpec("total_slack")).toBeNull();
    // Every field has a definition the custom field code can read, with its total as the rollup.
    expect(BUILTIN_DEFS).toHaveLength(BUILTIN_FIELDS.length);
    expect(def("@cost")).toMatchObject({ field_type: "cost", rollup: "sum", formula: null });
    expect(def("@resource_names").rollup).toBe("none");
    expect(new Set(BUILTIN_FIELDS.map((f) => f.id)).size).toBe(BUILTIN_FIELDS.length);
  });

  it("finds the built-in keys a view reads, once each", () => {
    const keys = viewFieldKeys({
      ...defaultViewSettings(),
      fields: ["rag", "@cost", "@total_slack"],
      filters: [{ key: "@cost", op: "gt", value: "0" }, { key: "@bogus", op: "eq", value: "x" }],
      sort: { key: "@finish", dir: "asc" },
      group: { key: "@status", dir: "asc" },
    });
    expect(builtinKeysIn(keys)).toEqual(["@cost", "@total_slack", "@finish", "@status"]);
  });
});

describe("filter conditions (1.37)", () => {
  it("passes all or any of them; no conditions pass everything", () => {
    const rules = [
      { key: "a", op: "eq" as const, value: "1" },
      { key: "b", op: "eq" as const, value: "1" },
    ];
    const oneOf = (r: { key: string }) => r.key === "a";
    expect(passesFieldFilter({ rules, match: "all" }, oneOf)).toBe(false);
    expect(passesFieldFilter({ rules, match: "any" }, oneOf)).toBe(true);
    expect(passesFieldFilter({ rules: [], match: "all" }, () => false)).toBe(true);
  });
});

describe("Group by (1.37)", () => {
  it("puts a value in a bucket by its type, empties in No <field>", () => {
    expect(groupBucket(def("@finish"), "2027-03-19")).toEqual({ key: "2027-03", label: "Mar 2027", order: "2027-03" });
    expect(groupBucket(def("@critical"), true)).toMatchObject({ key: "yes", label: "Yes" });
    expect(groupBucket(def("@critical"), false)).toMatchObject({ key: "no", label: "No" });
    expect(groupBucket(def("@total_slack"), 3)).toMatchObject({ key: "3", order: 3 });
    expect(groupBucket(TEXT, " Civils ")).toEqual({ key: "civils", label: "Civils", order: "civils" });
    expect(groupBucket(def("@work"), null)).toMatchObject({ label: "No Work", order: null });
    expect(groupBucket(TEXT, { e: "bad" })).toMatchObject({ label: "No Team" });
  });

  it("gathers tasks (not summaries) under each value with span, progress and empties last", () => {
    const tasks = [
      task("s", "Works", "2027-03-01", "2027-03-31"),
      task("a", "Dig", "2027-03-01", "2027-03-05", { parent_id: "s", progress: 100 }),
      task("b", "Pour", "2027-03-08", "2027-03-12", { parent_id: "s" }),
      task("c", "Fit out", "2027-03-15", "2027-03-31", { parent_id: "s" }),
      task("d", "Snag", "2027-04-01", "2027-04-02"),
    ];
    const team: Record<string, string> = { a: "Civils", b: "civils", c: "Fitters" };
    const rows = buildGanttRows(tasks, new Set());
    const groups = groupRows(rows, TEXT, (id) => team[id] ?? null, "asc");
    expect(groups.map((g) => [g.label, g.rows.map((r) => r.task.id)])).toEqual([
      ["Civils", ["a", "b"]],
      ["Fitters", ["c"]],
      ["No Team", ["d"]],
    ]);
    expect(groups[0]!.id).toBe("group:team:civils");
    expect(groups[0]!.span).toEqual({ start: isoToDay("2027-03-01"), end: isoToDay("2027-03-12") });
    // Dig is done, Pour not started; both are five days, so half.
    expect(groups[0]!.progress).toBe(50);
    // Descending: Fitters first, and No Team still last.
    expect(groupRows(rows, TEXT, (id) => team[id] ?? null, "desc").map((g) => g.label)).toEqual(["Fitters", "Civils", "No Team"]);
  });

  it("totals a group as the field rolls up", () => {
    expect(groupTotal(def("@cost"), [100, 250.5, null, undefined, { e: "x" }])).toBe(350.5);
    expect(groupTotal(def("@total_slack"), [4, -2, 0])).toBe(-2);
    expect(groupTotal(def("@finish_variance"), [4, -2, 0])).toBe(4);
    expect(groupTotal(def("@baseline_finish"), ["2027-03-05", "2027-04-01", null])).toBe("2027-04-01");
    expect(groupTotal(def("@baseline_start"), ["2027-03-05", "2027-04-01"])).toBe("2027-03-05");
    expect(groupTotal(def("@resource_names"), ["Pat", "Sam"])).toBeNull();
    expect(groupTotal(def("@cost"), [null, undefined])).toBeNull();
    const avg: CustomFieldDef = { id: "r", key: "r", label: "R", field_type: "number", scope: "task", rollup: "average" };
    expect(groupTotal(avg, [1, 2, 4])).toBe(2.33);
    const anyFlag: CustomFieldDef = { id: "f", key: "f", label: "F", field_type: "flag", scope: "task", rollup: "max" };
    expect(groupTotal(anyFlag, [false, true])).toBe(true);
    expect(groupTotal({ ...anyFlag, rollup: "min" }, [false, true])).toBe(false);
  });
});
