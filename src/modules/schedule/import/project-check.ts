/**
 * Will Microsoft Project open this XML cleanly? (1.34)
 *
 * `validateMspdi` (mspdi-schema.ts) checks the file against Microsoft's
 * schema: element names, order, repeats and value formats. Project asks
 * more of a file than its schema does. This module checks those rules:
 * the ones that make Project refuse a file, or quietly change it, on open.
 *
 * - errors: Project refuses the file, drops data, or schedules it
 *   differently (outline gaps, circular links, links between a summary and
 *   its own subtask, dates outside 1984–2149, missing calendars…);
 * - warnings: Project opens it but changes something (long names, resource
 *   names with brackets, the same link twice…).
 *
 * The rules come from Project's documented limits and its own error
 * messages; the check needs no copy of Project. It reads the XML that
 * `exportMspXml` writes (and any MSPDI file), not the database, so the
 * export action can run it on exactly what is downloaded.
 */
import { decodeXml, stripXmlNs } from "@/modules/schedule/import/xml-util";
import type { MspdiSchema } from "@/modules/schedule/import/mspdi-schema";
import { validateMspdi } from "@/modules/schedule/import/mspdi-schema";

export type ProjectCheckProblem = {
  level: "error" | "warning";
  code: string;
  message: string;
  /** Task UID the problem is on, when there is one. */
  uid?: number;
};

export type ProjectCheck = {
  /** No errors (warnings allowed). */
  ok: boolean;
  errors: number;
  warnings: number;
  /** Problems in file order; at most `limit` of them (counts are complete). */
  problems: ProjectCheckProblem[];
  tasks: number;
  links: number;
  calendars: number;
  resources: number;
  assignments: number;
  /** Whether the schema check ran (it needs MPXJ's jar). */
  schemaChecked: boolean;
};

/** Project stores dates from 1 Jan 1984 to 31 Dec 2149. */
export const PROJECT_FIRST_DAY = "1984-01-01";
export const PROJECT_LAST_DAY = "2149-12-31";
/** Project's Name field holds 255 characters. */
export const PROJECT_NAME_MAX = 255;
/** Unassigned assignments use this resource UID in MSPDI. */
const UNASSIGNED = -65535;

