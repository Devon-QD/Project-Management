/**
 * Release I (1.25): part-day dates in Microsoft Project XML. Import keeps
 * the time of day of Start / Finish / actuals and hour lags exactly; export
 * writes real times, hour durations and hour lags. Whole-day tasks export
 * exactly as before, and every export follows the MSPDI schema's order.
 */
import path from "node:path";

import { describe, expect, it } from "vitest";

import { exportMspXml, parseMspProject } from "@/modules/schedule/import/msp-xml";
import { loadMspdiSchema, validateMspdi } from "@/modules/schedule/import/mspdi-schema";

const MSPDI = loadMspdiSchema(path.join(process.cwd(), "vendor/mpxj-convert.jar"));

const FILE = `<?xml version="1.0" encoding="UTF-8"?>
<Project xmlns="http://schemas.microsoft.com/project">
  <Name>Part days</Name>
  <MinutesPerDay>480</MinutesPerDay>
  <Tasks>
    <Task>
      <UID>1</UID><ID>1</ID><Name>Strip forms</Name><OutlineLevel>1</OutlineLevel>
      <Start>2027-03-01T08:00:00</Start><Finish>2027-03-01T12:00:00</Finish>
      <Duration>PT4H0M0S</Duration><Manual>0</Manual>
      <ActualStart>2027-03-01T08:00:00</ActualStart>
    </Task>
    <Task>
      <UID>2</UID><ID>2</ID><Name>Inspect</Name><OutlineLevel>1</OutlineLevel>
      <Start>2027-03-01T16:00:00</Start><Finish>2027-03-02T10:00:00</Finish>
      <Duration>PT3H0M0S</Duration><Manual>0</Manual>
      <PredecessorLink>
        <PredecessorUID>1</PredecessorUID><Type>1</Type>
        <LinkLag>2400</LinkLag><LagFormat>5</LagFormat>
      </PredecessorLink>
    </Task>
    <Task>
      <UID>3</UID><ID>3</ID><Name>Pour</Name><OutlineLevel>1</OutlineLevel>
      <Start>2027-03-03T08:00:00</Start><Finish>2027-03-05T17:00:00</Finish>
      <Duration>PT24H0M0S</Duration><Manual>0</Manual>
      <PredecessorLink>
        <PredecessorUID>2</PredecessorUID><Type>1</Type>
        <LinkLag>9600</LinkLag><LagFormat>7</LagFormat>
      </PredecessorLink>
      <PredecessorLink>
        <PredecessorUID>1</PredecessorUID><Type>1</Type>
        <LinkLag>7200</LinkLag><LagFormat>7</LagFormat>
      </PredecessorLink>
    </Task>
  </Tasks>
</Project>`;

function exportTasks(tasks: Parameters<typeof exportMspXml>[0]["tasks"]) {
  const xml = exportMspXml({
    projectName: "Part days",
    minutesPerDay: 480,
    calendars: [],
    tasks,
    resources: [],
    assignments: [],
  });
  expect(validateMspdi(xml, MSPDI)).toEqual([]);
  return xml;
}

const task = (over: Partial<Parameters<typeof exportMspXml>[0]["tasks"][number]>) => ({
  id: "t1",
  title: "Task",
  description: "",
  start_date: "2027-03-01",
  end_date: "2027-03-01",
  progress: 0,
  priority: "medium" as const,
  parent_id: null,
  outlineLevel: 1,
  milestone: false,
  summary: false,
  dependencies: [],
  baseline_start: null,
  baseline_due: null,
  uid: 1,
  ...over,
});

describe("Project XML part-day dates (1.25)", () => {
  it("reads the time of day of starts, finishes and actuals", () => {
    const parsed = parseMspProject(FILE);
    const [strip, inspect, pour] = parsed.tasks;
    expect(strip).toMatchObject({
      start: "2027-03-01",
      finish: "2027-03-01",
      startTime: "08:00",
      finishTime: "12:00",
      actualStartTime: "08:00",
    });
    expect(inspect).toMatchObject({ start: "2027-03-01", finish: "2027-03-02", startTime: "16:00", finishTime: "10:00" });
    // Whole days carry the day's own edges; apply stores none of those.
    expect(pour).toMatchObject({ startTime: "08:00", finishTime: "17:00" });
  });

  it("keeps hour lags and part-day lags exactly, whole-day lags as days", () => {
    const parsed = parseMspProject(FILE);
    const [, inspect, pour] = parsed.tasks;
    expect(inspect!.predecessors[0]).toMatchObject({ lagHours: 4, lagDays: 1 });
    expect(inspect!.predecessors[0]!.lagApprox).toBeUndefined();
    // 9600 tenths = 960 min = 2 days: a whole-day lag, no hours.
    expect(pour!.predecessors[0]).toMatchObject({ lagDays: 2 });
    expect(pour!.predecessors[0]!.lagHours).toBeUndefined();
    // 7200 tenths = 720 min = 1.5 days: kept as 12 hours.
    expect(pour!.predecessors[1]).toMatchObject({ lagHours: 12 });
  });

  it("writes real times, an hour duration and hour lags, and reads them back", () => {
    const xml = exportTasks([
      task({ uid: 1, start_time: "08:00", end_time: "12:00", duration_hours: 4 }),
      task({
        id: "t2",
        uid: 2,
        title: "Inspect",
        start_time: "13:00",
        end_time: "15:30",
        duration_hours: 2.5,
        dependencies: [{ predUid: 1, type: "FS", lag_days: 0, lag_hours: 1 }],
      }),
    ]);
    expect(xml).toContain("<Start>2027-03-01T13:00:00</Start>");
    expect(xml).toContain("<Finish>2027-03-01T15:30:00</Finish>");
    expect(xml).toContain("<Duration>PT2H30M0S</Duration>");
    expect(xml).toContain("<LinkLag>600</LinkLag>\n          <LagFormat>5</LagFormat>");
    // A one-day task with times is work, not a milestone.
    expect(xml).not.toContain("<Milestone>1</Milestone>");
    const again = parseMspProject(xml);
    expect(again.tasks[1]).toMatchObject({ startTime: "13:00", finishTime: "15:30" });
    expect(again.tasks[1]!.predecessors[0]).toMatchObject({ lagHours: 1 });
  });

  it("writes whole-day tasks and day lags exactly as before", () => {
    const xml = exportTasks([
      task({ uid: 1, end_date: "2027-03-03" }),
      task({
        id: "t2",
        uid: 2,
        start_date: "2027-03-05",
        end_date: "2027-03-08",
        dependencies: [{ predUid: 1, type: "FS", lag_days: 1 }],
      }),
    ]);
    expect(xml).toContain("<Start>2027-03-01T08:00:00</Start>");
    expect(xml).toContain("<Finish>2027-03-03T17:00:00</Finish>");
    expect(xml).toContain("<Duration>PT24H0M0S</Duration>");
    expect(xml).toContain("<LinkLag>4800</LinkLag>\n          <LagFormat>7</LagFormat>");
  });
});
