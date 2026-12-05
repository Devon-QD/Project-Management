/**
 * Release H: calendar working times in Microsoft Project XML. Import keeps
 * each weekday's `<WorkingTimes>` (and an exception's), export writes them
 * back, and a calendar without working times exports exactly as before.
 */
import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { WORKING_TIMES_PRESETS, type WeekTimes } from "@/lib/schedule/working-time";
import { exportMspXml, parseMspProject, sampleMspXml } from "@/modules/schedule/import/msp-xml";
import type { CanonicalCalendar } from "@/modules/schedule/import/types";

const LUNCH = [
  { from: "08:00", to: "12:00" },
  { from: "13:00", to: "17:00" },
];

/** Office hours with a half-day Friday, and a night shift Mon–Fri 22:00–06:00 on Saturday's side too. */
const OFFICE: WeekTimes = [[], LUNCH, LUNCH, LUNCH, LUNCH, [{ from: "08:00", to: "12:00" }], []];
const NIGHT: WeekTimes = [
  [],
  [{ from: "22:00", to: "24:00" }],
  [{ from: "00:00", to: "06:00" }, { from: "22:00", to: "24:00" }],
  [{ from: "00:00", to: "06:00" }, { from: "22:00", to: "24:00" }],
  [{ from: "00:00", to: "06:00" }, { from: "22:00", to: "24:00" }],
  [{ from: "00:00", to: "06:00" }, { from: "22:00", to: "24:00" }],
  [{ from: "00:00", to: "06:00" }],
];

const flags = (t: WeekTimes) => t.map((d) => d.length > 0);

function exportCalendars(calendars: CanonicalCalendar[]) {
  return exportMspXml({
    projectName: "Working times",
    minutesPerDay: 480,
    calendars,
    tasks: [],
    resources: [],
    assignments: [],
  });
}

describe("Project XML working times", () => {
  it("reads the weekday hours Project writes (MPXJ 2019 MSPDI sample)", () => {
    const xml = fs.readFileSync(
      path.join(process.cwd(), "fixtures/schedule/mpxj/task-links-project2019-mspdi.xml"),
      "utf8"
    );
    const standard = parseMspProject(xml).calendars.find((c) => c.name === "Standard")!;
    expect(standard.workingTimes).toEqual([[], LUNCH, LUNCH, LUNCH, LUNCH, LUNCH, []]);
  });

  it("leaves a file without working times day-based, and exports it as before", () => {
    const parsed = parseMspProject(sampleMspXml("WT"));
    expect(parsed.calendars[0]!.workingTimes).toBeUndefined();
    const xml = exportCalendars(parsed.calendars);
    expect(xml).not.toContain("<WorkingTimes>");
    expect(xml).toContain("<DayType>2</DayType>\n          <DayWorking>1</DayWorking>\n        </WeekDay>");
  });

  it("writes weekday and exception hours and reads them back the same", () => {
    const calendars: CanonicalCalendar[] = [
      {
        uid: 1,
        name: "Office",
        isBase: true,
        hoursPerDay: 8,
        weekdays: flags(OFFICE),
        workingTimes: OFFICE,
        exceptions: [
          { date: "2027-03-17", name: "Holiday", working: false },
          { date: "2027-03-20", name: "Pour", working: true, times: [{ from: "06:00", to: "11:00" }] },
        ],
      },
      {
        uid: 2,
        name: "Nights",
        isBase: true,
        hoursPerDay: 8,
        weekdays: flags(NIGHT),
        workingTimes: NIGHT,
        exceptions: [],
      },
      ...WORKING_TIMES_PRESETS.map((p, i) => ({
        uid: 10 + i,
        name: p.label,
        isBase: true,
        hoursPerDay: 8,
        weekdays: flags(p.times),
        workingTimes: p.times,
        exceptions: [],
      })),
    ];
    const xml = exportCalendars(calendars);
    // Midnight at the end of a day is ToTime 00:00:00, as Project writes it.
    expect(xml).toContain("<FromTime>22:00:00</FromTime>\n              <ToTime>00:00:00</ToTime>");
    const back = parseMspProject(xml).calendars;
    for (const c of calendars) {
      const got = back.find((b) => b.uid === c.uid)!;
      expect(got.workingTimes, c.name).toEqual(c.workingTimes);
      expect(got.weekdays, c.name).toEqual(c.weekdays);
      expect(got.exceptions, c.name).toEqual(c.exceptions);
    }
  });

  it("gives a working weekday listed without hours a standard day", () => {
    const xml = exportCalendars([
      { uid: 1, name: "Mixed", isBase: true, hoursPerDay: 8, weekdays: flags(OFFICE), workingTimes: OFFICE, exceptions: [] },
    ]).replace(
      /(<DayType>3<\/DayType>\s*<DayWorking>1<\/DayWorking>)\s*<WorkingTimes>[\s\S]*?<\/WorkingTimes>/,
      "$1"
    );
    expect(parseMspProject(xml).calendars[0]!.workingTimes![2]).toEqual(LUNCH);
  });
});
