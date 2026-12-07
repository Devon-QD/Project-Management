import { maxImportTasks } from "@/modules/schedule/import/limits";
import type { DependencyType } from "@/modules/tasks/store";
import {
  P6_FIELD_MAP,
  type CanonicalSchedule,
  type CanonicalTask,
  type UnsupportedField,
} from "@/modules/schedule/import/types";
import { blocks, childTagNames, num, stripXmlNs, tag, toIsoDate } from "@/modules/schedule/import/xml-util";

const REL_TYPE: Record<string, DependencyType> = {
  "Finish to Start": "FS",
  FS: "FS",
  PR_FS: "FS",
  "Start to Start": "SS",
  SS: "SS",
  PR_SS: "SS",
  "Finish to Finish": "FF",
  FF: "FF",
  PR_FF: "FF",
  "Start to Finish": "SF",
  SF: "SF",
  PR_SF: "SF",
};

function bump(
  list: UnsupportedField[],
  area: UnsupportedField["area"],
  field: string,
  sample: string | null
) {
  const row = list.find((u) => u.area === area && u.field === field);
  if (row) {
    row.count += 1;
    if (!row.sample && sample) row.sample = sample.slice(0, 80);
    return;
  }
  list.push({ area, field, count: 1, sample: sample ? sample.slice(0, 80) : null });
}

export function detectP6Xml(text: string) {
  const t = stripXmlNs(text);
  if (/<APIBusinessObjects[\s>]/.test(t)) return true;
  return /<Activity[\s>]/.test(t) && !/<Task[\s>]/.test(t);
}

/** Cheap P6 XML mapper (Activity / WBS / Relationship / Calendar). Separate from MSP XML. */
function p6XmlPercent(raw: string | null): number {
  const n = num(raw);
  const pct = n <= 1 ? n * 100 : n;
  return Math.min(100, Math.max(0, Math.round(pct)));
}

