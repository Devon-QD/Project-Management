import { describe, expect, it } from "vitest";

import { createProjectFromWizard, getProject } from "@/modules/projects/store";
import {
  applyCanonical,
  undoLastImport,
} from "@/modules/schedule/import/apply";
import { spreadAssignment } from "@/lib/schedule/timephased";
import { isWorkingDay } from "@/lib/working-days";
import {
  exportMspXml,
  sampleMspXml,
  parseMspProject,
} from "@/modules/schedule/import/msp-xml";
import { listTaskSegments } from "@/modules/schedule/segments-store";
import {
  listAssignmentDays,
  listAssignments,
  listProjectAssignmentDays,
  listCalendars,
  listResources,
  lastImportBatch,
} from "@/modules/schedule/import/store";
import { listTasks } from "@/modules/tasks/store";

const MON_FRI = [false, true, true, true, true, true, false];

/**
 * One 56-hour task as Project XML: split into Mon 2 – Wed 4 and Tue 10 –
 * Fri 13 March 2026 when `split`, else in one piece Mon 2 – Tue 10.
 */
function splitXml(split: boolean) {
  const segments = split
    ? [
        { start: "2026-03-02", finish: "2026-03-04" },
        { start: "2026-03-10", finish: "2026-03-13" },
      ]
    : null;
  const finish = split ? "2026-03-13" : "2026-03-10";
  const days = spreadAssignment(
    { units: 1, work_hours: 56 },
    { start: "2026-03-02", finish, segments },
    { hoursPerDay: 8 },
    { works: (d) => isWorkingDay(d, { weekdays: MON_FRI, exceptions: [] }) }
  ).days.map((d) => ({ date: d.date, hours: d.hours }));
  return exportMspXml({
    projectName: "Split",
    calendars: [{ uid: 1, name: "Standard", isBase: true, hoursPerDay: 8, weekdays: MON_FRI, exceptions: [] }],
    resources: [{ uid: 1, name: "Sp Fitter", type: "work", standardRate: 50 }],
    tasks: [
      {
        id: "t1",
        uid: 1,
        title: "Sp Fit out",
        description: "",
        wbs: "1",
        start_date: "2026-03-02",
        end_date: finish,
        progress: 0,
        priority: "medium",
        parent_id: null,
        outlineLevel: 1,
        milestone: false,
        summary: false,
        dependencies: [],
        baseline_start: null,
        baseline_due: null,
        work_hours: 56,
        segments,
      },
    ],
    assignments: [
      { taskUid: 1, resourceUid: 1, units: 1, workHours: 56, ...(split ? { splitDays: days } : { days }) },
    ],
  });
}

function project() {
  return createProjectFromWizard({
    org_id: "org-1",
    name: "MSP apply",
    creator: { id: "user-1", name: "Pat" },
  }).project;
}

/** The sample with a <Deadline> on Piling (finishes 20 Feb). */
function sampleWithDeadline(stamp: string, deadline: string) {
  return sampleMspXml(stamp).replace(
    "<ConstraintDate>2026-02-09T08:00:00</ConstraintDate>",
    `<ConstraintDate>2026-02-09T08:00:00</ConstraintDate>\n      <Deadline>${deadline}T17:00:00</Deadline>`
  );
}

