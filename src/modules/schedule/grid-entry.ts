/**
 * Typing a programme into the Gantt table (1.33): what a cell means.
 *
 * Pure helpers shared by the grid (client) and the batch save (server):
 * durations ("5d", "3h", "2w", "0" = milestone), dates ("2027-02-01",
 * "1 Feb 2027", "1/2/2027" day first), predecessors ("1.2FS+2d, 3SS"; a
 * task is named by the WBS the table shows), a block pasted from Excel or
 * Sheets (tab separated), and the outline moves Indent and Outdent, which
 * keep every row where it is on screen, as in Microsoft Project.
 */

import { elapsedLagDays, elapsedWorkingEstimate, formatLag, parseElapsed } from "@/lib/schedule/part-day";
import type { DependencyType } from "@/modules/tasks/store";

// ------------------------------------------------------------ durations

export type DurationCell =
  | { ok: true; milestone: true }
  | {
      ok: true;
      milestone: false;
      /** What the date-change path takes: "10" (days) or "4h". */
      duration: string;
      days: number;
      /**
       * An elapsed duration (1.36, "5ed", "36eh"): the task goes on the
       * Elapsed calendar, where `duration` is clock time (24 h a day).
       */
      elapsed?: boolean;
    }
  | { ok: false; message: string };

const DURATION_RE =
  /^\s*(\d+(?:[.,]\d+)?)\s*(h|hr|hrs|hour|hours|d|day|days|w|wk|wks|week|weeks|mo|mon|month|months)?\s*\??\s*$/i;

/**
 * A duration typed in a cell. Days are working days on the task's
 * calendar; a week is 5 working days and a month 20, as Project counts
 * them by default. "0" (or "0d") makes a milestone. A trailing "?"
 * (Project's estimated mark) is accepted and dropped.
 */
export function parseDurationCell(raw: string, hoursPerDay = 8): DurationCell {
  const text = (raw ?? "").trim();
  if (!text) return { ok: false, message: "Type a duration, such as 5d, 3h or 2w." };
  if (/^\s*\d+(?:[.,]\d+)?\s*e/i.test(text)) {
    const e = parseElapsed(text.replace(/\?\s*$/, ""));
    if (!e || e.hours < 0) return { ok: false, message: "Write an elapsed duration as 5ed, 36eh or 1ew." };
    if (e.hours === 0) return { ok: true, milestone: true };
    if (e.hours > 36500 * 24) return { ok: false, message: "That duration is longer than a hundred years." };
    const whole = Math.abs(e.hours / 24 - Math.round(e.hours / 24)) < 1e-9;
    return {
      ok: true,
      milestone: false,
      duration: whole ? String(Math.round(e.hours / 24)) : `${trimNum(e.hours)}h`,
      days: e.hours / 24,
      elapsed: true,
    };
  }
  const m = DURATION_RE.exec(text);
  if (!m) return { ok: false, message: "Write a duration as 5d, 3h, 2w or 0 for a milestone." };
  const n = Number(m[1]!.replace(",", "."));
  if (!Number.isFinite(n) || n < 0) return { ok: false, message: "A duration can't be negative." };
  const unit = (m[2] ?? "d").toLowerCase();
  if (n === 0) return { ok: true, milestone: true };
  const hpd = hoursPerDay > 0 ? hoursPerDay : 8;
  if (unit.startsWith("h")) {
    return { ok: true, milestone: false, duration: `${trimNum(n)}h`, days: n / hpd };
  }
  const days = unit.startsWith("w") ? n * 5 : unit.startsWith("mo") ? n * 20 : n;
  if (days > 36500) return { ok: false, message: "That duration is longer than a hundred years." };
  const whole = Math.abs(days - Math.round(days)) < 1e-9;
  return {
    ok: true,
    milestone: false,
    duration: whole ? String(Math.round(days)) : `${trimNum(days * hpd)}h`,
    days,
  };
}

function trimNum(n: number) {
  return String(Math.round(n * 100) / 100);
}

// ------------------------------------------------------------ dates

const MONTH_INDEX: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11,
};

