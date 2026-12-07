import { describe, expect, it } from "vitest";

import { matchTasks, PICKER_MAX_SHOWN, pickerLabel } from "@/modules/tasks/task-picker";

const tasks = [
  { id: "1", title: "Excavate footings", wbs_code: "1.1" },
  { id: "2", title: "Pour footings", wbs_code: "1.2" },
  { id: "3", title: "Strip formwork after pour", wbs_code: "1.3" },
  { id: "4", title: "Roof sheeting", wbs_code: "2.1" },
];

describe("matchTasks", () => {
  it("shows the first tasks when nothing is typed", () => {
    expect(matchTasks(tasks, "  ").shown.map((t) => t.id)).toEqual(["1", "2", "3", "4"]);
  });

  it("matches every word in the title or WBS, names that start with it first", () => {
    expect(matchTasks(tasks, "pour").shown.map((t) => t.id)).toEqual(["2", "3"]);
    expect(matchTasks(tasks, "footings pour").shown.map((t) => t.id)).toEqual(["2"]);
    expect(matchTasks(tasks, "2.1").shown.map((t) => t.id)).toEqual(["4"]);
    expect(matchTasks(tasks, "ROOF").shown.map((t) => t.id)).toEqual(["4"]);
    expect(matchTasks(tasks, "crane").total).toBe(0);
  });

  it("draws at most 50 matches and says how many there are", () => {
    const many = Array.from({ length: 5000 }, (_, i) => ({ id: String(i), title: `Task ${i}` }));
    const res = matchTasks(many, "task");
    expect(res.shown).toHaveLength(PICKER_MAX_SHOWN);
    expect(res.total).toBe(5000);
  });

  it("labels a task with its WBS code", () => {
    expect(pickerLabel(tasks[0]!)).toBe("1.1 · Excavate footings");
    expect(pickerLabel({ id: "x", title: "Loose" })).toBe("Loose");
  });
});