const RE_CACHE = new Map<string, RegExp>();
function pick(block: string, name: string): string | null {
  let re = RE_CACHE.get(name);
  if (!re) {
    re = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`);
    RE_CACHE.set(name, re);
  }
  const m = re.exec(block);
  return m ? decodeXml(m[1]!.trim()) : null;
}

const ALL_CACHE = new Map<string, RegExp>();
function each(xml: string, name: string): string[] {
  let re = ALL_CACHE.get(name);
  if (!re) {
    re = new RegExp(`<${name}(?:\\s[^>]*)?>[\\s\\S]*?</${name}>`, "g");
    ALL_CACHE.set(name, re);
  }
  re.lastIndex = 0;
  return xml.match(re) ?? [];
}

/** The part of an element before its first child list (its own fields). */
function own(block: string, children: string[]) {
  let end = block.length;
  for (const c of children) {
    const at = block.indexOf(`<${c}>`);
    if (at > 0 && at < end) end = at;
  }
  return block.slice(0, end);
}

/** The text inside the first `<name>…</name>`, raw (for sections). */
function section(xml: string, name: string) {
  const open = xml.indexOf(`<${name}>`);
  if (open < 0) return "";
  const close = xml.indexOf(`</${name}>`, open);
  return close < 0 ? "" : xml.slice(open + name.length + 2, close);
}

const int = (v: string | null) => (v != null && /^[+-]?\d+$/.test(v) ? Number(v) : null);
const day = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
const on = (v: string | null) => v === "1" || v === "true";

type TaskRow = {
  uid: number;
  name: string;
  level: number;
  summary: boolean;
  start: string | null;
  finish: string | null;
  preds: { uid: number; type: number | null }[];
};

export function checkForProject(
  rawXml: string,
  opts: { schema?: MspdiSchema | null; limit?: number } = {}
): ProjectCheck {
  const limit = opts.limit ?? 200;
  const problems: ProjectCheckProblem[] = [];
  let errors = 0;
  let warnings = 0;
  const add = (p: ProjectCheckProblem) => {
    if (p.level === "error") errors++;
    else warnings++;
    if (problems.length < limit) problems.push(p);
  };

  if (opts.schema) {
    for (const s of validateMspdi(rawXml, opts.schema)) {
      add({ level: "error", code: "schema", message: `Line ${s.line}, ${s.path}: ${s.message}.` });
    }
  }

  const xml = stripXmlNs(rawXml);
  const head = own(xml.slice(xml.indexOf("<Project")), [
    "ExtendedAttributes",
    "Calendars",
    "Tasks",
    "Resources",
    "Assignments",
  ]);

  // ------------------------------------------------------------ calendars
  const calendarUids = new Set<number>();
  const calendarBase = new Map<number, boolean>();
  const calendarBlocks = each(section(xml, "Calendars"), "Calendar");
  for (const block of calendarBlocks) {
    const me = own(block, ["WeekDays", "Exceptions", "WorkWeeks"]);
    const uid = int(pick(me, "UID"));
    const name = pick(me, "Name") ?? "";
    if (uid == null) continue;
    if (calendarUids.has(uid)) {
      add({ level: "error", code: "calendar-uid", message: `Two calendars have UID ${uid}; Project keeps one of them.` });
    }
    calendarUids.add(uid);
    calendarBase.set(uid, on(pick(me, "IsBaseCalendar")));
    const base = int(pick(me, "BaseCalendarUID"));
    if (!on(pick(me, "IsBaseCalendar")) && base == null) {
      add({
        level: "error",
        code: "calendar-orphan",
        message: `Calendar “${name}” is not a base calendar and names no base calendar; Project only keeps such calendars as a resource's own.`,
      });
    }
    for (const wd of each(block, "WeekDay")) {
      const type = int(pick(wd, "DayType"));
      if (type == null || type < 0 || type > 7) {
        add({ level: "error", code: "calendar-day", message: `Calendar “${name}” has a weekday of type ${type ?? "?"}; Project knows 0–7.` });
      }
    }
  }
  for (const block of calendarBlocks) {
    const me = own(block, ["WeekDays", "Exceptions", "WorkWeeks"]);
    const base = int(pick(me, "BaseCalendarUID"));
    if (base != null && base !== -1 && !calendarUids.has(base)) {
      add({
        level: "error",
        code: "calendar-ref",
        message: `Calendar “${pick(me, "Name") ?? ""}” is based on calendar ${base}, which is not in the file.`,
      });
    }
  }
  const projectCal = int(pick(head, "CalendarUID"));
  if (projectCal != null && !calendarUids.has(projectCal)) {
    add({
      level: "error",
      code: "project-calendar",
      message: `The project's calendar is UID ${projectCal}, which is not in the file; Project falls back to Standard and moves dates.`,
    });
  } else if (projectCal != null && calendarBase.get(projectCal) === false) {
    add({
      level: "error",
      code: "project-calendar",
      message: `The project's calendar (UID ${projectCal}) is not a base calendar; Project needs a base calendar here.`,
    });
  }

  // ------------------------------------------------------------ custom fields
  const declaredFields = new Set(
    each(section(xml, "ExtendedAttributes"), "ExtendedAttribute")
      .map((b) => pick(b, "FieldID"))
      .filter((v): v is string => !!v)
  );

  // ------------------------------------------------------------ tasks
  const tasks: TaskRow[] = [];
  const taskByUid = new Map<number, TaskRow>();
  let prevLevel = 0;
  let links = 0;
  for (const block of each(section(xml, "Tasks"), "Task")) {
    const me = own(block, ["PredecessorLink", "ExtendedAttribute", "Baseline", "OutlineCode", "TimephasedData"]);
    const uid = int(pick(me, "UID"));
    if (uid == null) {
      add({ level: "error", code: "task-uid", message: "A task has no UID." });
      continue;
    }
    if (on(pick(me, "IsNull"))) continue; // a blank row
    const name = pick(me, "Name") ?? "";
    const label = name ? `“${name.slice(0, 60)}”` : `Task ${uid}`;
    if (taskByUid.has(uid)) {
      add({ level: "error", code: "task-uid", uid, message: `Two tasks have UID ${uid}; Project keeps one of them.` });
    }
    const level = int(pick(me, "OutlineLevel")) ?? (uid === 0 ? 0 : 1);
    if (uid !== 0) {
      if (level < 1) {
        add({ level: "error", code: "outline", uid, message: `${label} is at outline level ${level}; tasks start at level 1.` });
      } else if (level > prevLevel + 1) {
        add({
          level: "error",
          code: "outline",
          uid,
          message: `${label} jumps from outline level ${prevLevel} to ${level}; Project needs each level under the one before it.`,
        });
      }
      prevLevel = level;
    }
    if (name.length > PROJECT_NAME_MAX) {
      add({
        level: "warning",
        code: "name-length",
        uid,
        message: `${label} has a ${name.length}-character name; Project's Name field holds ${PROJECT_NAME_MAX}.`,
      });
    }

    const dates: [string, string | null][] = [
      ["start", pick(me, "Start")],
      ["finish", pick(me, "Finish")],
      ["constraint date", pick(me, "ConstraintDate")],
      ["deadline", pick(me, "Deadline")],
      ["actual start", pick(me, "ActualStart")],
      ["actual finish", pick(me, "ActualFinish")],
    ];
    for (const b of each(block, "Baseline")) {
      dates.push(["baseline start", pick(b, "Start")], ["baseline finish", pick(b, "Finish")]);
      const n = int(pick(b, "Number"));
      if (n != null && (n < 0 || n > 10)) {
        add({ level: "error", code: "baseline", uid, message: `${label} has Baseline ${n}; Project has Baseline (0) and Baselines 1–10.` });
      }
    }
    for (const [what, raw] of dates) {
      const d = day(raw);
      if (d && (d < PROJECT_FIRST_DAY || d > PROJECT_LAST_DAY)) {
        add({
          level: "error",
          code: "date-range",
          uid,
          message: `${label} has a ${what} of ${d}; Project only holds dates from 1984 to 2149.`,
        });
      }
    }
    const start = pick(me, "Start");
    const finish = pick(me, "Finish");
    if (start && finish && finish < start) {
      add({ level: "error", code: "finish-before-start", uid, message: `${label} finishes (${finish}) before it starts (${start}).` });
    }
    const ct = int(pick(me, "ConstraintType"));
    if (ct != null && (ct < 0 || ct > 7)) {
      add({ level: "error", code: "constraint", uid, message: `${label} has constraint type ${ct}; Project knows 0–7.` });
    } else if (ct != null && ct >= 2 && !pick(me, "ConstraintDate")) {
      add({
        level: "warning",
        code: "constraint",
        uid,
        message: `${label} has a date constraint with no date; Project uses the task's own start or finish.`,
      });
    }
    const cal = int(pick(me, "CalendarUID"));
    if (cal != null && cal !== -1) {
      if (!calendarUids.has(cal)) {
        add({ level: "error", code: "task-calendar", uid, message: `${label} uses calendar ${cal}, which is not in the file.` });
      } else if (calendarBase.get(cal) === false) {
        add({
          level: "error",
          code: "task-calendar",
          uid,
          message: `${label} uses a calendar that is not a base calendar; Project only lets tasks use base calendars, so it would schedule the task on the project calendar.`,
        });
      }
    }
    for (const ea of each(block, "ExtendedAttribute")) {
      const id = pick(ea, "FieldID");
      if (id && !declaredFields.has(id)) {
        add({
          level: "warning",
          code: "custom-field",
          uid,
          message: `${label} has a value for custom field ${id}, which the file does not define; Project shows it without its name.`,
        });
      }
    }

    const preds: TaskRow["preds"] = [];
    for (const link of each(block, "PredecessorLink")) {
      const p = int(pick(link, "PredecessorUID"));
      if (p == null) continue;
      links++;
      const type = int(pick(link, "Type"));
      if (type != null && (type < 0 || type > 3)) {
        add({ level: "error", code: "link-type", uid, message: `${label} has a link of type ${type}; Project knows 0–3 (FF, FS, SF, SS).` });
      }
      preds.push({ uid: p, type });
    }
    const row: TaskRow = { uid, name: label, level, summary: on(pick(me, "Summary")), start, finish, preds };
    tasks.push(row);
    taskByUid.set(uid, row);
  }

  // Summary tasks from the outline, as Project builds it (each task's
  // parent is the nearest task above it one level up).
  const parentOf = new Map<number, number>();
  const stack: TaskRow[] = [];
  for (const t of tasks) {
    if (t.uid === 0) continue;
    while (stack.length && stack.at(-1)!.level >= t.level) stack.pop();
    const parent = stack.at(-1);
    if (parent) parentOf.set(t.uid, parent.uid);
    stack.push(t);
  }
  const isAncestor = (a: number, b: number) => {
    for (let p = parentOf.get(b); p != null; p = parentOf.get(p)) if (p === a) return true;
    return false;
  };

  for (const t of tasks) {
    const seen = new Set<number>();
    for (const p of t.preds) {
      const pred = taskByUid.get(p.uid);
      if (!pred) {
        add({ level: "error", code: "link-missing", uid: t.uid, message: `${t.name} follows task ${p.uid}, which is not in the file.` });
        continue;
      }
      if (p.uid === t.uid) {
        add({ level: "error", code: "link-self", uid: t.uid, message: `${t.name} is linked to itself.` });
        continue;
      }
      if (isAncestor(p.uid, t.uid) || isAncestor(t.uid, p.uid)) {
        add({
          level: "error",
          code: "link-summary",
          uid: t.uid,
          message: `${t.name} is linked to ${pred.name}, its own summary or subtask; Project refuses links between a summary task and its subtasks.`,
        });
      }
      if (seen.has(p.uid)) {
        add({
          level: "warning",
          code: "link-twice",
          uid: t.uid,
          message: `${t.name} follows ${pred.name} twice; Project keeps one link.`,
        });
      }
      seen.add(p.uid);
    }
  }

  // Circular links, counting a summary's links as its subtasks' (Project
  // reports "circular relationship" for both).
  const cycle = findCycle(tasks, taskByUid, parentOf);
  if (cycle) {
    add({
      level: "error",
      code: "link-loop",
      uid: cycle[0],
      message: `These tasks are linked in a circle: ${cycle
        .slice(0, 6)
        .map((u) => taskByUid.get(u)?.name ?? `Task ${u}`)
        .join(" → ")}${cycle.length > 6 ? " → …" : ""}. Project refuses circular links.`,
    });
  }

  // ------------------------------------------------------------ resources
  const resourceUids = new Set<number>();
  const resourceBlocks = each(section(xml, "Resources"), "Resource");
  for (const block of resourceBlocks) {
    const me = own(block, ["Baseline", "ExtendedAttribute", "Rates", "AvailabilityPeriods", "TimephasedData", "OutlineCode"]);
    const uid = int(pick(me, "UID"));
    if (uid == null) continue;
    if (resourceUids.has(uid)) {
      add({ level: "error", code: "resource-uid", message: `Two resources have UID ${uid}; Project keeps one of them.` });
    }
    resourceUids.add(uid);
    const name = pick(me, "Name") ?? "";
    if (/[[\],]/.test(name)) {
      add({
        level: "warning",
        code: "resource-name",
        message: `Resource “${name}” has a square bracket or comma in its name; Project doesn't allow these in resource names.`,
      });
    }
    const cal = int(pick(me, "CalendarUID"));
    if (cal != null && cal !== -1 && !calendarUids.has(cal)) {
      add({ level: "error", code: "resource-calendar", message: `Resource “${name}” uses calendar ${cal}, which is not in the file.` });
    }
  }

  // ------------------------------------------------------------ assignments
  const assignmentUids = new Set<number>();
  const assignmentBlocks = each(section(xml, "Assignments"), "Assignment");
  for (const block of assignmentBlocks) {
    const me = own(block, ["Baseline", "ExtendedAttribute", "TimephasedData"]);
    const uid = int(pick(me, "UID"));
    const taskUid = int(pick(me, "TaskUID"));
    const resUid = int(pick(me, "ResourceUID"));
    if (uid != null) {
      if (assignmentUids.has(uid)) {
        add({ level: "error", code: "assignment-uid", message: `Two assignments have UID ${uid}; Project keeps one of them.` });
      }
      assignmentUids.add(uid);
    }
    if (taskUid == null || !taskByUid.has(taskUid)) {
      add({ level: "error", code: "assignment-task", message: `Assignment ${uid ?? "?"} is on task ${taskUid ?? "?"}, which is not in the file.` });
    }
    if (resUid == null || (resUid !== UNASSIGNED && !resourceUids.has(resUid))) {
      add({
        level: "error",
        code: "assignment-resource",
        message: `Assignment ${uid ?? "?"} is for resource ${resUid ?? "?"}, which is not in the file.`,
      });
    }
  }

  return {
    ok: errors === 0,
    errors,
    warnings,
    problems,
    tasks: tasks.filter((t) => t.uid !== 0).length,
    links,
    calendars: calendarUids.size,
    resources: resourceUids.size,
    assignments: assignmentBlocks.length,
    schemaChecked: !!opts.schema,
  };
}

