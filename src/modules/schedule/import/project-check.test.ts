/**
 * The Microsoft Project check (1.34): what makes Project refuse or change
 * an XML file, and the export fixes it found (the project calendar's UID,
 * task calendars as base calendars).
 */
import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { exportMspXml, parseMspProject, type ExportInput } from "@/modules/schedule/import/msp-xml";
import { loadMspdiSchema, validateMspdi, validSimpleValue } from "@/modules/schedule/import/mspdi-schema";
import { checkForProject } from "@/modules/schedule/import/project-check";

const MSPDI = loadMspdiSchema(path.join(process.cwd(), "vendor/mpxj-convert.jar"));
const NS = "http://schemas.microsoft.com/project";

type T = {
  uid: number;
  name?: string;
  level?: number;
  start?: string;
  finish?: string;
  summary?: boolean;
  cal?: number;
  preds?: { uid: number; type?: number }[];
  extra?: string;
};

/** A small MSPDI file, elements in schema order. */
function doc(opts: {
  tasks: T[];
  calendars?: { uid: number; name: string; base?: boolean; baseUid?: number }[];
  projectCal?: number;
  resources?: { uid: number; name: string }[];
  assignments?: { uid: number; task: number; res: number }[];
}) {
  const cals = opts.calendars ?? [{ uid: 1, name: "Standard", base: true }];
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Project xmlns="${NS}">
  <Name>Check</Name>
  <CalendarUID>${opts.projectCal ?? 1}</CalendarUID>
  <Calendars>
${cals
  .map(
    (c) => `    <Calendar>
      <UID>${c.uid}</UID>
      <Name>${c.name}</Name>
      <IsBaseCalendar>${c.base === false ? 0 : 1}</IsBaseCalendar>${c.baseUid != null ? `\n      <BaseCalendarUID>${c.baseUid}</BaseCalendarUID>` : ""}
    </Calendar>`
  )
  .join("\n")}
  </Calendars>
  <Tasks>
${opts.tasks
  .map(
    (t, i) => `    <Task>
      <UID>${t.uid}</UID>
      <ID>${i + 1}</ID>
      <Name>${t.name ?? `Task ${t.uid}`}</Name>
      <OutlineLevel>${t.level ?? 1}</OutlineLevel>
      <Start>${t.start ?? "2027-02-01T08:00:00"}</Start>
      <Finish>${t.finish ?? "2027-02-03T17:00:00"}</Finish>
      <Summary>${t.summary ? 1 : 0}</Summary>${t.cal != null ? `\n      <CalendarUID>${t.cal}</CalendarUID>` : ""}${t.extra ?? ""}${(t.preds ?? [])
      .map(
        (p) => `
      <PredecessorLink>
        <PredecessorUID>${p.uid}</PredecessorUID>
        <Type>${p.type ?? 1}</Type>
      </PredecessorLink>`
      )
      .join("")}
    </Task>`
  )
  .join("\n")}
  </Tasks>
  <Resources>
${(opts.resources ?? [])
  .map((r) => `    <Resource>\n      <UID>${r.uid}</UID>\n      <Name>${r.name}</Name>\n    </Resource>`)
  .join("\n")}
  </Resources>
  <Assignments>
${(opts.assignments ?? [])
  .map(
    (a) =>
      `    <Assignment>\n      <UID>${a.uid}</UID>\n      <TaskUID>${a.task}</TaskUID>\n      <ResourceUID>${a.res}</ResourceUID>\n    </Assignment>`
  )
  .join("\n")}
  </Assignments>
</Project>
`;
}

const codes = (xml: string, level?: "error" | "warning") =>
  checkForProject(xml, { schema: MSPDI })
    .problems.filter((p) => !level || p.level === level)
    .map((p) => p.code);

describe("checkForProject", () => {
  it("passes a clean outline with links", () => {
    const xml = doc({
      tasks: [
        { uid: 1, name: "Substructure", summary: true },
        { uid: 2, level: 2 },
        { uid: 3, level: 2, preds: [{ uid: 2 }] },
        { uid: 4, preds: [{ uid: 1 }] },
      ],
    });
    const check = checkForProject(xml, { schema: MSPDI });
    expect(check.problems).toEqual([]);
    expect(check).toMatchObject({ ok: true, tasks: 4, links: 2, calendars: 1, schemaChecked: true });
  });

  it("finds an outline level that jumps", () => {
    expect(codes(doc({ tasks: [{ uid: 1 }, { uid: 2, level: 3 }] }))).toEqual(["outline"]);
  });

  it("finds a link to a missing task, to itself, and the same link twice", () => {
    const xml = doc({
      tasks: [
        { uid: 1 },
        { uid: 2, preds: [{ uid: 9 }, { uid: 2 }, { uid: 1 }, { uid: 1 }] },
      ],
    });
    expect(codes(xml, "error")).toEqual(["link-missing", "link-self"]);
    expect(codes(xml, "warning")).toEqual(["link-twice"]);
  });

  it("finds a link between a summary and its own subtask", () => {
    const xml = doc({
      tasks: [
        { uid: 1, summary: true },
        { uid: 2, level: 2, preds: [{ uid: 1 }] },
      ],
    });
    expect(codes(xml)).toContain("link-summary");
  });

  it("finds circular links, also through a summary", () => {
    const loop = doc({
      tasks: [
        { uid: 1, preds: [{ uid: 3 }] },
        { uid: 2, preds: [{ uid: 1 }] },
        { uid: 3, preds: [{ uid: 2 }] },
      ],
    });
    const check = checkForProject(loop);
    expect(check.problems.map((p) => p.code)).toEqual(["link-loop"]);
    expect(check.problems[0]!.message).toMatch(/“Task \d” → “Task \d” → “Task \d”\. Project refuses circular links/);

    // X follows the summary, but one of the summary's subtasks follows X.
    const viaSummary = doc({
      tasks: [
        { uid: 1, summary: true },
        { uid: 2, level: 2, preds: [{ uid: 4 }] },
        { uid: 3, level: 2 },
        { uid: 4, preds: [{ uid: 1 }] },
      ],
    });
    expect(codes(viaSummary)).toEqual(["link-loop"]);

    // SS and FF links that only look like a circle are fine.
    const parallel = doc({
      tasks: [{ uid: 1 }, { uid: 2, preds: [{ uid: 1, type: 3 }] }, { uid: 3, preds: [{ uid: 2, type: 0 }, { uid: 1 }] }],
    });
    expect(codes(parallel)).toEqual([]);
  });

  it("finds dates Project can't hold and a finish before the start", () => {
    const xml = doc({
      tasks: [
        { uid: 1, start: "1983-12-30T08:00:00" },
        { uid: 2, finish: "2150-01-04T17:00:00", start: "2149-12-30T08:00:00" },
        { uid: 3, start: "2027-02-05T08:00:00", finish: "2027-02-01T17:00:00" },
      ],
    });
    expect(codes(xml)).toEqual(["date-range", "date-range", "finish-before-start"]);
  });

  it("finds calendars Project can't use", () => {
    const xml = doc({
      calendars: [
        { uid: 1, name: "Standard" },
        { uid: 2, name: "6-day crew", base: false },
        { uid: 3, name: "Night shift", base: false, baseUid: 8 },
      ],
      projectCal: 5,
      tasks: [{ uid: 1, cal: 2 }, { uid: 2, cal: 7 }],
    });
    expect(codes(xml)).toEqual([
      "calendar-orphan",
      "calendar-ref",
      "project-calendar",
      "task-calendar",
      "task-calendar",
    ]);
  });

  it("finds assignments to missing tasks or resources, and resource names Project refuses", () => {
    const xml = doc({
      tasks: [{ uid: 1 }],
      resources: [{ uid: 1, name: "Crane [hired]" }],
      assignments: [
        { uid: 1, task: 1, res: 1 },
        { uid: 2, task: 9, res: 1 },
        { uid: 3, task: 1, res: 4 },
        { uid: 4, task: 1, res: -65535 },
      ],
    });
    expect(codes(xml, "error")).toEqual(["assignment-task", "assignment-resource"]);
    expect(codes(xml, "warning")).toEqual(["resource-name"]);
  });

  it("finds long names, bad baselines and constraint types", () => {
    const xml = doc({
      tasks: [
        { uid: 1, name: "x".repeat(300) },
        { uid: 2, extra: "\n      <ConstraintType>9</ConstraintType>" },
        { uid: 3, extra: "\n      <ConstraintType>4</ConstraintType>" },
      ],
    });
    expect(codes(xml)).toEqual(["name-length", "constraint", "constraint"]);
    expect(checkForProject(xml).problems.map((p) => p.level)).toEqual(["warning", "error", "warning"]);
  });

  it("reports values the schema's types reject", () => {
    const xml = doc({ tasks: [{ uid: 1, start: "2027-02-30T08:00:00" }] }).replace(
      "<Summary>0</Summary>",
      "<Summary>yes</Summary>"
    );
    const problems = validateMspdi(xml, MSPDI).map((p) => p.message);
    expect(problems).toEqual([
      '<Start> holds "2027-02-30T08:00:00", which is not a valid dateTime',
      '<Summary> holds "yes", which is not a valid boolean',
    ]);
  });

  it("knows the XSD lexical forms", () => {
    expect(validSimpleValue("duration", "PT8H0M0S")).toBe(true);
    expect(validSimpleValue("duration", "P2DT4H")).toBe(true);
    expect(validSimpleValue("duration", "PT")).toBe(false);
    expect(validSimpleValue("duration", "8h")).toBe(false);
    expect(validSimpleValue("dateTime", "2027-02-28T24:00:00")).toBe(true);
    expect(validSimpleValue("dateTime", "2028-02-29T08:00:00")).toBe(true);
    expect(validSimpleValue("dateTime", "2027-02-29T08:00:00")).toBe(false);
    expect(validSimpleValue("integer", "-65535")).toBe(true);
    expect(validSimpleValue("integer", "1.5")).toBe(false);
    expect(validSimpleValue("decimal", "12.50")).toBe(true);
    expect(validSimpleValue("boolean", "true")).toBe(true);
  });
});

describe("export fixes from the check (1.34)", () => {
  const input = (projectCalendarUid?: number): ExportInput => ({
    projectName: "Calendars",
    calendars: [
      { uid: 1, name: "5-day", isBase: false, hoursPerDay: 8, weekdays: [false, true, true, true, true, true, false], exceptions: [] },
      { uid: 3, name: "6-day", isBase: true, hoursPerDay: 8, weekdays: [false, true, true, true, true, true, true], exceptions: [] },
      { uid: 4, name: "7-day", isBase: false, hoursPerDay: 8, weekdays: [true, true, true, true, true, true, true], exceptions: [] },
    ],
    ...(projectCalendarUid != null ? { projectCalendarUid } : {}),
    resources: [],
    assignments: [],
    tasks: [
      {
        id: "a",
        uid: 1,
        title: "Dewatering",
        description: "",
        start_date: "2027-02-01",
        end_date: "2027-02-07",
        progress: 0,
        priority: "medium" as const,
        parent_id: null,
        outlineLevel: 1,
        milestone: false,
        summary: false,
        calendarUid: 4,
        dependencies: [],
        baseline_start: null,
        baseline_due: null,
      },
    ],
  });

  it("names the project's own calendar and writes every calendar as a base calendar", () => {
    const xml = exportMspXml(input(3));
    expect(xml).toMatch(/<Project[^>]*>\s*<Name>Calendars<\/Name>\s*<Title>Calendars<\/Title>\s*<CalendarUID>3<\/CalendarUID>/);
    expect(xml.match(/<IsBaseCalendar>1<\/IsBaseCalendar>/g)).toHaveLength(3);
    expect(xml).not.toMatch(/<IsBaseCalendar>0/);
    expect(validateMspdi(xml, MSPDI)).toEqual([]);
    expect(checkForProject(xml, { schema: MSPDI }).problems).toEqual([]);

    // Imported again, the 6-day calendar is still the project's, and the
    // task keeps its 7-day calendar.
    const again = parseMspProject(xml);
    expect(again.projectCalendarUid).toBe(3);
    expect(again.tasks[0]!.calendarUid).toBe(4);
    expect(again.calendars.every((c) => c.isBase)).toBe(true);
  });

  it("falls back to the calendar marked isBase when no UID is given", () => {
    expect(exportMspXml(input())).toMatch(/<CalendarUID>3<\/CalendarUID>\s*<MinutesPerDay>/);
  });
});

describe("Project check fixtures", () => {
  // Exports kept for opening in Project desktop (docs/project-desktop-check.md).
  const DIR = path.join(process.cwd(), "fixtures/schedule/project-check");
  it.each(fs.existsSync(DIR) ? fs.readdirSync(DIR).filter((f) => f.endsWith(".xml")) : [])("%s passes", (file) => {
    const xml = fs.readFileSync(path.join(DIR, file), "utf8");
    expect(validateMspdi(xml, MSPDI)).toEqual([]);
    expect(checkForProject(xml).problems.filter((p) => p.level === "error")).toEqual([]);
  });
});
