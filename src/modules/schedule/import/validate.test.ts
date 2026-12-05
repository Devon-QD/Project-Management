import { describe, expect, it } from "vitest";

import {
  collapseUnsupportedIssues,
  findCircularDeps,
  findDuplicateUids,
  findInvalidDates,
  formatUnsupportedFieldBits,
  isDistinctUnsupportedField,
  isValidIsoDate,
  issuesFromUnsupportedFields,
  severityForUnsupported,
  summarizeValidationStats,
  validateCanonicalSchedule,
} from "@/modules/schedule/import/validate";
import {
  collectUnsupportedAppendix,
  formatValidationReportJson,
  formatValidationReportText,
  validationReportBasename,
} from "@/modules/schedule/import/validation-report";
import type {
  CanonicalSchedule,
  CanonicalTask,
  UnsupportedField,
  ValidationIssue,
} from "@/modules/schedule/import/types";

function task(partial: Partial<CanonicalTask> & { uid: number }): CanonicalTask {
  return {
    id: partial.uid,
    name: partial.name ?? `T${partial.uid}`,
    notes: "",
    wbs: "",
    outlineLevel: 1,
    start: "2026-02-02",
    finish: "2026-02-06",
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
    cost: null,
    customFields: {},
    ...partial,
  };
}

function schedule(
  tasks: CanonicalTask[],
  extra: Partial<CanonicalSchedule> = {}
): CanonicalSchedule {
  return {
    format: "msp_xml",
    name: "Test",
    minutesPerDay: 480,
    projectCalendarUid: 1,
    tasks,
    calendars: [],
    resources: [],
    assignments: [],
    mapping: [],
    unsupported: [],
    recomputed: [],
    warnings: [],
    ...extra,
  };
}

describe("isValidIsoDate", () => {
  it("accepts null/empty and real calendar dates", () => {
    expect(isValidIsoDate(null)).toBe(true);
    expect(isValidIsoDate("")).toBe(true);
    expect(isValidIsoDate("2026-02-02")).toBe(true);
  });
  it("rejects garbage and impossible days", () => {
    expect(isValidIsoDate("02/02/2026")).toBe(false);
    expect(isValidIsoDate("2026-02-30")).toBe(false);
    expect(isValidIsoDate("2026-02-02T08:00:00")).toBe(false);
  });
});

describe("severityForUnsupported", () => {
  it("treats format gaps as info and dropped fields as warning", () => {
    expect(severityForUnsupported("Calendars", "task")).toBe("info");
    expect(severityForUnsupported("Baselines", "task")).toBe("info");
    expect(severityForUnsupported("clndr_data", "calendar")).toBe("info");
    expect(severityForUnsupported("P6 remaining quirks", "project")).toBe(
      "info"
    );
    expect(severityForUnsupported("truncated", "task")).toBe("warning");
    // Cost/work fields never change the Gantt → info, no acknowledgement.
    expect(severityForUnsupported("Work", "task")).toBe("info");
    expect(severityForUnsupported("Recurring tasks without occurrences (imported as one task)", "task")).toBe("warning");
    expect(severityForUnsupported("duplicate_task_id", "task")).toBe("warning");
  });
});

describe("findDuplicateUids / findInvalidDates / findCircularDeps", () => {
  it("finds duplicate UIDs", () => {
    expect(
      findDuplicateUids([task({ uid: 1 }), task({ uid: 2 }), task({ uid: 1 })])
    ).toEqual([1]);
  });

  it("finds malformed dates and finish-before-start", () => {
    const hits = findInvalidDates([
      task({ uid: 1, start: "not-a-date", finish: "2026-02-06" }),
      task({ uid: 2, start: "2026-02-10", finish: "2026-02-01" }),
    ]);
    expect(hits.some((h) => h.uid === 1 && h.field === "start")).toBe(true);
    expect(hits.some((h) => h.uid === 2 && h.field === "range")).toBe(true);
  });

  it("detects circular predecessor links", () => {
    const a = task({
      uid: 1,
      predecessors: [{ uid: 2, type: "FS", lagDays: 0 }],
    });
    const b = task({
      uid: 2,
      predecessors: [{ uid: 1, type: "FS", lagDays: 0 }],
    });
    const hits = findCircularDeps([a, b]);
    expect(hits.length).toBeGreaterThanOrEqual(1);
    expect(
      hits.some(
        (h) =>
          (h.successorUid === 1 && h.predecessorUid === 2) ||
          (h.successorUid === 2 && h.predecessorUid === 1)
      )
    ).toBe(true);
  });
});