/**
 * One circle of links, as task UIDs, or null. A link to or from a summary
 * also counts for each of its subtasks, as in Project.
 */
function findCycle(
  tasks: TaskRow[],
  byUid: Map<number, TaskRow>,
  parentOf: Map<number, number>
): number[] | null {
  // Edges: predecessor → successor, plus summary → its children and
  // children → summary finish (a summary spans its subtasks).
  const next = new Map<number, number[]>();
  const edge = (a: number, b: number) => {
    const list = next.get(a);
    if (list) list.push(b);
    else next.set(a, [b]);
  };
  const startOf = (u: number) => u * 2;
  const finishOf = (u: number) => u * 2 + 1;
  for (const t of tasks) {
    edge(startOf(t.uid), finishOf(t.uid));
    const parent = parentOf.get(t.uid);
    if (parent != null) {
      edge(startOf(parent), startOf(t.uid));
      edge(finishOf(t.uid), finishOf(parent));
    }
    for (const p of t.preds) {
      if (!byUid.has(p.uid) || p.uid === t.uid) continue;
      // MSPDI types: 0 FF, 1 FS, 2 SF, 3 SS.
      const from = p.type === 1 || p.type == null ? finishOf(p.uid) : p.type === 0 ? finishOf(p.uid) : startOf(p.uid);
      const to = p.type === 0 || p.type === 2 ? finishOf(t.uid) : startOf(t.uid);
      edge(from, to);
    }
  }
  // Iterative DFS with colours.
  const colour = new Map<number, 1 | 2>();
  const via = new Map<number, number>();
  for (const t of tasks) {
    const root = startOf(t.uid);
    if (colour.has(root)) continue;
    const stack: { node: number; i: number }[] = [{ node: root, i: 0 }];
    colour.set(root, 1);
    while (stack.length) {
      const top = stack.at(-1)!;
      const out = next.get(top.node) ?? [];
      if (top.i >= out.length) {
        colour.set(top.node, 2);
        stack.pop();
        continue;
      }
      const n = out[top.i++]!;
      const c = colour.get(n);
      if (c === 1) {
        // Back edge: walk back from top.node to n.
        const path = [top.node];
        for (let x = top.node; x !== n; ) {
          x = via.get(x)!;
          path.push(x);
        }
        const uids: number[] = [];
        for (const node of path.reverse()) {
          const u = Math.floor(node / 2);
          if (uids.at(-1) !== u) uids.push(u);
        }
        return uids;
      }
      if (c === 2) continue;
      colour.set(n, 1);
      via.set(n, top.node);
      stack.push({ node: n, i: 0 });
    }
  }
  return null;
}
