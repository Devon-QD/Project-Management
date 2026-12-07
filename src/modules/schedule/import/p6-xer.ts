import { maxImportTasks } from "@/modules/schedule/import/limits";
import type { DependencyType } from "@/modules/tasks/store";
import {
  P6_FIELD_MAP,
  type CanonicalAssignment,
  type CanonicalCalendar,
  type CanonicalResource,
  type CanonicalSchedule,
  type CanonicalTask,
  type UnsupportedField,
} from "@/modules/schedule/import/types";
import { toIsoDate } from "@/modules/schedule/import/xml-util";

const PRED_TYPE: Record<string, DependencyType> = {
  PR_FS: "FS",
  PR_SS: "SS",
  PR_FF: "FF",
  PR_SF: "SF",
  FS: "FS",
  SS: "SS",
  FF: "FF",
  SF: "SF",
};

const CSTR_TYPE: Record<string, number> = {
  CS_ASAP: 0,
  CS_ALAP: 1,
  CS_MSO: 2,
  CS_MEO: 3,
  CS_MFO: 3,
  CS_SNET: 4,
  CS_SNLT: 5,
  CS_FNET: 6,
  CS_FNLT: 7,
};

const KNOWN_TABLES = new Set([
  "PROJECT",
  "PROJWBS",
  "TASK",
  "TASKPRED",
  "CALENDAR",
  "RSRC",
  "TASKRSRC",
  "SCHEDOPTIONS",
  "ACCOUNT",
]);

type Table = { name: string; fields: string[]; rows: string[][] };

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

export function parseXerTables(text: string): Table[] {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const tables: Table[] = [];
  let current: Table | null = null;
  for (const line of lines) {
    if (line.startsWith("%T")) {
      current = { name: (line.split("\t")[1] ?? "").trim(), fields: [], rows: [] };
      tables.push(current);
    } else if (line.startsWith("%F") && current) {
      current.fields = line.split("\t").slice(1).map((f) => f.trim());
    } else if (line.startsWith("%R") && current) {
      current.rows.push(line.split("\t").slice(1));
    }
  }
  return tables;
}

function objs(table: Table | undefined) {
  if (!table) return [] as Record<string, string>[];
  return table.rows.map((row) => {
    const o: Record<string, string> = {};
    table.fields.forEach((f, i) => {
      o[f] = row[i] ?? "";
    });
    return o;
  });
}

function pick(row: Record<string, string>, names: string[]) {
  for (const n of names) {
    if (row[n] != null && row[n] !== "") return row[n]!;
  }
  return "";
}