describe("formatUnsupportedFieldBits / collapseUnsupportedIssues", () => {
  it("formats top-N field×count with and-N-more", () => {
    expect(isDistinctUnsupportedField("truncated")).toBe(true);
    expect(isDistinctUnsupportedField("ActualCost")).toBe(false);
    expect(
      formatUnsupportedFieldBits(
        [
          { field: "Work", count: 10 },
          { field: "ActualCost", count: 374 },
          { field: "RemainingCost", count: 50 },
        ],
        2
      )
    ).toBe("ActualCost×374, RemainingCost×50, and 1 more");
  });

  it("collapses many unsupported fields into one summary per area+severity", () => {
    const raw: ValidationIssue[] = [
      {
        severity: "warning",
        code: "circular_link",
        message: "Circular link",
        area: "dependency",
      },
      {
        severity: "warning",
        code: "unsupported:truncated",
        message: "task.truncated ×12 not imported",
        area: "task",
      },
      {
        severity: "warning",
        code: "unsupported:ActualCost",
        message: "task.ActualCost ×374 not imported",
        area: "task",
      },
      {
        severity: "warning",
        code: "unsupported:Work",
        message: "task.Work ×371 not imported",
        area: "task",
      },
      {
        severity: "warning",
        code: "unsupported:RemainingCost",
        message: "task.RemainingCost ×370 not imported",
        area: "task",
      },
      {
        severity: "info",
        code: "unsupported:Baselines",
        message: "task.Baselines ×1 not imported",
        area: "task",
      },
      {
        severity: "info",
        code: "unsupported:CurrencyCode",
        message: "project.CurrencyCode ×1 not imported",
        area: "project",
      },
    ];
    const out = collapseUnsupportedIssues(raw, { topN: 2 });
    expect(out.some((i) => i.code === "circular_link")).toBe(true);
    expect(out.some((i) => i.code === "unsupported:truncated")).toBe(true);
    const taskWarn = out.find((i) => i.code === "unsupported_fields:task");
    expect(taskWarn?.severity).toBe("warning");
    expect(taskWarn?.message).toMatch(/^3 task fields not imported/);
    expect(taskWarn?.message).toContain("ActualCost×374");
    expect(taskWarn?.message).toContain("and 1 more");
    expect(taskWarn?.children).toHaveLength(3);
    // Single info field stays uncollapsed
    expect(out.some((i) => i.code === "unsupported:Baselines")).toBe(true);
    expect(out.some((i) => i.code === "unsupported:CurrencyCode")).toBe(true);
  });

  it("Adventure-Housing-style mass fields → one warning, not ~N warnings", () => {
    const fields: UnsupportedField[] = Array.from({ length: 41 }, (_, i) => ({
      area: "task" as const,
      field: i === 0 ? "ActualCost" : `Field${i}`,
      count: i === 0 ? 374 : 100 - i,
      sample: null,
    }));
    fields.push({
      area: "task",
      field: "truncated",
      count: 12,
      sample: null,
    });
    const issues = issuesFromUnsupportedFields(fields, { topN: 3 });
    const summaries = issues.filter((i) =>
      i.code.startsWith("unsupported_fields:")
    );
    expect(summaries).toHaveLength(1);
    expect(summaries[0]!.message).toMatch(/^41 task fields not used by EdgeProjects/);
    expect(summaries[0]!.message).toContain("ActualCost×374");
    expect(summaries[0]!.children).toHaveLength(41);
    expect(issues.some((i) => i.code === "unsupported:truncated")).toBe(true);
    // Only truncation changes what the Gantt shows.
    expect(issues.filter((i) => i.severity === "warning")).toHaveLength(1);
  });
});