export function parseP6Xml(text: string): CanonicalSchedule {
  const xml = stripXmlNs(text);
  const warnings: string[] = [];
  const unsupported: UnsupportedField[] = [];
  const name =
    tag(xml, "Name") ??
    tag(blocks(xml, "Project")[0] ?? "", "Name") ??
    "P6 XML import";

  const projectDataDate = (tag(blocks(xml, "Project")[0] ?? "", "DataDate") ?? "").slice(0, 10);
  const dataDate = /^\d{4}-\d{2}-\d{2}$/.test(projectDataDate) ? projectDataDate : null;

  const wbsBlocks = [...blocks(xml, "WBS"), ...blocks(xml, "WBSElement")];
  const wbsName = new Map<string, { name: string; parent: string; code: string }>();
  for (const b of wbsBlocks) {
    const id = tag(b, "ObjectId") ?? tag(b, "ObjectID") ?? "";
    if (!id) continue;
    wbsName.set(id, {
      name: tag(b, "Name") ?? tag(b, "Code") ?? id,
      parent: tag(b, "ParentObjectId") ?? tag(b, "ParentObjectID") ?? "",
      code: tag(b, "Code") ?? tag(b, "Id") ?? "",
    });
  }

  const calendars = blocks(xml, "Calendar").map((b, i) => {
    for (const n of childTagNames(b)) {
      if (!["Calendar", "ObjectId", "ObjectID", "Name", "IsDefault"].includes(n)) {
        bump(unsupported, "calendar", n, tag(b, n));
      }
    }
    return {
      uid: num(tag(b, "ObjectId") ?? tag(b, "ObjectID"), i + 1),
      name: tag(b, "Name") ?? `Calendar ${i + 1}`,
      isBase: tag(b, "IsDefault") === "true" || tag(b, "IsDefault") === "1",
      hoursPerDay: 8,
      weekdays: [false, true, true, true, true, true, false],
      exceptions: [] as { date: string; name: string; working: boolean }[],
    };
  });

  const activities = blocks(xml, "Activity");
  const tasks: CanonicalTask[] = [];
  let truncated = 0;
  const byObjectId = new Map<string, CanonicalTask>();

  for (const b of activities) {
    if (tasks.length >= maxImportTasks()) {
      truncated += 1;
      continue;
    }
    const objectId = tag(b, "ObjectId") ?? tag(b, "ObjectID") ?? "";
    const uid = num(objectId, tasks.length + 1);
    const wbsId = tag(b, "WBSObjectId") ?? tag(b, "WBSObjectID") ?? "";
    const wbs = wbsName.get(wbsId);
    const t: CanonicalTask = {
      uid,
      id: uid,
      name: (tag(b, "Name") ?? tag(b, "Id") ?? `Activity ${uid}`).slice(0, 200),
      notes: tag(b, "Id") ?? "",
      wbs: wbs?.code || tag(b, "Id") || "",
      outlineLevel: wbs ? 2 : 1,
      start: toIsoDate(tag(b, "StartDate") ?? tag(b, "PlannedStartDate")),
      finish: toIsoDate(tag(b, "FinishDate") ?? tag(b, "PlannedFinishDate")),
      // P6 XML stores percent as a fraction (0.75), XER as a number (75).
      percent: p6XmlPercent(tag(b, "PercentComplete") ?? tag(b, "PhysicalPercentComplete")),
      priority: "medium",
      milestone: /mile/i.test(tag(b, "Type") ?? ""),
      summary: false,
      calendarUid: tag(b, "CalendarObjectId") ? num(tag(b, "CalendarObjectId")) : null,
      predecessors: [],
      baselineStart: toIsoDate(tag(b, "PlannedStartDate")),
      baselineFinish: toIsoDate(tag(b, "PlannedFinishDate")),
      constraintType: null,
      constraintDate: toIsoDate(tag(b, "PrimaryConstraintDate")),
      cost: null,
      customFields: { p6_object_id: objectId },
    };
    const cstr = tag(b, "PrimaryConstraintType");
    if (cstr) {
      const map: Record<string, number> = {
        "Start On": 2,
        "Finish On": 3,
        "Start On or After": 4,
        "Start On or Before": 5,
        "Finish On or After": 6,
        "Finish On or Before": 7,
        "As Late As Possible": 1,
      };
      t.constraintType = map[cstr] ?? null;
      if (t.constraintType == null) bump(unsupported, "task", "PrimaryConstraintType", cstr);
    }
    tasks.push(t);
    if (objectId) byObjectId.set(objectId, t);
    for (const n of childTagNames(b)) {
      if (
        [
          "Activity",
          "ObjectId",
          "ObjectID",
          "Id",
          "Name",
          "StartDate",
          "FinishDate",
          "PlannedStartDate",
          "PlannedFinishDate",
          "PercentComplete",
          "PhysicalPercentComplete",
          "WBSObjectId",
          "WBSObjectID",
          "CalendarObjectId",
          "Type",
          "PrimaryConstraintType",
          "PrimaryConstraintDate",
        ].includes(n)
      )
        continue;
      bump(unsupported, "task", n, tag(b, n));
    }
  }

  if (truncated) {
    warnings.push(`Stopped at ${maxImportTasks()} tasks.`);
    bump(
      unsupported,
      "task",
      "truncated",
      `${truncated} activities beyond the ${maxImportTasks()} cap were not imported`
    );
  }

  for (const b of [...blocks(xml, "Relationship"), ...blocks(xml, "ActivityRelationship")]) {
    const predId = tag(b, "PredecessorActivityObjectId") ?? tag(b, "PredecessorObjectId") ?? "";
    const succId = tag(b, "SuccessorActivityObjectId") ?? tag(b, "SuccessorObjectId") ?? "";
    const pred = byObjectId.get(predId);
    const succ = byObjectId.get(succId);
    const type = REL_TYPE[tag(b, "Type") ?? "FS"] ?? "FS";
    const lagHrs = num(tag(b, "Lag"));
    if (!pred || !succ) {
      bump(unsupported, "task", "external_predecessor", predId || succId);
      continue;
    }
    succ.predecessors.push({
      uid: pred.uid,
      type,
      lagDays: Math.round(lagHrs / 8),
    });
  }

  if (!tasks.length) warnings.push("No <Activity> rows found in the P6 XML.");
  bump(unsupported, "project", "P6 XML remaining quirks", "roles, UDF, expenses, resource curves, remaining/actuals");

  return {
    format: "p6_xml",
    name,
    minutesPerDay: 480,
    projectCalendarUid: calendars.find((c) => c.isBase)?.uid ?? calendars[0]?.uid ?? null,
    tasks,
    calendars,
    resources: [],
    assignments: [],
    mapping: P6_FIELD_MAP,
    unsupported: unsupported.sort((a, b) => b.count - a.count || a.field.localeCompare(b.field)),
    recomputed: [
      {
        field: "Float / critical",
        reason: "CPM is recalculated in EdgeProjects.",
      },
    ],
    warnings,
    // P6's data date (1.49.0): what the update's progress is measured to.
    ...(dataDate ? { statusDate: dataDate } : {}),
  };
}
