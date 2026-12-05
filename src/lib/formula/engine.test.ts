import { describe, expect, it } from "vitest";

import { MAX_STEPS } from "@/lib/formula";
import { checkFormula } from "@/lib/formula/check";
import {
  computeFields,
  FieldFailure,
  findCycle,
  makeEnv,
  wireColumns,
  type RowSource,
} from "@/lib/formula/engine";
import type { CustomFieldDef } from "@/lib/formula/fields";
import { pickIndicator, type IndicatorSpec } from "@/lib/formula/indicators";
import { FDate, dayFromIso, type FValue } from "@/lib/formula/values";

type Row = {
  name: string;
  start: string;
  finish: string;
  slack: number;
  percent: number;
  cost: number;
  parent: number | null;
  entered: Record<string, string>;
};

const MON_FRI = { weekdays: [false, true, true, true, true, true, false], exceptions: [] };

function source(rows: Row[], today = "2026-01-15"): RowSource {
  const kids = new Map<number, number[]>();
  rows.forEach((r, i) => {
    if (r.parent != null) kids.set(r.parent, [...(kids.get(r.parent) ?? []), i]);
  });
  // As the server does: dates read once per row, not on every use.
  const starts = rows.map((r) => new FDate(dayFromIso(r.start)!));
  const finishes = rows.map((r) => new FDate(dayFromIso(r.finish)!, true));
  const getters: Record<string, (i: number) => FValue> = {
    name: (i) => rows[i]!.name,
    start: (i) => starts[i]!,
    finish: (i) => finishes[i]!,
    total_slack: (i) => rows[i]!.slack,
    percent: (i) => rows[i]!.percent,
    cost: (i) => rows[i]!.cost,
    summary: (i) => (kids.get(i)?.length ?? 0) > 0,
  };
  return {
    count: rows.length,
    builtin: (id) => getters[id],
    entered: (i, key) => rows[i]!.entered[key] ?? null,
    children: (i) => kids.get(i) ?? null,
    env: makeEnv({ today, calendar: MON_FRI }),
  };
}

function def(p: Partial<CustomFieldDef> & { key: string }): CustomFieldDef {
  return { id: p.key, label: p.key, field_type: "number", scope: "task", ...p };
}

const ROWS: Row[] = [
  { name: "Frame", start: "2026-01-05", finish: "2026-01-23", slack: -2, percent: 40, cost: 0, parent: null, entered: { crew: "3" } },
  { name: "Columns", start: "2026-01-05", finish: "2026-01-09", slack: 0, percent: 100, cost: 1000, parent: 0, entered: { crew: "2", zone: "North", ok: "Yes", due: "2026-01-12" } },
  { name: "Beams", start: "2026-01-12", finish: "2026-01-23", slack: -2, percent: 10, cost: 3000, parent: 0, entered: { crew: "4", zone: "South", ok: "No", due: "2026-01-20" } },
  { name: "Handover", start: "2026-01-26", finish: "2026-01-26", slack: 5, percent: 0, cost: 0, parent: null, entered: {} },
];