describe("MSP XML apply", () => {
  it("imports <Deadline> onto the task, and a match re-import updates or clears it", () => {
    const p = project();
    const parsed = parseMspProject(sampleWithDeadline("Dl", "2026-02-18"));
    expect(parsed.unsupported.some((u) => /deadline/i.test(u.field))).toBe(false);
    applyCanonical({
      org_id: "org-1",
      project_id: p.id,
      filename: "dl.xml",
      actor: { id: "user-1", name: "Pat" },
      parsed,
    });
    const pile = () => listTasks(p.id).find((t) => t.title === "Dl Piling")!;
    expect(pile().deadline).toBe("2026-02-18");
    expect(listTasks(p.id).find((t) => t.title === "Dl Mobilise")!.deadline).toBeNull();

    const match = (xml: string) =>
      applyCanonical({
        org_id: "org-1",
        project_id: p.id,
        filename: "again.xml",
        actor: { id: "user-1", name: "Pat" },
        parsed: parseMspProject(xml),
        mode: "match",
      });
    match(sampleWithDeadline("Dl", "2026-02-27"));
    expect(pile().deadline).toBe("2026-02-27");
    // The file now has no deadline on Piling: Project removed it.
    match(sampleMspXml("Dl"));
    expect(pile().deadline).toBeNull();
  });

  it("creates an editable outline with predecessors, calendar, resource and baseline", () => {
    const p = project();
    const parsed = parseMspProject(sampleMspXml("App"));
    const result = applyCanonical({
      org_id: "org-1",
      project_id: p.id,
      filename: "app.xml",
      actor: { id: "user-1", name: "Pat" },
      parsed,
    });
    expect(result.created).toBe(4);
    const tasks = listTasks(p.id);
    const civil = tasks.find((t) => t.title === "App Civil")!;
    const mob = tasks.find((t) => t.title === "App Mobilise")!;
    const pile = tasks.find((t) => t.title === "App Piling")!;
    expect(mob.parent_id).toBe(civil.id);
    expect(mob.progress).toBe(100);
    expect(mob.status).toBe("done");
    expect(mob.wbs_code).toBe("1.1");
    expect(pile.dependencies[0]?.depends_on_task_id).toBe(mob.id);
    expect(pile.dependencies[0]?.type).toBe("FS");
    expect(pile.constraint_type).toBe("SNET");
    expect(pile.constraint_date).toBe("2026-02-09");
    expect(mob.cost_amount).toBe(12000);
    expect(mob.actual_start).toBe("2026-02-02");
    expect(mob.actual_finish).toBe("2026-02-06");
    expect(result.backup).toBe(true);
    expect(lastImportBatch(p.id)?.unsupported_stash).toMatch(
      /Work|CurrencyCode/
    );
    expect(
      listCalendars(p.id)[0]?.exceptions.some((e) => e.date === "2026-03-30")
    ).toBe(true);
    expect(listResources(p.id).map((r) => r.name)).toEqual(["Site engineer"]);
    expect(mob.assignee_name).toBe("Site engineer");
    expect(lastImportBatch(p.id)?.task_ids).toHaveLength(4);
    expect(getProject(p.id)?.start_date).toBe("2026-02-02");
    expect(getProject(p.id)?.end_date).toBe("2026-02-23");
  });

  it("applies blank-Name resources with fallback names so assignments are not dropped", () => {
    const p = project();
    const xml = `<Project xmlns="http://schemas.microsoft.com/project">
      <Name>Blank apply</Name>
      <Title>Blank apply</Title>
      <CalendarUID>1</CalendarUID>
      <Calendars>
        <Calendar><UID>1</UID><Name>Standard</Name><IsBaseCalendar>1</IsBaseCalendar>
          <WeekDays>
            <WeekDay><DayType>2</DayType><DayWorking>1</DayWorking></WeekDay>
          </WeekDays>
        </Calendar>
      </Calendars>
      <Tasks>
        <Task><UID>1</UID><ID>1</ID><Name>Pour</Name><OutlineLevel>1</OutlineLevel><WBS>1</WBS>
          <Start>2026-02-02T08:00:00</Start><Finish>2026-02-06T17:00:00</Finish>
        </Task>
      </Tasks>
      <Resources>
        <Resource><UID>0</UID><Name></Name></Resource>
        <Resource><UID>7</UID><Name></Name><Initials>CR</Initials><Type>1</Type></Resource>
      </Resources>
      <Assignments>
        <Assignment><UID>1</UID><TaskUID>1</TaskUID><ResourceUID>7</ResourceUID><Units>1</Units></Assignment>
      </Assignments>
    </Project>`;
    const parsed = parseMspProject(xml);
    expect(parsed.resources).toHaveLength(1);
    expect(parsed.resources[0]?.name).toBe("CR");
    expect(parsed.assignments).toHaveLength(1);
    const result = applyCanonical({
      org_id: "org-1",
      project_id: p.id,
      filename: "blank-res.xml",
      actor: { id: "user-1", name: "Pat" },
      parsed,
    });
    expect(result.resources).toBe(1);
    expect(result.assignments).toBe(1);
    expect(listResources(p.id).map((r) => r.name)).toEqual(["CR"]);
    expect(listAssignments(p.id)).toHaveLength(1);
  });

  it("applies MSP unassigned ResourceUID -65535 as Unassigned without inventing a user assignee", () => {
    const p = project();
    const xml = `<Project xmlns="http://schemas.microsoft.com/project">
      <Name>Unassigned apply</Name>
      <Title>Unassigned apply</Title>
      <CalendarUID>1</CalendarUID>
      <Calendars>
        <Calendar><UID>1</UID><Name>Standard</Name><IsBaseCalendar>1</IsBaseCalendar>
          <WeekDays>
            <WeekDay><DayType>2</DayType><DayWorking>1</DayWorking></WeekDay>
          </WeekDays>
        </Calendar>
      </Calendars>
      <Tasks>
        <Task><UID>1</UID><ID>1</ID><Name>Strip forms</Name><OutlineLevel>1</OutlineLevel><WBS>1</WBS>
          <Start>2026-02-02T08:00:00</Start><Finish>2026-02-06T17:00:00</Finish>
        </Task>
      </Tasks>
      <Resources>
        <Resource><UID>0</UID><Name></Name><GUID>A0CB8B7E-2A8C-436D-0000-0000000000FF</GUID></Resource>
      </Resources>
      <Assignments>
        <Assignment><UID>1</UID><TaskUID>1</TaskUID><ResourceUID>-65535</ResourceUID><Units>1</Units></Assignment>
      </Assignments>
    </Project>`;
    const parsed = parseMspProject(xml);
    expect(parsed.resources).toHaveLength(1);
    expect(parsed.resources[0]?.name).toBe("Unassigned");
    expect(parsed.assignments).toHaveLength(1);
    const result = applyCanonical({
      org_id: "org-1",
      project_id: p.id,
      filename: "unassigned.xml",
      actor: { id: "user-1", name: "Pat" },
      parsed,
    });
    expect(result.resources).toBe(1);
    expect(result.assignments).toBe(1);
    expect(listResources(p.id).map((r) => ({ name: r.name, msp_uid: r.msp_uid }))).toEqual([
      { name: "Unassigned", msp_uid: -65535 },
    ]);
    expect(listAssignments(p.id)).toHaveLength(1);
    const task = listTasks(p.id).find((t) => t.title === "Strip forms");
    expect(task?.assignee_id).toBeNull();
    expect(task?.assignee_name).toBeNull();
  });

  it("match by WBS updates in place and does not duplicate", () => {
    const p = project();
    applyCanonical({
      org_id: "org-1",
      project_id: p.id,
      filename: "first.xml",
      actor: { id: "user-1", name: "Pat" },
      parsed: parseMspProject(sampleMspXml("App")),
    });
    const before = listTasks(p.id).length;
    const again = parseMspProject(
      sampleMspXml("App").replace("App Piling", "App Piling v2")
    );
    const result = applyCanonical({
      org_id: "org-1",
      project_id: p.id,
      filename: "second.xml",
      actor: { id: "user-1", name: "Pat" },
      parsed: again,
      mode: "match",
    });
    expect(result.updated).toBeGreaterThan(0);
    expect(result.created).toBe(0);
    expect(listTasks(p.id).length).toBe(before);
    expect(listTasks(p.id).some((t) => t.title === "App Piling v2")).toBe(true);
    expect(listTasks(p.id).filter((t) => t.wbs_code === "1.2")).toHaveLength(1);
  });

  it("replace requires typed confirm, writes a backup, and swaps the programme", () => {
    const p = project();
    applyCanonical({
      org_id: "org-1",
      project_id: p.id,
      filename: "old.xml",
      actor: { id: "user-1", name: "Pat" },
      parsed: parseMspProject(sampleMspXml("Old")),
    });
    expect(() =>
      applyCanonical({
        org_id: "org-1",
        project_id: p.id,
        filename: "new.xml",
        actor: { id: "user-1", name: "Pat" },
        parsed: parseMspProject(sampleMspXml("New")),
        mode: "replace",
        replaceConfirm: "nope",
      })
    ).toThrow(/REPLACE/);
    const result = applyCanonical({
      org_id: "org-1",
      project_id: p.id,
      filename: "new.xml",
      actor: { id: "user-1", name: "Pat" },
      parsed: parseMspProject(sampleMspXml("New")),
      mode: "replace",
      replaceConfirm: "REPLACE",
    });
    expect(result.backup).toBe(true);
    expect(result.replaced).toBeGreaterThan(0);
    expect(listTasks(p.id).some((t) => t.title.startsWith("New "))).toBe(true);
    expect(listTasks(p.id).some((t) => t.title.startsWith("Old "))).toBe(false);
  });

  it("sets project.name from MSP Title on match and replace, not append", () => {
    const p = createProjectFromWizard({
      org_id: "org-1",
      name: "Imported schedule",
      creator: { id: "user-1", name: "Pat" },
    }).project;
    applyCanonical({
      org_id: "org-1",
      project_id: p.id,
      filename: "stub.xml",
      actor: { id: "user-1", name: "Pat" },
      parsed: parseMspProject(sampleMspXml("App")),
      mode: "append",
    });
    expect(getProject(p.id)?.name).toBe("Imported schedule");
    applyCanonical({
      org_id: "org-1",
      project_id: p.id,
      filename: "stub.xml",
      actor: { id: "user-1", name: "Pat" },
      parsed:
        parseMspProject(`<Project xmlns="http://schemas.microsoft.com/project">
        <Name>1Adventure Housing Project Baseline Schedule 20260423.xml</Name>
        <Title>Preliminary Schedule</Title>
        <Tasks>
          <Task><UID>1</UID><ID>1</ID><Name>Adventure Housing Development</Name>
            <OutlineLevel>1</OutlineLevel><WBS>1</WBS>
            <Start>2026-02-02T08:00:00</Start><Finish>2026-02-20T17:00:00</Finish>
          </Task>
        </Tasks>
      </Project>`),
      mode: "match",
    });
    expect(getProject(p.id)?.name).toBe("Adventure Housing Development");
    const p2 = project();
    applyCanonical({
      org_id: "org-1",
      project_id: p2.id,
      filename: "new.xml",
      actor: { id: "user-1", name: "Pat" },
      parsed:
        parseMspProject(`<Project xmlns="http://schemas.microsoft.com/project">
        <Name>Adventure Housing</Name>
        <Title>Preliminary Schedule</Title>
        <Tasks>
          <Task><UID>1</UID><ID>1</ID><Name>Work</Name>
            <OutlineLevel>1</OutlineLevel><WBS>1</WBS>
            <Start>2026-04-23T08:00:00</Start><Finish>2026-04-24T17:00:00</Finish>
          </Task>
        </Tasks>
      </Project>`),
      mode: "replace",
      replaceConfirm: "REPLACE",
    });
    expect(getProject(p2.id)?.name).toBe(
      "Adventure Housing / Preliminary Schedule"
    );
  });

  it("keeps file WBS even when assign outline is on", () => {
    const p = project();
    applyCanonical({
      org_id: "org-1",
      project_id: p.id,
      filename: "adventure.xml",
      actor: { id: "user-1", name: "Pat" },
      parsed: parseMspProject(`<Project xmlns="http://schemas.microsoft.com/project">
        <Name>Adventure Housing Development</Name>
        <Title>Adventure Housing Development</Title>
        <Tasks>
          <Task><UID>1</UID><ID>1</ID><Name>Adventure Housing Development</Name>
            <OutlineLevel>1</OutlineLevel><WBS>1</WBS>
            <Start>2026-04-23T08:00:00</Start><Finish>2027-10-22T17:00:00</Finish>
          </Task>
          <Task><UID>2</UID><ID>2</ID><Name>Contract Award</Name>
            <OutlineLevel>2</OutlineLevel><WBS>1.1</WBS>
            <Start>2026-04-23T08:00:00</Start><Finish>2026-06-30T17:00:00</Finish>
          </Task>
        </Tasks>
      </Project>`),
      assignOutlineNumbers: true,
    });
    const tasks = listTasks(p.id);
    expect(tasks.find((t) => t.title === "Adventure Housing Development")?.wbs_code).toBe("1");
    expect(tasks.find((t) => t.title === "Contract Award")?.wbs_code).toBe("1.1");
    expect(getProject(p.id)?.start_date).toBe("2026-04-23");
    expect(getProject(p.id)?.end_date).toBe("2027-10-22");
  });

  it("assigns outline numbers when the file has no WBS and the option is on", () => {
    const p = project();
    const xml = sampleMspXml("NoWbs").replace(/<WBS>[^<]*<\/WBS>/g, "");
    applyCanonical({
      org_id: "org-1",
      project_id: p.id,
      filename: "nowbs.xml",
      actor: { id: "user-1", name: "Pat" },
      parsed: parseMspProject(xml),
      assignOutlineNumbers: true,
    });
    const tasks = listTasks(p.id);
    expect(tasks.find((t) => t.title === "NoWbs Civil")?.wbs_code).toBe("1");
    expect(tasks.find((t) => t.title === "NoWbs Mobilise")?.wbs_code).toBe("1.1");
    expect(tasks.find((t) => t.title === "NoWbs Piling")?.wbs_code).toBe("1.2");
  });

  it("does not invent WBS on import when assign outline is off", () => {
    const p = project();
    const xml = sampleMspXml("KeepEmpty").replace(/<WBS>[^<]*<\/WBS>/g, "");
    applyCanonical({
      org_id: "org-1",
      project_id: p.id,
      filename: "empty.xml",
      actor: { id: "user-1", name: "Pat" },
      parsed: parseMspProject(xml),
      assignOutlineNumbers: false,
    });
    expect(
      listTasks(p.id).every((t) => !t.wbs_code)
    ).toBe(true);
  });

  it("undoes the last import", () => {
    const p = project();
    applyCanonical({
      org_id: "org-1",
      project_id: p.id,
      filename: "undo.xml",
      actor: { id: "user-1", name: "Pat" },
      parsed: parseMspProject(sampleMspXml("Un")),
    });
    const before = listTasks(p.id).length;
    const undid = undoLastImport(p.id);
    expect(undid.ok).toBe(true);
    expect(listTasks(p.id).length).toBeLessThan(before);
    expect(lastImportBatch(p.id)).toBeNull();
  });

  it("stores a contour and the days typed in Microsoft Project, and undo removes them", () => {
    const p = project();
    const parsed = parseMspProject(sampleMspXml("Tp"));
    expect(parsed.assignments.length).toBeGreaterThan(0);
    const first = parsed.assignments[0]!;
    first.contour = "bell";
    first.days = [{ date: "2026-02-02", hours: 3 }];
    applyCanonical({
      org_id: "org-1",
      project_id: p.id,
      filename: "contour.xml",
      actor: { id: "user-1", name: "Pat" },
      parsed,
    });
    const rows = listAssignments(p.id);
    const shaped = rows.filter((a) => a.contour === "bell");
    expect(shaped).toHaveLength(1);
    expect(rows.filter((a) => a.contour && a.contour !== "flat")).toHaveLength(1);
    expect(listAssignmentDays(shaped[0]!.id)).toMatchObject([{ date: "2026-02-02", hours: 3 }]);
    expect(listProjectAssignmentDays(p.id)).toMatchObject([
      { assignment_id: shaped[0]!.id, org_id: "org-1", project_id: p.id },
    ]);
    expect(undoLastImport(p.id).ok).toBe(true);
    expect(listAssignmentDays(shaped[0]!.id)).toEqual([]);
  });

  it("stores a split task's pieces from the file; a match re-import and its undo follow", () => {
    const p = project();
    const actor = { id: "user-1", name: "Pat" };
    applyCanonical({ org_id: "org-1", project_id: p.id, filename: "split.xml", actor, parsed: parseMspProject(splitXml(true)) });
    const task = () => listTasks(p.id).find((t) => t.title === "Sp Fit out")!;
    const pieces = () => listTaskSegments(task().id).map((x) => [x.start, x.finish]);
    expect(task().end_date).toBe("2026-03-13");
    expect(pieces()).toEqual([
      ["2026-03-02", "2026-03-04"],
      ["2026-03-10", "2026-03-13"],
    ]);

    // The file now shows it in one piece: the pieces go.
    applyCanonical({
      org_id: "org-1",
      project_id: p.id,
      filename: "one-piece.xml",
      actor,
      parsed: parseMspProject(splitXml(false)),
      mode: "match",
    });
    expect(task().end_date).toBe("2026-03-10");
    expect(pieces()).toEqual([]);

    // Undo puts the dates and the pieces back.
    expect(undoLastImport(p.id).ok).toBe(true);
    expect(task().end_date).toBe("2026-03-13");
    expect(pieces()).toEqual([
      ["2026-03-02", "2026-03-04"],
      ["2026-03-10", "2026-03-13"],
    ]);
  });
});
