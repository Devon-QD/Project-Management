import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { constraintFromMsp } from "@/modules/schedule/constraints";
import { detectImportFormat } from "@/modules/schedule/import/detect";
import {
  detectMspXml,
  exportMspXml,
  mspProjectDisplayName,
  parseMspProject,
  sampleMspXml,
} from "@/modules/schedule/import/msp-xml";
import { parseSchedule } from "@/modules/schedule/import/parse";
import { mppSidecarStatus } from "@/modules/schedule/import/mpp-sidecar";

const MPP_FIXTURE = path.join(process.cwd(), "fixtures/schedule/mpp9task.mpp");

describe("MSP XML parse/export", () => {
  it("detects native .mpp when the Java sidecar is QA’d ready", () => {
    const status = mppSidecarStatus();
    expect(status.ready).toBe(true);
    expect(status.javaOk).toBe(true);
    expect(status.jarOk).toBe(true);
    const ole = fs.readFileSync(MPP_FIXTURE);
    const res = detectImportFormat("plan.mpp", ole);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.format).toBe("mpp");
  });

  it("converts fixture .mpp through MPXJ then the XML parser", () => {
    const bytes = new Uint8Array(fs.readFileSync(MPP_FIXTURE));
    const res = parseSchedule("mpp9task.mpp", bytes);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.format).toBe("mpp");
    expect(res.parsed.tasks.some((t) => /Task #1/i.test(t.name))).toBe(true);
    expect(res.parsed.recomputed.some((r) => r.field === "native_mpp")).toBe(
      true
    );
  });

  it("reports convert failure for garbage OLE .mpp", () => {
    const ole = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0]);
    const res = parseSchedule("plan.mpp", ole);
    expect(res.ok).toBe(false);
    if (!res.ok)
      expect(res.error).toMatch(/convert failed|unreadable|not emit|no XML/i);
  });

  it("parses hierarchy, FS+lag, SNET, cost, calendar, resource", () => {
    const xml = sampleMspXml("QA");
    expect(detectMspXml(xml)).toBe(true);
    const parsed = parseMspProject(xml);
    expect(parsed.name).toBe("MSP QA");
    expect(parsed.tasks.map((t) => t.name)).toEqual([
      "QA Civil",
      "QA Mobilise",
      "QA Piling",
      "QA Handover",
    ]);
    const mob = parsed.tasks.find((t) => t.name === "QA Mobilise")!;
    const pile = parsed.tasks.find((t) => t.name === "QA Piling")!;
    const hand = parsed.tasks.find((t) => t.name === "QA Handover")!;
    expect(mob.wbs).toBe("1.1");
    expect(mob.percent).toBe(100);
    expect(mob.cost).toBe(12000);
    expect(mob.actualStart).toBe("2026-02-02");
    expect(mob.actualFinish).toBe("2026-02-06");
    expect(pile.constraintType).toBe(4);
    expect(constraintFromMsp(pile.constraintType)).toBe("SNET");
    expect(pile.predecessors).toEqual([{ uid: 2, type: "FS", lagDays: 0 }]);
    expect(hand.milestone).toBe(true);
    expect(hand.predecessors[0]).toMatchObject({
      uid: 3,
      type: "FS",
      lagDays: 1,
    });
    expect(parsed.resources.map((r) => r.name)).toEqual(["Site engineer"]);
    expect(parsed.assignments).toHaveLength(2);
    expect(
      parsed.calendars[0]?.exceptions.some((e) => e.date === "2026-03-30")
    ).toBe(true);
    expect(parsed.unsupported.some((u) => u.field === "Work")).toBe(true);
    expect(parsed.unsupported.some((u) => u.field === "CurrencyCode")).toBe(
      true
    );
    expect(
      parsed.unsupported.some((u) => u.field.startsWith("ConstraintType"))
    ).toBe(false);
  });

  it("applies Type 6 DaysOfWeek as Saturday working, not a date-range blanket", () => {
    const xml = `<Project xmlns="http://schemas.microsoft.com/project">
      <Name>Cal</Name>
      <CalendarUID>1</CalendarUID>
      <Calendars>
        <Calendar>
          <UID>1</UID><Name>Standard</Name><IsBaseCalendar>1</IsBaseCalendar>
          <WeekDays>
            <WeekDay><DayType>1</DayType><DayWorking>0</DayWorking></WeekDay>
            <WeekDay><DayType>2</DayType><DayWorking>1</DayWorking></WeekDay>
            <WeekDay><DayType>3</DayType><DayWorking>1</DayWorking></WeekDay>
            <WeekDay><DayType>4</DayType><DayWorking>1</DayWorking></WeekDay>
            <WeekDay><DayType>5</DayType><DayWorking>1</DayWorking></WeekDay>
            <WeekDay><DayType>6</DayType><DayWorking>1</DayWorking></WeekDay>
            <WeekDay><DayType>7</DayType><DayWorking>0</DayWorking></WeekDay>
          </WeekDays>
          <Exceptions>
            <Exception>
              <TimePeriod>
                <FromDate>2026-04-23T00:00:00</FromDate>
                <ToDate>2027-10-24T23:59:00</ToDate>
              </TimePeriod>
              <Name>Saturday</Name>
              <Type>6</Type>
              <DaysOfWeek>64</DaysOfWeek>
              <DayWorking>1</DayWorking>
            </Exception>
            <Exception>
              <TimePeriod>
                <FromDate>2026-05-30T00:00:00</FromDate>
                <ToDate>2026-05-30T23:59:00</ToDate>
              </TimePeriod>
              <Name>Indian Arrival</Name>
              <Type>1</Type>
              <DayWorking>0</DayWorking>
            </Exception>
          </Exceptions>
        </Calendar>
      </Calendars>
      <Tasks>
        <Task><UID>1</UID><ID>1</ID><Name>Work</Name><OutlineLevel>1</OutlineLevel><WBS>1</WBS>
          <Start>2026-04-23T08:00:00</Start><Finish>2026-04-24T17:00:00</Finish>
        </Task>
      </Tasks>
    </Project>`;
    const parsed = parseMspProject(xml);
    const cal = parsed.calendars[0]!;
    expect(cal.weekdays).toEqual([false, true, true, true, true, true, true]);
    expect(cal.exceptions).toHaveLength(1);
    expect(cal.exceptions[0]).toMatchObject({
      date: "2026-05-30",
      name: "Indian Arrival",
      working: false,
    });
    expect(parsed.warnings.some((w) => /BaselineStart/i.test(w))).toBe(true);
    expect(parsed.name).toBe("Cal");
  });

  it("uses MSP Title / Name as the display name, never a filename stub", () => {
    expect(
      mspProjectDisplayName(
        "Preliminary Schedule",
        "1Adventure Housing Project Baseline Schedule 20260423 (1) (1) dEVON.xml"
      )
    ).toBe("Preliminary Schedule");
    expect(
      mspProjectDisplayName(
        "Preliminary Schedule",
        "1Adventure Housing Project Baseline Schedule 20260423 (1) (1) dEVON.xml",
        "Adventure Housing Development"
      )
    ).toBe("Adventure Housing Development");
    expect(
      mspProjectDisplayName("Preliminary Schedule", "Adventure Housing")
    ).toBe("Adventure Housing / Preliminary Schedule");
    expect(
      mspProjectDisplayName("Preliminary Schedule", "Preliminary Schedule")
    ).toBe("Preliminary Schedule");
    expect(
      mspProjectDisplayName(null, "C:\\\\Schedules\\\\Adventure Housing.xml")
    ).toBeNull();
    expect(mspProjectDisplayName("", "")).toBeNull();
    const parsed =
      parseMspProject(`<Project xmlns="http://schemas.microsoft.com/project">
      <Name>1Adventure Housing Project Baseline Schedule 20260423 (1) (1) dEVON.xml</Name>
      <Title>Preliminary Schedule</Title>
      <Tasks>
        <Task><UID>1</UID><ID>1</ID><Name>Adventure Housing Development</Name>
          <OutlineLevel>1</OutlineLevel><WBS>1</WBS><Summary>1</Summary>
          <Start>2026-04-23T08:00:00</Start><Finish>2026-04-24T17:00:00</Finish>
        </Task>
      </Tasks>
    </Project>`);
    expect(parsed.name).toBe("Adventure Housing Development");
  });

  it("lists truncation at 500 as unsupported", () => {
    const tasks = Array.from({ length: 502 }, (_, i) => {
      const n = i + 1;
      return `<Task><UID>${n}</UID><ID>${n}</ID><Name>T${n}</Name><OutlineLevel>1</OutlineLevel></Task>`;
    }).join("");
    const parsed = parseMspProject(
      `<Project><Name>Cap</Name><Tasks>${tasks}</Tasks></Project>`
    );
    expect(parsed.tasks).toHaveLength(500);
    expect(parsed.unsupported.some((u) => u.field === "truncated")).toBe(true);
    expect(parsed.warnings.some((w) => /500/.test(w))).toBe(true);
  });

  it("exports constraint type and cost", () => {
    const xml = exportMspXml({
      projectName: "Out",
      tasks: [
        {
          id: "a",
          title: "Piling",
          description: "",
          start_date: "2026-02-09",
          end_date: "2026-02-20",
          progress: 25,
          priority: "medium",
          parent_id: null,
          wbs: "1.2",
          outlineLevel: 1,
          milestone: false,
          summary: false,
          dependencies: [],
          baseline_start: null,
          baseline_due: null,
          constraint_type: "SNET",
          constraint_date: "2026-02-09",
          cost_amount: 12000,
          uid: 1,
        },
      ],
      calendars: [
        {
          uid: 1,
          name: "Standard",
          isBase: true,
          hoursPerDay: 8,
          weekdays: [false, true, true, true, true, true, false],
          exceptions: [],
        },
      ],
      resources: [],
      assignments: [],
    });
    const parsed = parseMspProject(xml);
    expect(parsed.tasks[0]?.constraintType).toBe(4);
    expect(parsed.tasks[0]?.cost).toBe(12000);
  });
});