describe("computeFields", () => {
  it("entered values come back typed; empty is nothing (flags: No)", () => {
    const defs = [
      def({ key: "crew" }),
      def({ key: "zone", field_type: "text" }),
      def({ key: "ok", field_type: "flag" }),
      def({ key: "due", field_type: "date" }),
    ];
    const out = wireColumns(computeFields(defs, "task", source(ROWS)));
    expect(out.crew).toEqual([3, 2, 4, null]);
    expect(out.zone).toEqual([null, "North", "South", null]);
    expect(out.ok).toEqual([false, true, false, false]);
    expect(out.due).toEqual([null, "2026-01-12", "2026-01-20", null]);
  });

  it("formulas read built-in and other custom fields, by label, ignoring case and spaces", () => {
    const defs = [
      def({ key: "crew" }),
      def({ key: "late_days", label: "Late days", formula: "IIf([Total Slack] < 0, -[Total Slack], 0)" }),
      def({ key: "flag", label: "Flag", field_type: "text", formula: '[Name] & ": " & IIf([late days] > 0, "late " & [LateDays], "ok") & " x" & [crew]' }),
    ];
    const out = wireColumns(computeFields(defs, "task", source(ROWS)));
    expect(out.late_days).toEqual([2, 0, 2, 0]);
    expect(out.flag).toEqual(["Frame: late 2 x3", "Columns: ok x2", "Beams: late 2 x4", "Handover: ok x"]);
  });

  it("summary roll-ups: sum, max, min, average of subtasks; none keeps its own value", () => {
    const col = (rollup: CustomFieldDef["rollup"]) =>
      wireColumns(computeFields([def({ key: "crew", rollup })], "task", source(ROWS))).crew;
    expect(col("sum")).toEqual([6, 2, 4, null]);
    expect(col("max")).toEqual([4, 2, 4, null]);
    expect(col("min")).toEqual([2, 2, 4, null]);
    expect(col("average")).toEqual([3, 2, 4, null]);
    expect(col("none")).toEqual([3, 2, 4, null]);
    const dates = wireColumns(computeFields([def({ key: "due", field_type: "date", rollup: "max" })], "task", source(ROWS))).due;
    expect(dates![0]).toBe("2026-01-20");
    const flags = wireColumns(computeFields([def({ key: "ok", field_type: "flag", rollup: "min" })], "task", source(ROWS))).ok;
    expect(flags![0]).toBe(false);
    // A formula field rolled up: the summary adds up its subtasks' results.
    const cost = wireColumns(
      computeFields([def({ key: "c2", field_type: "cost", formula: "[Cost] * 2", rollup: "sum" })], "task", source(ROWS))
    ).c2;
    expect(cost).toEqual([8000, 2000, 6000, 0]);
    // Text has no roll-up: a summary keeps its own value.
    expect(
      wireColumns(computeFields([def({ key: "zone", field_type: "text", rollup: "sum" })], "task", source(ROWS))).zone![0]
    ).toBe(null);
  });

  it("a runtime error is #ERROR with a plain reason, and fields that read it say so", () => {
    const defs = [
      def({ key: "per_day", label: "Per day", formula: "[Cost] / [Total Slack]" }),
      def({ key: "label", field_type: "text", formula: '"Rate " & [Per day]' }),
    ];
    const cols = computeFields(defs, "task", source(ROWS));
    const per = cols.get("per_day")!;
    expect(per[1]).toBeInstanceOf(FieldFailure);
    expect((per[1] as FieldFailure).reason).toBe("Division by zero.");
    expect(per[2]).toBe(-1500);
    expect(wireColumns(cols).label![1]).toEqual({ e: "[Per day] has an error: Division by zero." });
    expect(wireColumns(cols).label![2]).toBe("Rate -1500");
  });

  it("a result that does not fit the field's type is an error", () => {
    const cols = wireColumns(
      computeFields(
        [
          def({ key: "n", formula: "[Finish]" }),
          def({ key: "d", field_type: "date", formula: "[Cost]" }),
          def({ key: "t", field_type: "text", formula: "[Finish]" }),
          def({ key: "f", field_type: "flag", formula: "[Cost]" }),
        ],
        "task",
        source(ROWS)
      )
    );
    expect(cols.n![0]).toEqual({ e: "The formula gives a date, but [n] is a number field. Use ProjDateDiff to count the days." });
    expect(cols.d![0]).toEqual({ e: "The formula gives a number, but [d] is a date field." });
    expect(cols.t![1]).toBe("9 Jan 2026");
    expect(cols.f).toEqual([false, true, true, false]);
  });

  it("a formula with a mistake shows the mistake on every row", () => {
    const cols = wireColumns(computeFields([def({ key: "x", formula: "[Finsh] + 1" })], "task", source(ROWS)));
    expect(cols.x![0]).toEqual({ e: "The formula has a mistake: There is no field [Finsh]. Did you mean [Finish]?" });
    const own = wireColumns(computeFields([def({ key: "x", label: "X", formula: "[X] + 1" })], "task", source(ROWS)));
    expect(own.x![0]).toEqual({ e: "The formula has a mistake: [X] cannot use its own value." });
  });

  it("only the asked-for fields are returned, and fields of the other scope are ignored", () => {
    const defs = [def({ key: "a", formula: "1" }), def({ key: "b", formula: "2" }), def({ key: "p", scope: "project", formula: "3" })];
    const cols = computeFields(defs, "task", source(ROWS), { keys: ["b"] });
    expect([...cols.keys()]).toEqual(["b"]);
  });
});

