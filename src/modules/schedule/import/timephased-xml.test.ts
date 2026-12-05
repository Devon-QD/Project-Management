/**
 * Microsoft Project XML: `<WorkContour>` and assignment `<TimephasedData>`
 * both ways, and the round trip export → import.
 */
import { describe, expect, it } from "vitest";

import { spreadAssignment } from "@/lib/schedule/timephased";
import { isWorkingDay } from "@/lib/working-days";
import {
  exportMspXml,
  parseMspProject,
  type ExportInput,
} from "@/modules/schedule/import/msp-xml";
import {
  rangeDays,
  rangesToDays,
  timephasedMatchesWork,
} from "@/modules/schedule/import/timephased-xml";

const MON_FRI = [false, true, true, true, true, true, false];
const weekdays = (d: string) => isWorkingDay(d, { weekdays: MON_FRI, exceptions: [] });

/** One 5-day task (Mon 2 – Fri 6 March 2026) with one 40-hour assignment. */
function input(assignment: Partial<ExportInput["assignments"][number]> = {}): ExportInput {
  return {
    projectName: "Timephased",
    calendars: [
      { uid: 1, name: "Standard", isBase: true, hoursPerDay: 8, weekdays: MON_FRI, exceptions: [] },
    ],
    resources: [{ uid: 1, name: "Fitter", type: "work", standardRate: 50 }],
    tasks: [
      {
        id: "t1",
        uid: 1,
        title: "Fit out",
        description: "",
        start_date: "2026-03-02",
        end_date: "2026-03-06",
        progress: 0,
        priority: "medium",
        parent_id: null,
        outlineLevel: 1,
        milestone: false,
        summary: false,
        dependencies: [],
        baseline_start: null,
        baseline_due: null,
        effort_type: "fixed_units",
        work_hours: 40,
      },
    ],
    assignments: [{ taskUid: 1, resourceUid: 1, units: 1, workHours: 40, ...assignment }],
  };
}

const TASK = { start: "2026-03-02", finish: "2026-03-06" };

describe("TimephasedData ranges", () => {
  it("reads a day written as 08:00 → 08:00 the next day as that one day", () => {
    expect(rangeDays({ start: "2026-03-02T08:00:00", finish: "2026-03-03T08:00:00" })).toEqual(["2026-03-02"]);
    expect(rangeDays({ start: "2026-03-02T08:00:00", finish: "2026-03-02T17:00:00" })).toEqual(["2026-03-02"]);
    expect(rangeDays({ start: "2026-03-02T13:00:00", finish: "2026-03-03T08:00:00" })).toEqual(["2026-03-02"]);
    expect(rangeDays({ start: "2026-03-02T08:00:00", finish: "2026-03-04T17:00:00" })).toEqual([
      "2026-03-02",
      "2026-03-03",
      "2026-03-04",
    ]);
  });

  it("puts a range's hours evenly on its working days", () => {
    // Fri → Mon: 16 hours over Friday and Monday, none at the weekend.
    expect(
      rangesToDays([{ type: 1, start: "2026-03-06T08:00:00", finish: "2026-03-09T17:00:00", hours: 16 }], weekdays)
    ).toEqual([
      { date: "2026-03-06", hours: 8 },
      { date: "2026-03-09", hours: 8 },
    ]);
  });

  it("adds work done (Type 2) to work still to do (Type 1) and skips other types", () => {
    expect(
      rangesToDays(
        [
          { type: 2, start: "2026-03-02T08:00:00", finish: "2026-03-02T17:00:00", hours: 6 },
          { type: 1, start: "2026-03-02T08:00:00", finish: "2026-03-02T17:00:00", hours: 2 },
          { type: 4, start: "2026-03-02T08:00:00", finish: "2026-03-02T17:00:00", hours: 99 },
        ],
        weekdays
      )
    ).toEqual([{ date: "2026-03-02", hours: 8 }]);
  });

  it("only trusts hours by day that add up to the work", () => {
    expect(timephasedMatchesWork(40, 40)).toBe(true);
    expect(timephasedMatchesWork(40.02, 40)).toBe(true);
    expect(timephasedMatchesWork(32, 40)).toBe(false);
    expect(timephasedMatchesWork(40, null)).toBe(false);
  });
});

describe("WorkContour", () => {
  it("writes a contour and reads it back, with no hours by day", () => {
    const xml = exportMspXml(input({ contour: "back_loaded" }));
    expect(xml).toContain("<WorkContour>1</WorkContour>");
    expect(xml).not.toContain("<TimephasedData>");
    const back = parseMspProject(xml);
    expect(back.assignments[0]).toMatchObject({ contour: "back_loaded", workHours: 40 });
    expect(back.assignments[0]!.days).toBeUndefined();
  });

  it("writes nothing for flat, so existing exports do not change", () => {
    const xml = exportMspXml(input({ contour: "flat" }));
    expect(xml).not.toContain("<WorkContour>");
    expect(parseMspProject(xml).assignments[0]).toEqual({ taskUid: 1, resourceUid: 1, units: 1, workHours: 40 });
  });

  it("reads every Microsoft Project contour, and Contoured (8) as flat", () => {
    const names = ["flat", "back_loaded", "front_loaded", "double_peak", "early_peak", "late_peak", "bell", "turtle"];
    names.forEach((name, i) => {
      const xml = exportMspXml(input()).replace("</Assignment>", `<WorkContour>${i}</WorkContour></Assignment>`);
      const a = parseMspProject(xml).assignments[0]!;
      expect(a.contour ?? "flat").toBe(name);
    });
    const contoured = exportMspXml(input()).replace("</Assignment>", "<WorkContour>8</WorkContour></Assignment>");
    expect(parseMspProject(contoured).assignments[0]!.contour).toBeUndefined();
  });

  it("no longer lists WorkContour or TimephasedData as unsupported", () => {
    const days = [12, 7, 7, 7, 7].map((hours, i) => ({ date: `2026-03-0${i + 2}`, hours }));
    const parsed = parseMspProject(exportMspXml(input({ days })));
    const fields = parsed.unsupported.filter((u) => u.area === "assignment").map((u) => u.field);
    expect(fields).not.toContain("WorkContour");
    expect(fields).not.toContain("TimephasedData");
    expect(fields).not.toContain("Value");
  });
});

