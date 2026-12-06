import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { constraintFromMsp } from "@/modules/schedule/constraints";
import { detectImportFormat } from "@/modules/schedule/import/detect";
import {
  detectMspXml,
  exportMspXml,
  MSP_UNASSIGNED_RESOURCE_UID,
  mspProjectDisplayName,
  parseMspProject,
  sampleMspXml,
} from "@/modules/schedule/import/msp-xml";
import { parseSchedule } from "@/modules/schedule/import/parse";
import { MAX_IMPORT_TASKS } from "@/modules/schedule/import/types";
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
    // <Work> is mapped now (effort-driven scheduling), not "unsupported".
    expect(parsed.unsupported.some((u) => u.field === "Work")).toBe(false);
    expect(mob.workHours).toBe(40);
    expect(mob.effortType).toBeNull();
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

  it("keeps blank-Name resources via Initials / Type / Resource {uid} and warns on orphan assignments", () => {
    const xml = `<Project xmlns="http://schemas.microsoft.com/project">
      <Name>Blank res</Name>
      <Title>Blank res</Title>
      <CalendarUID>1</CalendarUID>
      <Calendars>
        <Calendar><UID>1</UID><Name>Standard</Name><IsBaseCalendar>1</IsBaseCalendar>
          <WeekDays>
            <WeekDay><DayType>2</DayType><DayWorking>1</DayWorking></WeekDay>
          </WeekDays>
        </Calendar>
      </Calendars>
      <Tasks>
        <Task><UID>1</UID><ID>1</ID><Name>Task A</Name><OutlineLevel>1</OutlineLevel><WBS>1</WBS>
          <Start>2026-02-02T08:00:00</Start><Finish>2026-02-06T17:00:00</Finish>
        </Task>
        <Task><UID>2</UID><ID>2</ID><Name>Task B</Name><OutlineLevel>1</OutlineLevel><WBS>2</WBS>
          <Start>2026-02-09T08:00:00</Start><Finish>2026-02-13T17:00:00</Finish>
        </Task>
        <Task><UID>3</UID><ID>3</ID><Name>Task C</Name><OutlineLevel>1</OutlineLevel><WBS>3</WBS>
          <Start>2026-02-16T08:00:00</Start><Finish>2026-02-20T17:00:00</Finish>
        </Task>
      </Tasks>
      <Resources>
        <Resource><UID>0</UID><Name></Name></Resource>
        <Resource><UID>1</UID><Name></Name><Initials>SE</Initials><Type>1</Type></Resource>
        <Resource><UID>2</UID><Name></Name><Type>0</Type></Resource>
        <Resource><UID>3</UID><Name></Name></Resource>
        <Resource><UID>4</UID><Name>Named crane</Name><Type>1</Type></Resource>
      </Resources>
      <Assignments>
        <Assignment><UID>1</UID><TaskUID>1</TaskUID><ResourceUID>1</ResourceUID><Units>1</Units></Assignment>
        <Assignment><UID>2</UID><TaskUID>2</TaskUID><ResourceUID>2</ResourceUID><Units>1</Units></Assignment>
        <Assignment><UID>3</UID><TaskUID>3</TaskUID><ResourceUID>3</ResourceUID><Units>0.5</Units></Assignment>
        <Assignment><UID>4</UID><TaskUID>1</TaskUID><ResourceUID>4</ResourceUID><Units>1</Units></Assignment>
        <Assignment><UID>5</UID><TaskUID>2</TaskUID><ResourceUID>99</ResourceUID><Units>1</Units></Assignment>
        <Assignment><UID>6</UID><TaskUID>3</TaskUID><ResourceUID>0</ResourceUID><Units>1</Units></Assignment>
      </Assignments>
    </Project>`;
    const parsed = parseMspProject(xml);
    expect(parsed.resources.map((r) => ({ uid: r.uid, name: r.name, type: r.type }))).toEqual([
      { uid: 1, name: "SE", type: "work" },
      { uid: 2, name: "Material", type: "material" },
      { uid: 3, name: "Resource 3", type: "work" },
      { uid: 4, name: "Named crane", type: "work" },
    ]);
    expect(parsed.assignments).toHaveLength(4);
    expect(parsed.assignments.map((a) => a.resourceUid).sort()).toEqual([
      1, 2, 3, 4,
    ]);
    expect(
      parsed.warnings.some(
        (w) =>
          /assignment\(s\) reference missing resource/i.test(w) &&
          w.includes("99") &&
          w.includes(String(MSP_UNASSIGNED_RESOURCE_UID))
      )
    ).toBe(true);
  });

  it("synthesizes Unassigned for ResourceUID -65535 when Resources has no entry", () => {
    const xml = `<Project xmlns="http://schemas.microsoft.com/project">
      <Name>Sentinel only</Name>
      <Title>Sentinel only</Title>
      <CalendarUID>1</CalendarUID>
      <Calendars>
        <Calendar><UID>1</UID><Name>Standard</Name><IsBaseCalendar>1</IsBaseCalendar>
          <WeekDays>
            <WeekDay><DayType>2</DayType><DayWorking>1</DayWorking></WeekDay>
          </WeekDays>
        </Calendar>
      </Calendars>
      <Tasks>
        <Task><UID>1</UID><ID>1</ID><Name>Pour slab</Name><OutlineLevel>1</OutlineLevel><WBS>1</WBS>
          <Start>2026-02-02T08:00:00</Start><Finish>2026-02-06T17:00:00</Finish>
        </Task>
        <Task><UID>2</UID><ID>2</ID><Name>Cure</Name><OutlineLevel>1</OutlineLevel><WBS>2</WBS>
          <Start>2026-02-09T08:00:00</Start><Finish>2026-02-13T17:00:00</Finish>
        </Task>
      </Tasks>
      <Resources>
        <Resource><UID>0</UID><ID>0</ID><Name></Name><GUID>A0CB8B7E-2A8C-436D-0000-0000000000FF</GUID>
          <Type>1</Type><IsNull>0</IsNull><Work>PT0H0M0S</Work><AccrueAt>3</AccrueAt>
        </Resource>
      </Resources>
      <Assignments>
        <Assignment><UID>1</UID><TaskUID>1</TaskUID><ResourceUID>-65535</ResourceUID><Units>1</Units></Assignment>
        <Assignment><UID>2</UID><TaskUID>2</TaskUID><ResourceUID>-65535</ResourceUID><Units>0.5</Units></Assignment>
      </Assignments>
    </Project>`;
    const parsed = parseMspProject(xml);
    expect(parsed.resources).toEqual([
      expect.objectContaining({
        uid: MSP_UNASSIGNED_RESOURCE_UID,
        name: "Unassigned",
        type: "work",
      }),
    ]);
    expect(parsed.assignments).toHaveLength(2);
    expect(parsed.assignments.every((a) => a.resourceUid === MSP_UNASSIGNED_RESOURCE_UID)).toBe(
      true
    );
    expect(parsed.assignments.map((a) => a.units)).toEqual([1, 0.5]);
    expect(
      parsed.warnings.some(
        (w) =>
          /unassigned resource/i.test(w) &&
          w.includes(String(MSP_UNASSIGNED_RESOURCE_UID)) &&
          /Unassigned/.test(w)
      )
    ).toBe(true);
    expect(
      parsed.warnings.some((w) => /missing resource UID/i.test(w))
    ).toBe(false);
    // UID 0 stub must not inflate resource.* unsupported appendix
    expect(parsed.unsupported.filter((u) => u.area === "resource")).toEqual([]);
  });

  it("keeps ResourceUID -65535 when a Resources table entry exists (incl. IsNull)", () => {
    const xml = `<Project xmlns="http://schemas.microsoft.com/project">
      <Name>Sentinel row</Name>
      <Title>Sentinel row</Title>
      <CalendarUID>1</CalendarUID>
      <Calendars>
        <Calendar><UID>1</UID><Name>Standard</Name><IsBaseCalendar>1</IsBaseCalendar>
          <WeekDays>
            <WeekDay><DayType>2</DayType><DayWorking>1</DayWorking></WeekDay>
          </WeekDays>
        </Calendar>
      </Calendars>
      <Tasks>
        <Task><UID>1</UID><ID>1</ID><Name>Formwork</Name><OutlineLevel>1</OutlineLevel><WBS>1</WBS>
          <Start>2026-02-02T08:00:00</Start><Finish>2026-02-06T17:00:00</Finish>
        </Task>
      </Tasks>
      <Resources>
        <Resource><UID>0</UID><Name></Name></Resource>
        <Resource><UID>-65535</UID><ID>0</ID><Name></Name><IsNull>1</IsNull><Type>1</Type></Resource>
        <Resource><UID>5</UID><Name>Crane</Name><Type>1</Type></Resource>
      </Resources>
      <Assignments>
        <Assignment><UID>1</UID><TaskUID>1</TaskUID><ResourceUID>-65535</ResourceUID><Units>1</Units></Assignment>
        <Assignment><UID>2</UID><TaskUID>1</TaskUID><ResourceUID>5</ResourceUID><Units>0.25</Units></Assignment>
      </Assignments>
    </Project>`;
    const parsed = parseMspProject(xml);
    expect(parsed.resources.map((r) => ({ uid: r.uid, name: r.name }))).toEqual([
      { uid: MSP_UNASSIGNED_RESOURCE_UID, name: "Unassigned" },
      { uid: 5, name: "Crane" },
    ]);
    expect(parsed.assignments).toHaveLength(2);
    expect(
      parsed.assignments.find((a) => a.resourceUid === MSP_UNASSIGNED_RESOURCE_UID)?.units
    ).toBe(1);
    expect(parsed.assignments.find((a) => a.resourceUid === 5)?.units).toBe(0.25);
    expect(
      parsed.warnings.some((w) => /unassigned resource/i.test(w) && /1 assignment/i.test(w))
    ).toBe(true);
  });

  it("lists truncation at the task cap as unsupported", () => {
    // The default cap is 50,000 (PM_TU_IMPORT_MAX_TASKS); a small cap tests the same path.
    expect(MAX_IMPORT_TASKS).toBe(50_000);
    const cap = 25;
    const tasks = Array.from({ length: cap + 2 }, (_, i) => {
      const n = i + 1;
      return `<Task><UID>${n}</UID><ID>${n}</ID><Name>T${n}</Name><OutlineLevel>1</OutlineLevel></Task>`;
    }).join("");
    const parsed = parseMspProject(
      `<Project><Name>Cap</Name><Tasks>${tasks}</Tasks></Project>`,
      { maxTasks: cap }
    );
    expect(parsed.tasks).toHaveLength(cap);
    expect(parsed.unsupported.some((u) => u.field === "truncated")).toBe(true);
    expect(parsed.warnings.some((w) => w.includes(String(cap)))).toBe(true);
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