describe("cycles", () => {
  const loop = [
    def({ key: "a", label: "A", formula: "[B] + 1" }),
    def({ key: "b", label: "B", formula: "[C] * 2" }),
    def({ key: "c", label: "C", formula: "IIf([A] > 0, 1, 0)" }),
    def({ key: "d", label: "D", formula: "[Total Slack]" }),
  ];

  it("finds a loop between formula fields and names it", () => {
    expect(findCycle(loop, "task")).toEqual(["A", "B", "C", "A"]);
    expect(findCycle(loop.slice(1), "task")).toBeNull();
    // Entered fields never loop; other scopes do not count.
    expect(findCycle([def({ key: "a", label: "A", formula: "[B]" }), def({ key: "b", label: "B" })], "task")).toBeNull();
  });

  it("is refused when a field is saved", () => {
    const check = checkFormula({
      formula: "[A] + [D]",
      type: "number",
      scope: "task",
      defs: loop.filter((d) => d.key !== "c"),
      self: { key: "c", label: "C" },
    });
    expect(check).toEqual({ ok: false, error: "Formula fields would use each other in a loop: A → B → C → A.", pos: null });
  });

  it("still only errors (never hangs) if a loop reaches the page", () => {
    const cols = wireColumns(computeFields(loop, "task", source(ROWS)));
    expect(cols.a![0]).toEqual({ e: "Formula fields use each other in a loop: A → B → C → A." });
    expect(cols.d).toEqual([-2, 0, -2, 5]);
  });
});

describe("step cap", () => {
  it("is 10,000 steps a row by default; a 2,000-character formula fits", () => {
    expect(MAX_STEPS).toBe(10_000);
    const long = Array.from({ length: 1000 }, () => "1").join("+");
    const cols = wireColumns(computeFields([def({ key: "x", formula: long })], "task", source(ROWS)));
    expect(cols.x![0]).toBe(1000);
  });

  it("stops a formula that takes more steps than allowed, with a reason", () => {
    const formula = Array.from({ length: 30 }, () => "[Cost]").join("+");
    const cols = wireColumns(computeFields([def({ key: "x", formula })], "task", source(ROWS), { maxSteps: 50 }));
    expect(cols.x![1]).toEqual({ e: "The formula took more than 50 steps for one row and was stopped. Make it shorter." });
    const fine = wireColumns(computeFields([def({ key: "x", formula })], "task", source(ROWS), { maxSteps: 100 }));
    expect(fine.x![1]).toBe(30000);
  });
});