describe("validateCanonicalSchedule", () => {
  it("blocks on duplicate UIDs and blank names; warns on circular links", () => {
    const report = validateCanonicalSchedule(
      schedule([
        task({
          uid: 1,
          name: "A",
          predecessors: [{ uid: 2, type: "FS", lagDays: 0 }],
        }),
        task({
          uid: 1,
          name: " ",
          predecessors: [{ uid: 1, type: "FS", lagDays: 0 }],
        }),
      ])
    );
    expect(report.stats.canApply).toBe(false);
    expect(report.issues.some((i) => i.code === "duplicate_uid")).toBe(true);
    expect(report.issues.some((i) => i.code === "blank_task_name")).toBe(true);
  });

  it("classifies unsupported as warning vs info and builds span stats", () => {
    const report = validateCanonicalSchedule(
      schedule(
        [
          task({
            uid: 1,
            start: "2026-02-02",
            finish: "2026-02-06",
            cost: 100,
            milestone: true,
          }),
          task({
            uid: 2,
            start: "2026-02-03",
            finish: "2026-02-20",
            cost: 50.5,
            predecessors: [{ uid: 1, type: "FS", lagDays: 0 }],
          }),
        ],
        {
          unsupported: [
            {
              area: "task",
              field: "Work",
              count: 1,
              sample: "PT40H",
            },
            {
              area: "task",
              field: "Calendars",
              count: 1,
              sample: "column not in file",
            },
            {
              area: "task",
              field: "truncated",
              count: 12,
              sample: null,
            },
          ],
        }
      )
    );
    expect(report.stats.canApply).toBe(true);
    expect(report.stats.spanStart).toBe("2026-02-02");
    expect(report.stats.spanEnd).toBe("2026-02-20");
    expect(report.stats.spanCalendarDays).toBe(19);
    expect(report.stats.costTotal).toBe(150.5);
    expect(report.stats.milestoneCount).toBe(1);
    expect(report.stats.truncated).toBe(true);
    // Work + Calendars are both info now, so they collapse into one summary.
    const flat = report.issues.flatMap((i) => [i, ...(i.children ?? [])]);
    expect(flat.find((i) => i.code === "unsupported:Work")?.severity).toBe("info");
    expect(flat.find((i) => i.code === "unsupported:Calendars")?.severity).toBe("info");
    expect(
      report.issues.find((i) => i.code === "unsupported:truncated")?.severity
    ).toBe("warning");
    expect(summarizeValidationStats(report.stats)).toMatch(/span 2026-02-02/);
  });

  it("collapses mass unsupported into summary; keeps truncation distinct", () => {
    const unsupported: UnsupportedField[] = [
      { area: "task", field: "ActualCost", count: 374, sample: null },
      { area: "task", field: "Work", count: 371, sample: "PT40H" },
      { area: "task", field: "RemainingCost", count: 370, sample: null },
      { area: "task", field: "truncated", count: 12, sample: null },
      {
        area: "task",
        field: "Baselines",
        count: 1,
        sample: "column not in file",
      },
    ];
    const report = validateCanonicalSchedule(
      schedule([task({ uid: 1 })], {
        unsupported,
        warnings: ["BaselineStart present but not mapped on 12 tasks."],
      })
    );
    expect(report.issues.some((i) => i.code === "unsupported_fields:task")).toBe(
      true
    );
    expect(report.issues.some((i) => i.code === "unsupported:truncated")).toBe(
      true
    );
    expect(report.issues.some((i) => i.code === "parser_warning")).toBe(true);
    // truncation + parser baseline warning = 2 warnings; cost/work fields and
    // the missing Baselines column collapse into one info summary.
    expect(report.stats.warningCount).toBe(2);
    expect(report.stats.infoCount).toBe(1);
  });
});

describe("validation-report", () => {
  it("formats text and JSON with severity sections", () => {
    const report = validateCanonicalSchedule(
      schedule([task({ uid: 1 })], {
        unsupported: [
          { area: "task", field: "Work", count: 1, sample: null },
        ],
      })
    );
    const payload = {
      filename: "demo.xml",
      format: "msp_xml",
      name: "Demo",
      generatedAt: "2026-11-28T12:00:00.000Z",
      issues: report.issues,
      stats: report.stats,
    };
    const text = formatValidationReportText(payload);
    expect(text).toContain("EdgeProjects schedule import — validation report");
    expect(text).toContain("WARNINGS");
    expect(text).toContain("can apply: yes");
    const json = JSON.parse(formatValidationReportJson(payload));
    expect(json.filename).toBe("demo.xml");
    expect(json.stats.taskCount).toBe(1);
    expect(validationReportBasename("demo.xml")).toBe("demo-validation");
  });

  it("puts full unsupported detail in appendix when collapsed", () => {
    const report = validateCanonicalSchedule(
      schedule([task({ uid: 1 })], {
        unsupported: [
          { area: "task", field: "ActualCost", count: 374, sample: null },
          { area: "task", field: "Work", count: 371, sample: null },
          { area: "task", field: "RemainingWork", count: 100, sample: null },
        ],
      })
    );
    const payload = {
      filename: "Adventure-Housing.xml",
      format: "msp_xml",
      name: "Adventure Housing Development",
      generatedAt: "2026-11-28T12:00:00.000Z",
      issues: report.issues,
      stats: report.stats,
    };
    const text = formatValidationReportText(payload);
    expect(text).toContain("unsupported_fields:task");
    expect(text).toContain("3 task fields not used by EdgeProjects");
    expect(text).toContain("UNSUPPORTED FIELDS APPENDIX (3)");
    expect(text).toContain("[unsupported:ActualCost]");
    expect(text).toContain("[unsupported:Work]");
    const appendix = collectUnsupportedAppendix(report.issues);
    expect(appendix).toHaveLength(3);
    const json = JSON.parse(formatValidationReportJson(payload));
    expect(json.unsupportedAppendix).toHaveLength(3);
    expect(json.issues).toHaveLength(1);
    expect(json.stats.warningCount).toBe(0);
  });
});