function isoOf(y: number, m0: number, d: number): string | null {
  if (!Number.isInteger(y) || !Number.isInteger(m0) || !Number.isInteger(d)) return null;
  if (y < 1900 || y > 2200 || m0 < 0 || m0 > 11 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m0, d));
  if (dt.getUTCMonth() !== m0 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

function fullYear(y: number) {
  return y < 100 ? 2000 + y : y;
}

/**
 * A date typed in a cell: ISO ("2027-02-01"), the table's own form
 * ("01 Feb 2027", "1 Feb 27", "1-Feb-2027", "Mon 01 Feb 2027"), or
 * numbers day first ("1/2/2027", "1.2.27"), as dates are written in
 * Trinidad and the UK. Null when it is not a date.
 */
export function parseDateCell(raw: string): string | null {
  let text = (raw ?? "").trim();
  if (!text) return null;
  // A weekday in front ("Mon 01 Feb 2027", "Mon 1/2/27") is dropped.
  text = text.replace(/^(mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)[a-z]*\.?,?\s+/i, "");
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(text);
  if (m) return isoOf(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  m = /^(\d{1,2})[\s\-./]+([a-z]{3,9})\.?[\s\-./,]+(\d{2,4})$/i.exec(text);
  if (m) {
    const mon = MONTH_INDEX[m[2]!.slice(0, 4).toLowerCase()] ?? MONTH_INDEX[m[2]!.slice(0, 3).toLowerCase()];
    if (mon === undefined) return null;
    return isoOf(fullYear(Number(m[3])), mon, Number(m[1]));
  }
  m = /^([a-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{2,4})$/i.exec(text);
  if (m) {
    const mon = MONTH_INDEX[m[1]!.slice(0, 4).toLowerCase()] ?? MONTH_INDEX[m[1]!.slice(0, 3).toLowerCase()];
    if (mon === undefined) return null;
    return isoOf(fullYear(Number(m[3])), mon, Number(m[2]));
  }
  m = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})$/.exec(text);
  if (m) return isoOf(fullYear(Number(m[3])), Number(m[2]) - 1, Number(m[1]));
  return null;
}

// ------------------------------------------------------------ predecessors

export type PredecessorSpec = {
  /** The predecessor as the table names it (its WBS). */
  ref: string;
  type: DependencyType;
  /** Working days (rounded for an hour lag). */
  lagDays: number;
  /** Exact working hours when the lag was given in hours (clock hours when elapsed), else null. */
  lagHours: number | null;
  /** "ed"/"eh": an elapsed lag (1.36), `lagHours` in clock hours. Absent = working time. */
  lagUnit?: "ed" | "eh";
};

export type PredecessorCell = { ok: true; links: PredecessorSpec[] } | { ok: false; message: string };

const LINK_RE =
  /^(.+?)\s*(FS|SS|FF|SF)?\s*(?:([+-])\s*(\d+(?:[.,]\d+)?)\s*(h|hr|hrs|hours?|d|days?|w|wks?|weeks?|edays?|ed|ehrs?|ehours?|eh|ewks?|ew|emo)?)?$/i;

/**
 * Predecessors typed in a cell, separated by commas or semicolons: a WBS
 * ("1.2"), then a type (FS when left out), then a lag ("+2d", "-1d", "+4h",
 * "+1w"). Lags in days count working days; hours count working hours.
 * Elapsed lags (1.36: "+3ed", "+12eh", "+1ew") count clock time.
 */
export function parsePredecessorsCell(raw: string, hoursPerDay = 8): PredecessorCell {
  const text = (raw ?? "").trim();
  if (!text) return { ok: true, links: [] };
  const hpd = hoursPerDay > 0 ? hoursPerDay : 8;
  const links: PredecessorSpec[] = [];
  for (const part of text.split(/[,;]+/)) {
    const token = part.trim();
    if (!token) continue;
    const m = LINK_RE.exec(token);
    if (!m) return { ok: false, message: `“${token}” is not a link. Write it as 1.2FS+2d.` };
    const ref = m[1]!.trim().replace(/^#/, "");
    if (!ref || /\s/.test(ref)) return { ok: false, message: `“${token}” is not a link. Write it as 1.2FS+2d.` };
    const type = ((m[2] ?? "FS").toUpperCase() as DependencyType);
    let lagDays = 0;
    let lagHours: number | null = null;
    if (m[3]) {
      const sign = m[3] === "-" ? -1 : 1;
      const n = Number(m[4]!.replace(",", "."));
      const unit = (m[5] ?? "d").toLowerCase();
      if (unit.startsWith("e")) {
        const per = unit.startsWith("eh") ? 1 : unit.startsWith("ew") ? 168 : unit.startsWith("emo") ? 720 : 24;
        lagHours = Math.round(sign * n * per * 100) / 100;
        lagDays = elapsedWorkingEstimate(lagHours);
        if (links.some((l) => l.ref === ref)) {
          return { ok: false, message: `${ref} is listed twice. A task links to another task once.` };
        }
        links.push({ ref, type, lagDays, lagHours, lagUnit: unit.startsWith("eh") ? "eh" : "ed" });
        continue;
      }
      if (unit.startsWith("h")) {
        lagHours = Math.round(sign * n * 100) / 100;
        lagDays = Math.round(lagHours / hpd);
      } else {
        const days = unit.startsWith("w") ? n * 5 : n;
        if (Math.abs(days - Math.round(days)) > 1e-9) {
          lagHours = Math.round(sign * days * hpd * 100) / 100;
          lagDays = Math.round(sign * days);
        } else {
          lagDays = sign * Math.round(days);
        }
      }
    }
    if (links.some((l) => l.ref === ref)) {
      return { ok: false, message: `${ref} is listed twice. A task links to another task once.` };
    }
    links.push({ ref, type, lagDays: lagDays === 0 ? 0 : lagDays, lagHours });
  }
  return { ok: true, links };
}

/** "1.2", "1.2SS", "3FS+2d", "4FF-1d", "5FS+4h": a task's links as the cell shows them. */
export function formatPredecessorsCell(
  deps: readonly { depends_on_task_id: string; type: DependencyType | null; lag_days: number | null; lag_unit?: string | null; lag_hours?: number | null }[],
  wbsOf: (taskId: string) => string | undefined
): string {
  const out: string[] = [];
  for (const d of deps) {
    const ref = wbsOf(d.depends_on_task_id);
    if (!ref) continue;
    const type = d.type ?? "FS";
    if (elapsedLagDays(d) != null) {
      out.push(`${ref}${type}${formatLag(d).replace("−", "-")}`);
      continue;
    }
    const hours = d.lag_unit === "h" && typeof d.lag_hours === "number" ? d.lag_hours : null;
    const lag = hours != null ? hours : Math.trunc(d.lag_days ?? 0);
    const unit = hours != null ? "h" : "d";
    const lagText = lag > 0 ? `+${trimNum(lag)}${unit}` : lag < 0 ? `${trimNum(lag)}${unit}` : "";
    out.push(type === "FS" && !lagText ? ref : `${ref}${type}${lagText}`);
  }
  return out.join(", ");
}

// ------------------------------------------------------------ paste

/**
 * A block copied from Excel or Google Sheets: rows split on new lines,
 * cells on tabs. A cell in double quotes may hold tabs, new lines and ""
 * (a quote), as Excel writes it. The empty line Excel ends with is dropped.
 */
export function parsePasteBlock(raw: string): string[][] {
  const text = (raw ?? "").replace(/\r\n?/g, "\n");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let i = 0;
  let atCellStart = true;
  while (i < text.length) {
    const ch = text[i]!;
    if (atCellStart && ch === '"') {
      // Quoted cell: runs to the closing quote not followed by another.
      let j = i + 1;
      let value = "";
      let closed = false;
      while (j < text.length) {
        const c = text[j]!;
        if (c === '"') {
          if (text[j + 1] === '"') {
            value += '"';
            j += 2;
            continue;
          }
          closed = true;
          j += 1;
          break;
        }
        value += c;
        j += 1;
      }
      if (closed && (j >= text.length || text[j] === "\t" || text[j] === "\n")) {
        cell = value;
        i = j;
        atCellStart = false;
        continue;
      }
      // Not a quoted cell after all: take the quote as text.
    }
    if (ch === "\t") {
      row.push(cell);
      cell = "";
      atCellStart = true;
    } else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      atCellStart = true;
    } else {
      cell += ch;
      atCellStart = false;
    }
    i += 1;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.map((r) => r.map((c) => c.trim()));
}

// ------------------------------------------------------------ outline

export type OutlineNode = { id: string; parentId: string | null };

/**
 * Indent: the task becomes the last subtask of the task just above it at
 * its level, so it stays where it is on screen. Null when nothing is above
 * it at its level (the first task of a group can't be indented).
 */
export function indentParent(order: readonly OutlineNode[], taskId: string): string | null {
  const i = order.findIndex((n) => n.id === taskId);
  if (i < 0) return null;
  const parent = order[i]!.parentId;
  for (let j = i - 1; j >= 0; j--) {
    const n = order[j]!;
    if (n.parentId === parent) return n.id;
    // Left the group (reached the parent itself): nothing above at this level.
    if (n.id === parent) return null;
  }
  return null;
}

/**
 * Outdent, as in Microsoft Project: the task moves up a level where it is,
 * so it becomes the next task after its old summary, and the tasks below
 * it in the same group become its subtasks (they stay where they are on
 * screen). Null when the task is already at the top level.
 */
export function outdentPlan(
  order: readonly OutlineNode[],
  taskId: string
): { parentId: string | null; adopted: string[] } | null {
  const i = order.findIndex((n) => n.id === taskId);
  if (i < 0) return null;
  const parent = order[i]!.parentId;
  if (parent == null) return null;
  const parentNode = order.find((n) => n.id === parent);
  const grand = parentNode ? parentNode.parentId : null;
  const adopted: string[] = [];
  for (let j = i + 1; j < order.length; j++) {
    const n = order[j]!;
    if (n.parentId === parent) adopted.push(n.id);
  }
  return { parentId: grand, adopted };
}

/**
 * Outline numbers by position (1, 1.1, 1.2.1) for tasks in display order,
 * each with its parent. A task whose parent is not in the list is a top
 * level task.
 */
export function positionalCodes(order: readonly OutlineNode[]): Map<string, string> {
  const ids = new Set(order.map((n) => n.id));
  const count = new Map<string | null, number>();
  const codes = new Map<string, string>();
  for (const n of order) {
    const p = n.parentId && ids.has(n.parentId) ? n.parentId : null;
    const k = (count.get(p) ?? 0) + 1;
    count.set(p, k);
    const pc = p ? codes.get(p) : undefined;
    codes.set(n.id, pc ? `${pc}.${k}` : `${k}`);
  }
  return codes;
}

/**
 * Display order after a structural change: rows keep their order on
 * screen, except that a new task goes in before `beforeId` (or after the
 * last task of its group), and a task given a new parent keeps its place.
 * The subtree of every task stays contiguous because indent and outdent
 * only change parents of rows that are already adjacent in this sense.
 */
export function insertNode(
  order: readonly OutlineNode[],
  node: OutlineNode,
  beforeId: string | null
): OutlineNode[] {
  const out = [...order];
  if (beforeId) {
    const at = out.findIndex((n) => n.id === beforeId);
    if (at >= 0) {
      out.splice(at, 0, node);
      return out;
    }
  }
  // At the end of its group: after the last row of the parent's subtree.
  if (node.parentId == null) {
    out.push(node);
    return out;
  }
  const at = out.findIndex((n) => n.id === node.parentId);
  if (at < 0) {
    out.push(node);
    return out;
  }
  const inside = new Set([node.parentId]);
  let end = at + 1;
  while (end < out.length && out[end]!.parentId != null && inside.has(out[end]!.parentId!)) {
    inside.add(out[end]!.id);
    end += 1;
  }
  out.splice(end, 0, node);
  return out;
}

/**
 * New WBS codes after an outline change, for the tasks whose stored code
 * followed the outline before it (empty, or equal to its old position).
 * A code someone typed or imported that does not follow the outline is
 * kept. Returns only the codes that change.
 */
export function renumberedCodes(
  before: readonly OutlineNode[],
  after: readonly OutlineNode[],
  stored: ReadonlyMap<string, string | null | undefined>
): Map<string, string> {
  const was = positionalCodes(before);
  const now = positionalCodes(after);
  const out = new Map<string, string>();
  for (const n of after) {
    const code = (stored.get(n.id) ?? "").trim();
    const followed = !code || code === was.get(n.id);
    if (!followed) continue;
    const next = now.get(n.id);
    if (next && next !== code) out.set(n.id, next);
  }
  return out;
}