describe("hand-edited days round trip", () => {
  it("exports every day as TimephasedData with Contoured, and imports only the typed day", () => {
    // Monday typed up to 12 h; the other 28 h stay flat over Tue–Fri.
    const spread = spreadAssignment(
      { units: 1, work_hours: 40, days: [{ date: "2026-03-02", hours: 12 }] },
      TASK,
      { hoursPerDay: 8 },
      { works: weekdays }
    );
    const days = spread.days.map((d) => ({ date: d.date, hours: d.hours }));
    expect(days.map((d) => d.hours)).toEqual([12, 7, 7, 7, 7]);

    const xml = exportMspXml(input({ days }));
    expect(xml).toContain("<WorkContour>8</WorkContour>");
    expect(xml.match(/<TimephasedData>/g)).toHaveLength(5);
    expect(xml).toContain("<Start>2026-03-02T08:00:00</Start>");
    expect(xml).toContain("<Value>PT12H0M0S</Value>");

    const back = parseMspProject(xml).assignments[0]!;
    expect(back.contour).toBeUndefined();
    expect(back.days).toEqual([{ date: "2026-03-02", hours: 12 }]);

    const again = spreadAssignment(
      { units: back.units, work_hours: back.workHours, contour: back.contour, days: back.days },
      TASK,
      { hoursPerDay: 8 },
      { works: weekdays }
    );
    expect(again.days.map((d) => d.hours)).toEqual([12, 7, 7, 7, 7]);
  });

  it("keeps the hours of a contoured assignment with a typed day", () => {
    const spread = spreadAssignment(
      { units: 1, work_hours: 40, contour: "bell", days: [{ date: "2026-03-06", hours: 0 }] },
      TASK,
      { hoursPerDay: 8 },
      { works: weekdays }
    );
    const days = spread.days.map((d) => ({ date: d.date, hours: d.hours }));
    const back = parseMspProject(exportMspXml(input({ contour: "bell", days }))).assignments[0]!;
    const again = spreadAssignment(
      { units: 1, work_hours: back.workHours, contour: back.contour, days: back.days },
      TASK,
      { hoursPerDay: 8 },
      { works: weekdays }
    );
    // The file holds whole minutes, so each day comes back within a minute.
    again.days.forEach((d, i) => expect(Math.abs(d.hours - days[i]!.hours)).toBeLessThan(1 / 60));
    expect(again.work).toBeCloseTo(40, 2);
  });

  it("reads hours that match the contour as no typed days", () => {
    // What Microsoft Project writes for a flat 40 h week: one record per day.
    const flat = [8, 8, 8, 8, 8].map((hours, i) => ({ date: `2026-03-0${i + 2}`, hours }));
    const xml = exportMspXml(input({ days: flat }));
    expect(parseMspProject(xml).assignments[0]!.days).toBeUndefined();
  });

  it("reads a multi-day range and a weekend day", () => {
    const xml = exportMspXml(input()).replace(
      "</Assignment>",
      `<TimephasedData><Type>1</Type><UID>1</UID><Start>2026-03-02T08:00:00</Start><Finish>2026-03-05T17:00:00</Finish><Unit>2</Unit><Value>PT32H0M0S</Value></TimephasedData>
<TimephasedData><Type>1</Type><UID>1</UID><Start>2026-03-07T08:00:00</Start><Finish>2026-03-07T17:00:00</Finish><Unit>2</Unit><Value>PT8H0M0S</Value></TimephasedData>
</Assignment>`
    );
    const back = parseMspProject(xml).assignments[0]!;
    // Mon–Thu 8 h each follow flat; Friday empty and Saturday worked are typed.
    expect(back.days).toEqual([
      { date: "2026-03-06", hours: 0 },
      { date: "2026-03-07", hours: 8 },
    ]);
  });

  it("ignores hours by day that do not add up to the work, with a warning", () => {
    const xml = exportMspXml(input()).replace(
      "</Assignment>",
      `<TimephasedData><Type>1</Type><UID>1</UID><Start>2026-03-02T08:00:00</Start><Finish>2026-03-02T17:00:00</Finish><Unit>2</Unit><Value>PT12H0M0S</Value></TimephasedData>
</Assignment>`
    );
    const parsed = parseMspProject(xml);
    expect(parsed.assignments[0]!.days).toBeUndefined();
    expect(parsed.warnings.some((w) => /hours by day that do not add up/.test(w))).toBe(true);
  });
});