function intId(raw: string, fallback: number) {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

const DEFAULT_WEEKDAYS = [false, true, true, true, true, true, false];

/** Real XER mapper: Activity / WBS / relationships / calendars / resources. */
/**
 * P6 "% complete" depends on the activity's percent-complete type:
 * Duration = (target − remaining) / target, Units = actual / target work,
 * Physical = phys_complete_pct. Completed activities are 100.
 */
function xerPercent(row: Record<string, string>): number {
  const clamp = (n: number) => Math.min(100, Math.max(0, Math.round(n)));
  if (/complete/i.test(pick(row, ["status_code"]))) return 100;
  const type = pick(row, ["complete_pct_type"]).toUpperCase();
  const n = (k: string) => Number(pick(row, [k])) || 0;
  if (type === "CP_DRTN") {
    const target = n("target_drtn_hr_cnt");
    if (target > 0) return clamp(((target - n("remain_drtn_hr_cnt")) / target) * 100);
  }
  if (type === "CP_UNITS") {
    const target = n("target_work_qty") || n("target_equip_qty");
    const actual = n("act_work_qty") + n("act_ot_work_qty") || n("act_equip_qty");
    if (target > 0) return clamp((actual / target) * 100);
  }
  return clamp(Number(pick(row, ["phys_complete_pct", "complete_pct"])) || 0);
}

export function parseP6Xer(text: string): CanonicalSchedule {
  const warnings: string[] = [];
  const unsupported: UnsupportedField[] = [];
  if (!/^ERMHDR\b/m.test(text) && !/%T\tTASK/m.test(text) && !/%T\tPROJWBS/m.test(text)) {
    return {
      format: "p6_xer",
      name: "",
      minutesPerDay: 480,
      projectCalendarUid: null,
      tasks: [],
      calendars: [],
      resources: [],
      assignments: [],
      mapping: P6_FIELD_MAP,
      unsupported,
      recomputed: [],
      warnings: ["Not a Primavera XER file (missing ERMHDR / TASK tables)."],
    };
  }

  const tables = parseXerTables(text);
  for (const t of tables) {
    if (!KNOWN_TABLES.has(t.name)) {
      bump(unsupported, "project", `xer_table:${t.name}`, `${t.rows.length} rows`);
    }
  }

  const byName = new Map(tables.map((t) => [t.name, t]));
  const projects = objs(byName.get("PROJECT"));
  const name =
    pick(projects[0] ?? {}, ["proj_short_name", "proj_name", "proj_id"]) || "P6 import";
  const hoursPerDay = Number(pick(projects[0] ?? {}, ["day_hr_cnt"])) || 8;
  const dataDate = toIsoDate(pick(projects[0] ?? {}, ["last_recalc_date"])) ?? null;

  const calendars: CanonicalCalendar[] = objs(byName.get("CALENDAR")).map((row, i) => {
    const uid = intId(pick(row, ["clndr_id"]), i + 1);
    if (pick(row, ["clndr_data"])) {
      bump(unsupported, "calendar", "clndr_data", pick(row, ["clndr_name"]));
    }
    return {
      uid,
      name: pick(row, ["clndr_name"]) || `Calendar ${uid}`,
      isBase: pick(row, ["default_flag", "clndr_type"]).toUpperCase().startsWith("Y") ||
        pick(row, ["default_flag"]) === "1",
      hoursPerDay,
      weekdays: DEFAULT_WEEKDAYS.slice(),
      exceptions: [],
    };
  });
  if (!calendars.length) {
    calendars.push({
      uid: 1,
      name: "Standard",
      isBase: true,
      hoursPerDay,
      weekdays: DEFAULT_WEEKDAYS.slice(),
      exceptions: [],
    });
    warnings.push("No CALENDAR table — using Mon–Fri Standard. Weekday bitmap in clndr_data is not imported.");
  }

  const defaultCal =
    calendars.find((c) => c.isBase)?.uid ?? calendars[0]?.uid ?? null;

  const wbsRows = objs(byName.get("PROJWBS"));
  const wbsById = new Map(wbsRows.map((r) => [pick(r, ["wbs_id"]), r]));
  function wbsDepth(id: string, seen = new Set<string>()): number {
    if (!id || seen.has(id)) return 0;
    seen.add(id);
    const row = wbsById.get(id);
    if (!row) return 0;
    const parent = pick(row, ["parent_wbs_id"]);
    if (!parent || parent === id) return 1;
    return 1 + wbsDepth(parent, seen);
  }
  function wbsCode(id: string): string {
    const row = wbsById.get(id);
    if (!row) return "";
    return pick(row, ["wbs_short_name", "wbs_name", "wbs_id"]);
  }

  const tasks: CanonicalTask[] = [];
  const usedUids = new Set<number>();

  for (const row of wbsRows) {
    if (pick(row, ["proj_node_flag"]).toUpperCase() === "Y") continue;
    const wbsId = pick(row, ["wbs_id"]);
    const uid = intId(wbsId, tasks.length + 1);
    if (usedUids.has(uid)) continue;
    usedUids.add(uid);
    const parent = pick(row, ["parent_wbs_id"]);
    const parentIsRoot = !parent || pick(wbsById.get(parent) ?? {}, ["proj_node_flag"]).toUpperCase() === "Y";
    tasks.push({
      uid,
      id: uid,
      name: (pick(row, ["wbs_name", "wbs_short_name"]) || `WBS ${uid}`).slice(0, 200),
      notes: "",
      wbs: wbsCode(wbsId),
      outlineLevel: parentIsRoot ? 1 : wbsDepth(wbsId),
      start: null,
      finish: null,
      percent: 0,
      priority: "medium",
      milestone: false,
      summary: true,
      calendarUid: defaultCal,
      predecessors: [],
      baselineStart: null,
      baselineFinish: null,
      constraintType: null,
      constraintDate: null,
      cost: null,
      customFields: { p6_wbs_id: wbsId },
    });
    if (tasks.length >= maxImportTasks()) break;
  }

  const activityRows = objs(byName.get("TASK"));
  let truncated = 0;
  for (const row of activityRows) {
    if (tasks.length >= maxImportTasks()) {
      truncated += 1;
      continue;
    }
    const taskId = pick(row, ["task_id"]);
    const uid = intId(taskId, tasks.length + 1000);
    if (usedUids.has(uid)) {
      bump(unsupported, "task", "duplicate_task_id", taskId);
      continue;
    }
    usedUids.add(uid);
    const wbsId = pick(row, ["wbs_id"]);
    const parentWbs = wbsById.get(wbsId);
    const parentIsRoot =
      !wbsId || pick(parentWbs ?? {}, ["proj_node_flag"]).toUpperCase() === "Y";
    const cstr = pick(row, ["cstr_type", "cstr_type1"]);
    const cstrN = cstr ? CSTR_TYPE[cstr.toUpperCase()] : undefined;
    if (cstr && cstrN == null) bump(unsupported, "task", "cstr_type", cstr);
    const taskType = pick(row, ["task_type"]);
    if (taskType && !/^TT_(Task|Mile|WBS|LOE|Rsrc|FinMile)/i.test(taskType)) {
      bump(unsupported, "task", "task_type", taskType);
    }
    const pct = xerPercent(row);
    const cal = pick(row, ["clndr_id"]);
    tasks.push({
      uid,
      id: uid,
      name: (pick(row, ["task_name", "task_code"]) || `Activity ${uid}`).slice(0, 200),
      notes: pick(row, ["task_code"]),
      wbs: pick(row, ["task_code"]) || wbsCode(wbsId),
      outlineLevel: parentIsRoot ? 1 : wbsDepth(wbsId) + 1,
      // Current dates like P6's Gantt: actual → remaining → early → planned.
      // (Planned-first showed progressed activities at their original dates.)
      start: toIsoDate(
        pick(row, ["act_start_date", "restart_date", "early_start_date", "target_start_date"])
      ),
      finish: toIsoDate(
        pick(row, ["act_end_date", "reend_date", "early_end_date", "target_end_date"])
      ),
      percent: pct,
      priority: "medium",
      milestone: /mile/i.test(taskType),
      summary: /wbs/i.test(taskType),
      calendarUid: cal ? intId(cal, 0) || defaultCal : defaultCal,
      predecessors: [],
      baselineStart: toIsoDate(pick(row, ["target_start_date"])),
      baselineFinish: toIsoDate(pick(row, ["target_end_date"])),
      constraintType: cstrN ?? null,
      constraintDate: toIsoDate(pick(row, ["cstr_date", "cstr_date1"])),
      cost: null,
      customFields: { p6_task_id: taskId, p6_wbs_id: wbsId },
    });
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

  const taskByP6 = new Map<string, CanonicalTask>();
  for (const t of tasks) {
    const id = t.customFields.p6_task_id || t.customFields.p6_wbs_id;
    if (id) taskByP6.set(id, t);
    taskByP6.set(String(t.uid), t);
  }

  for (const row of objs(byName.get("TASKPRED"))) {
    const succ = taskByP6.get(pick(row, ["task_id"]));
    const pred = taskByP6.get(pick(row, ["pred_task_id"]));
    const type = PRED_TYPE[pick(row, ["pred_type"]).toUpperCase()] ?? "FS";
    if (!succ || !pred) {
      bump(unsupported, "task", "external_predecessor", pick(row, ["pred_task_id"]));
      continue;
    }
    const lagHrs = Number(pick(row, ["lag_hr_cnt"])) || 0;
    const lagDays = Math.round(lagHrs / Math.max(1, hoursPerDay));
    if (lagHrs && lagHrs % hoursPerDay !== 0) {
      bump(unsupported, "task", "lag_fractional_day", String(lagHrs));
    }
    succ.predecessors.push({ uid: pred.uid, type, lagDays });
  }

  const resources: CanonicalResource[] = [];
  const resByP6 = new Map<string, CanonicalResource>();
  for (const row of objs(byName.get("RSRC"))) {
    const id = pick(row, ["rsrc_id"]);
    if (!id) continue;
    const rtype = pick(row, ["rsrc_type"]).toUpperCase();
    const type = rtype.includes("MAT") ? "material" : rtype.includes("EQUIP") || rtype.includes("COST") ? "cost" : "work";
    const res: CanonicalResource = {
      uid: intId(id, resources.length + 1),
      name: (pick(row, ["rsrc_name", "rsrc_short_name"]) || `Resource ${id}`).slice(0, 120),
      type,
      calendarUid: pick(row, ["clndr_id"]) ? intId(pick(row, ["clndr_id"]), 0) : null,
      maxUnits: 1,
      standardRate: null,
    };
    resources.push(res);
    resByP6.set(id, res);
  }

  const assignments: CanonicalAssignment[] = [];
  for (const row of objs(byName.get("TASKRSRC"))) {
    const task = taskByP6.get(pick(row, ["task_id"]));
    const res = resByP6.get(pick(row, ["rsrc_id"]));
    if (!task || !res) continue;
    assignments.push({ taskUid: task.uid, resourceUid: res.uid, units: 1 });
  }

  if (!tasks.length) warnings.push("No TASK / PROJWBS rows found in the XER.");

  bump(unsupported, "project", "P6 remaining quirks", "roles, UDF, expenses, steps, notebooks, resource curves, remaining/actuals");

  return {
    format: "p6_xer",
    name,
    minutesPerDay: hoursPerDay * 60,
    projectCalendarUid: defaultCal,
    tasks,
    calendars,
    resources,
    assignments,
    mapping: P6_FIELD_MAP,
    unsupported: unsupported.sort((a, b) => b.count - a.count || a.field.localeCompare(b.field)),
    recomputed: [
      {
        field: "Float / critical / remaining duration",
        reason: "CPM is recalculated in EdgeProjects; P6 remaining/actuals are not applied.",
      },
    ],
    warnings,
    // P6's data date (1.49.0): what the update's progress is measured to.
    ...(dataDate ? { statusDate: dataDate } : {}),
  };
}

export function sampleP6Xer(stamp = "QA") {
  return `ERMHDR\t8.0\t2026-02-01\tProject\tAdmin\tPrimavera\n%T\tPROJECT\n%F\tproj_id\tproj_short_name\tproj_name\tclndr_id\tday_hr_cnt\n%R\t1\t${stamp}\t${stamp} Programme\t1\t8\n%T\tCALENDAR\n%F\tclndr_id\tdefault_flag\tclndr_name\tclndr_type\tclndr_data\n%R\t1\tY\tStandard\tCA\t(blob)\n%T\tPROJWBS\n%F\twbs_id\tproj_id\twbs_short_name\twbs_name\tparent_wbs_id\tproj_node_flag\n%R\t10\t1\t${stamp}\t${stamp} Programme\t\tY\n%R\t11\t1\tCIV\t${stamp} Civil\t10\tN\n%T\tTASK\n%F\ttask_id\tproj_id\twbs_id\tclndr_id\ttask_code\ttask_name\ttask_type\ttarget_start_date\ttarget_end_date\tphys_complete_pct\tcstr_type\tcstr_date\n%R\t101\t1\t11\t1\tA1010\t${stamp} Mobilise\tTT_Task\t2026-02-02 08:00\t2026-02-06 17:00\t100\t\t\n%R\t102\t1\t11\t1\tA1020\t${stamp} Piling\tTT_Task\t2026-02-09 08:00\t2026-02-20 17:00\t25\tCS_SNET\t2026-02-09 08:00\n%T\tTASKPRED\n%F\ttask_pred_id\ttask_id\tpred_task_id\tpred_type\tlag_hr_cnt\n%R\t1\t102\t101\tPR_FS\t16\n%T\tRSRC\n%F\trsrc_id\trsrc_short_name\trsrc_name\trsrc_type\n%R\t5\tSE\tSite engineer\tRT_Labor\n%T\tTASKRSRC\n%F\ttaskrsrc_id\ttask_id\trsrc_id\n%R\t1\t101\t5\n%T\tUDFVALUE\n%F\tudf_type_id\tfk_id\ttable_name\n%R\t1\t101\tTASK\n%E\n`;
}