describe("checkFormula (the formula box)", () => {
  const defs = [def({ key: "crew", label: "Crew" }), def({ key: "zone", label: "Zone", field_type: "text" })];
  const check = (formula: string, type: CustomFieldDef["field_type"] = "number") =>
    checkFormula({ formula, type: type as "number", scope: "task", defs, self: { key: "new", label: "New field" } });

  it("accepts a good formula and says what it gives", () => {
    expect(check('IIf([Crew] > 2, "big", [Zone])', "text")).toEqual({
      ok: true,
      resultType: "text",
      refs: ["Crew", "Zone"],
      warning: null,
    });
    expect(check("ProjDateDiff([Start], [Finish])")).toMatchObject({ ok: true, resultType: "number" });
  });

  it("explains mistakes with their position", () => {
    expect(check("[Crw] + 1")).toEqual({ ok: false, error: "There is no field [Crw]. Did you mean [Crew]?", pos: 0 });
    expect(check("Rnd()")).toEqual({ ok: false, error: "Rnd is not a function here.", pos: 0 });
    expect(check("Round(1, 2, 3)")).toMatchObject({ ok: false, error: "Round needs 1 to 2 values; it has 3. Use it as Round(n, places)." });
    expect(check("[New field] + 1")).toMatchObject({ ok: false, error: "A field cannot use its own value ([New field])." });
    expect(check("1 +")).toMatchObject({ ok: false });
    expect(check("")).toMatchObject({ ok: false });
    // Project fields that are not task fields here.
    expect(check("[Overdue Tasks]")).toMatchObject({ ok: false, error: "There is no field [Overdue Tasks]." });
  });

  it("warns when the result does not fit the field's type", () => {
    expect(check('"text"')).toMatchObject({ ok: true, warning: expect.stringContaining("gives text") });
    expect(check("[Finish]", "flag")).toMatchObject({ ok: true, warning: expect.stringContaining("gives a date") });
    expect(check("[Finish] + 1", "date")).toMatchObject({ ok: true, warning: null });
  });
});

describe("indicators", () => {
  const rag: IndicatorSpec = {
    rules: [
      { op: "lt", value: "0", icon: "circle-red" },
      { op: "lt", value: "5", icon: "circle-amber" },
    ],
    otherwise: "circle-green",
    show_value: true,
  };

  it("first matching rule wins, else otherwise; errors get no icon", () => {
    expect(pickIndicator(rag, "number", -1, "2026-01-15")).toBe("circle-red");
    expect(pickIndicator(rag, "number", 3, "2026-01-15")).toBe("circle-amber");
    expect(pickIndicator(rag, "number", 9, "2026-01-15")).toBe("circle-green");
    expect(pickIndicator(rag, "number", null, "2026-01-15")).toBe("circle-green");
    expect(pickIndicator(rag, "number", { e: "Division by zero." }, "2026-01-15")).toBeNull();
    expect(pickIndicator(null, "number", 1, "2026-01-15")).toBeNull();
  });

  it("text, flags and dates (with today)", () => {
    const text: IndicatorSpec = {
      rules: [
        { op: "eq", value: "late", icon: "flag-red" },
        { op: "contains", value: "watch", icon: "flag-amber" },
        { op: "empty", value: "", icon: "circle-grey" },
      ],
      otherwise: null,
      show_value: false,
    };
    expect(pickIndicator(text, "text", "LATE", "2026-01-15")).toBe("flag-red");
    expect(pickIndicator(text, "text", "On watch", "2026-01-15")).toBe("flag-amber");
    expect(pickIndicator(text, "text", null, "2026-01-15")).toBe("circle-grey");
    expect(pickIndicator(text, "text", "fine", "2026-01-15")).toBeNull();
    const flag: IndicatorSpec = { rules: [{ op: "eq", value: "Yes", icon: "check" }], otherwise: "cross", show_value: false };
    expect(pickIndicator(flag, "flag", true, "2026-01-15")).toBe("check");
    expect(pickIndicator(flag, "flag", false, "2026-01-15")).toBe("cross");
    const date: IndicatorSpec = { rules: [{ op: "lt", value: "today", icon: "arrow-down" }], otherwise: "arrow-up", show_value: true };
    expect(pickIndicator(date, "date", "2026-01-14", "2026-01-15")).toBe("arrow-down");
    expect(pickIndicator(date, "date", "2026-01-15", "2026-01-15")).toBe("arrow-up");
  });
});
