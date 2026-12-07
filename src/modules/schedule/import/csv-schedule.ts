import { maxImportTasks } from "@/modules/schedule/import/limits";
import { strFromU8, unzipSync } from "fflate";

import {
  CONSTRAINT_FROM_MSP,
  CONSTRAINT_TYPES,
  type ConstraintType,
} from "@/modules/schedule/constraints";
import type { DependencyType } from "@/modules/tasks/store";
import {
  CSV_FIELD_MAP,
  type CanonicalAssignment,
  type CanonicalResource,
  type CanonicalSchedule,
  type CanonicalTask,
  type CsvDateOrder,
  type CsvRemap,
  type CsvRemapKey,
  type FieldMapRow,
  type UnsupportedField,
} from "@/modules/schedule/import/types";
import { lagFromText, resolveLagNotes } from "@/modules/schedule/import/lag";
import {
  decodeXml,
  toIsoDate as xmlToIso,
} from "@/modules/schedule/import/xml-util";

const TITLE_COLS = [
  "title",
  "name",
  "task",
  "task name",
  "activity",
  "description",
];
const START_COLS = ["start", "start date", "start_date", "begin"];
const END_COLS = [
  "end",
  "end date",
  "end_date",
  "finish",
  "finish date",
  "due",
  "due date",
];
const WBS_COLS = [
  "wbs",
  "wbs code",
  "wbs_code",
  "outline number",
  "outlinenumber",
];
const PARENT_COLS = ["parent", "parent wbs", "parent_id", "parent id"];
const PRED_COLS = ["predecessors", "predecessor", "preds", "links", "pred"];
const PCT_COLS = [
  "%",
  "percent",
  "percent complete",
  "% complete",
  "progress",
  "percentcomplete",
];
const RES_COLS = ["resource", "resources", "resource name", "assignee"];
const CSTR_COLS = ["constraint", "constraint type", "constrainttype"];
const CSTR_DATE_COLS = ["constraint date", "constraintdate"];
const ID_COLS = ["id", "uid", "activity id", "task id"];
const DUR_COLS = ["duration", "dur", "original duration", "planned duration"];
const MILESTONE_COLS = ["milestone", "is milestone"];
const ACTUAL_START_COLS = ["actual start", "actual_start", "actualstart"];
const ACTUAL_FINISH_COLS = [
  "actual finish",
  "actual_finish",
  "actualfinish",
  "actual end",
];

const CONSTRAINT_ALIASES: Record<string, ConstraintType> = {
  asap: "ASAP",
  alap: "ALAP",
  mso: "MSO",
  mfo: "MFO",
  snet: "SNET",
  snlt: "SNLT",
  fnet: "FNET",
  fnlt: "FNLT",
  "as soon as possible": "ASAP",
  "as late as possible": "ALAP",
  "must start on": "MSO",
  "must finish on": "MFO",
  "start no earlier than": "SNET",
  "start no later than": "SNLT",
  "finish no earlier than": "FNET",
  "finish no later than": "FNLT",
  cs_asap: "ASAP",
  cs_alap: "ALAP",
  cs_mso: "MSO",
  cs_meo: "MFO",
  cs_mfo: "MFO",
  cs_snet: "SNET",
  cs_snlt: "SNLT",
  cs_fnet: "FNET",
  cs_fnlt: "FNLT",
};

const OPTIONAL_FEATURES: {
  field: string;
  present: (idx: ColIdx) => boolean;
}[] = [
  { field: "WBS / hierarchy", present: (i) => i.wbs >= 0 || i.parent >= 0 },
  { field: "Predecessors", present: (i) => i.pred >= 0 },
  { field: "Percent complete", present: (i) => i.pct >= 0 },
  { field: "Resource", present: (i) => i.res >= 0 },
  { field: "Constraint", present: (i) => i.cstr >= 0 },
  { field: "Calendars", present: () => false },
  { field: "Baselines", present: () => false },
];

type ColIdx = {
  title: number;
  start: number;
  end: number;
  wbs: number;
  parent: number;
  pred: number;
  pct: number;
  res: number;
  cstr: number;
  cstrDate: number;
  id: number;
  actualStart: number;
  actualFinish: number;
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
  list.push({
    area,
    field,
    count: 1,
    sample: sample ? sample.slice(0, 80) : null,
  });
}

function col(header: string[], names: string[]) {
  return header.findIndex((h) => names.includes(h));
}

function colFromRemap(
  rawHeader: string[],
  header: string[],
  remap: CsvRemap | undefined,
  key: CsvRemapKey,
  aliases: string[]
) {
  const mapped = remap?.[key]?.trim();
  if (mapped) {
    const want = mapped.toLowerCase();
    const i = rawHeader.findIndex((h) => h.toLowerCase() === want);
    return i;
  }
  return col(header, aliases);
}

function detectedRemap(idx: ColIdx, rawHeader: string[]): CsvRemap {
  const keys: [CsvRemapKey, number][] = [
    ["title", idx.title],
    ["start", idx.start],
    ["finish", idx.end],
    ["wbs", idx.wbs],
    ["parent", idx.parent],
    ["predecessors", idx.pred],
    ["percent", idx.pct],
    ["resource", idx.res],
    ["constraint", idx.cstr],
    ["constraintDate", idx.cstrDate],
    ["id", idx.id],
    ["actualStart", idx.actualStart],
    ["actualFinish", idx.actualFinish],
  ];
  const out: CsvRemap = {};
  for (const [key, i] of keys) {
    if (i >= 0 && rawHeader[i]) out[key] = rawHeader[i]!;
  }
  return out;
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

type DateCtx = {
  order: CsvDateOrder;
  /** Excel workbook uses the 1904 date system (old Mac Excel). */
  date1904: boolean;
  /** Cells that looked like dates but were impossible (e.g. month 15). */
  invalid: string[];
};

const DEFAULT_DATE_CTX: DateCtx = { order: "dmy", date1904: false, invalid: [] };

function isoFromParts(y: number, m: number, d: number): string | null {
  if (y < 100) y += y < 70 ? 2000 : 1900;
  if (m < 1 || m > 12 || d < 1) return null;
  const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
  if (d > dim) return null;
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** Strip a leading weekday ("Mon 3/15/26" from MS Project exports) and a trailing time. */
function cleanDateText(v: string) {
  return v
    .replace(/^(mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)[a-z]*\.?,?\s+/i, "")
    .replace(/[ T]\d{1,2}:\d{2}(:\d{2})?(\s*[ap]\.?m\.?)?$/i, "")
    .trim();
}

/**
 * Read one date cell. Never rolls an impossible date over into another
 * month/year (the old Date.UTC path turned 03/15/2026 into 2027-03-03).
 */
function isoCell(
  raw: string | number | null | undefined,
  ctx: DateCtx = DEFAULT_DATE_CTX
): string | null {
  if (raw === null || raw === undefined) return null;
  const original = String(raw).trim();
  if (!original) return null;
  const v = cleanDateText(original);
  const bad = () => {
    if (ctx.invalid.length < 50) ctx.invalid.push(original);
    return null;
  };
  let m = v.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (m) return isoFromParts(+m[1]!, +m[2]!, +m[3]!) ?? bad();
  if (/^\d{4}-\d{2}-\d{2}/.test(v)) {
    return isoFromParts(+v.slice(0, 4), +v.slice(5, 7), +v.slice(8, 10)) ?? bad();
  }
  m = v.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/);
  if (m) {
    const a = +m[1]!;
    const b = +m[2]!;
    const [d, mo] = ctx.order === "mdy" ? [b, a] : [a, b];
    return isoFromParts(+m[3]!, mo, d) ?? bad();
  }
  // 15 Mar 2026 · 15-Mar-26
  m = v.match(/^(\d{1,2})[-\s]([A-Za-z]{3,9})\.?[-\s,]+(\d{2}|\d{4})$/);
  if (m) {
    const mo = MONTHS[m[2]!.slice(0, 4).toLowerCase()] ?? MONTHS[m[2]!.slice(0, 3).toLowerCase()];
    return mo ? (isoFromParts(+m[3]!, mo, +m[1]!) ?? bad()) : bad();
  }
  // Mar 15, 2026 · March 15 2026
  m = v.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{2}|\d{4})$/);
  if (m) {
    const mo = MONTHS[m[1]!.slice(0, 4).toLowerCase()] ?? MONTHS[m[1]!.slice(0, 3).toLowerCase()];
    return mo ? (isoFromParts(+m[3]!, mo, +m[2]!) ?? bad()) : bad();
  }
  if (/^\d+(\.\d+)?$/.test(v)) {
    const serial = Number(v);
    if (serial > 20000 && serial < 80000) {
      const epoch = ctx.date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
      const d = new Date(epoch + Math.floor(serial) * 86_400_000);
      return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : null;
    }
    return bad();
  }
  const fallback = xmlToIso(v);
  return fallback ?? bad();
}

/**
 * Decide day/month vs month/day from every slash date in the file:
 * a first number above 12 proves day-first, a second above 12 proves
 * month-first. All ≤ 12 → ambiguous (caller defaults to day/month, T&T).
 */
export function detectDateOrder(values: (string | number | null | undefined)[]): {
  order: CsvDateOrder;
  ambiguous: boolean;
  conflicting: boolean;
} {
  let dmy = 0;
  let mdy = 0;
  let slash = 0;
  for (const raw of values) {
    if (raw == null) continue;
    const m = cleanDateText(String(raw)).match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/);
    if (!m) continue;
    slash += 1;
    const a = +m[1]!;
    const b = +m[2]!;
    if (a > 12 && b <= 12) dmy += 1;
    else if (b > 12 && a <= 12) mdy += 1;
  }
  if (dmy && mdy) return { order: dmy >= mdy ? "dmy" : "mdy", ambiguous: false, conflicting: true };
  if (mdy) return { order: "mdy", ambiguous: false, conflicting: false };
  if (dmy) return { order: "dmy", ambiguous: false, conflicting: false };
  return { order: "dmy", ambiguous: slash > 0, conflicting: false };
}

export type PredecessorToken = {
  ref: string;
  type: DependencyType;
  lagDays: number;
  lagPercent?: number;
  lagApprox?: boolean;
  unknownUnit?: string;
};

/**
 * "5", "5FS+2", "5SS+2w", "7FF+3 days", "8FS-1ed", "6SS+50%", "1.2.3FS",
 * "Pour slab SS+1d" — split on ; or , then read ref · type · lag · unit.
 * Leftover letters are never turned into extra links (old regex made
 * "ays" a predecessor out of "+3 days").
 */
export function parsePredecessorTokens(
  raw: string,
  minutesPerDay = 480
): PredecessorToken[] {
  const out: PredecessorToken[] = [];
  for (const part of raw.split(/[;,]/)) {
    const tok = part.trim();
    if (!tok) continue;
    const m = tok.match(
      /^(.+?)\s*(FS|SS|FF|SF)?\s*(?:([+-])\s*(\d+(?:\.\d+)?)\s*([a-z%]*\.?))?$/i
    );
    if (!m) continue;
    let ref = m[1]!.trim();
    let type = (m[2] ?? "").toUpperCase() as DependencyType | "";
    // "5FS" without lag: the lazy ref group may swallow the type letters.
    if (!type) {
      const t = ref.match(/^(.*?)(FS|SS|FF|SF)$/i);
      if (t && t[1]) {
        ref = t[1].trim();
        type = t[2]!.toUpperCase() as DependencyType;
      }
    }
    if (!ref) continue;
    const token: PredecessorToken = { ref, type: (type || "FS") as DependencyType, lagDays: 0 };
    if (m[3] && m[4]) {
      const lag = lagFromText(m[3], m[4], m[5] ?? "", minutesPerDay);
      token.lagDays = lag.days;
      if (lag.percent != null) token.lagPercent = lag.percent;
      if (lag.approx) token.lagApprox = true;
      if (lag.unknownUnit) token.unknownUnit = lag.unknownUnit;
    }
    out.push(token);
  }
  return out;
}

function constraintOf(raw: string | null): {
  type: number | null;
  unknown: string | null;
} {
  if (!raw || !raw.trim()) return { type: null, unknown: null };
  const key = raw.trim().toLowerCase();
  if (/^\d+$/.test(key)) {
    const n = Number(key);
    if (n in CONSTRAINT_FROM_MSP) return { type: n, unknown: null };
    return { type: null, unknown: raw };
  }
  const code = CONSTRAINT_ALIASES[key];
  if (code) {
    const n = (CONSTRAINT_TYPES as readonly string[]).indexOf(code);
    return { type: n >= 0 ? n : null, unknown: null };
  }
  return { type: null, unknown: raw };
}

function splitCsvLine(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out.map((c) => c.trim());
}

function wbsParent(wbs: string) {
  const i = wbs.lastIndexOf(".");
  return i > 0 ? wbs.slice(0, i) : "";
}

function rowsToCanonical(
  rows: (string | number | null)[][],
  format: "csv" | "excel",
  remap?: CsvRemap,
  opts?: { date1904?: boolean }
): CanonicalSchedule {
  const warnings: string[] = [];
  const unsupported: UnsupportedField[] = [];
  const rawHeader = (rows[0] ?? []).map((h) => String(h ?? "").trim());
  const header = rawHeader.map((h) => h.toLowerCase());
  const idx: ColIdx = {
    title: colFromRemap(rawHeader, header, remap, "title", TITLE_COLS),
    start: colFromRemap(rawHeader, header, remap, "start", START_COLS),
    end: colFromRemap(rawHeader, header, remap, "finish", END_COLS),
    wbs: colFromRemap(rawHeader, header, remap, "wbs", WBS_COLS),
    parent: colFromRemap(rawHeader, header, remap, "parent", PARENT_COLS),
    pred: colFromRemap(rawHeader, header, remap, "predecessors", PRED_COLS),
    pct: colFromRemap(rawHeader, header, remap, "percent", PCT_COLS),
    res: colFromRemap(rawHeader, header, remap, "resource", RES_COLS),
    cstr: colFromRemap(rawHeader, header, remap, "constraint", CSTR_COLS),
    cstrDate: colFromRemap(
      rawHeader,
      header,
      remap,
      "constraintDate",
      CSTR_DATE_COLS
    ),
    id: colFromRemap(rawHeader, header, remap, "id", ID_COLS),
    actualStart: colFromRemap(
      rawHeader,
      header,
      remap,
      "actualStart",
      ACTUAL_START_COLS
    ),
    actualFinish: colFromRemap(
      rawHeader,
      header,
      remap,
      "actualFinish",
      ACTUAL_FINISH_COLS
    ),
  };
  const durIdx = col(header, DUR_COLS);
  const msIdx = col(header, MILESTONE_COLS);
  let body = rows.slice(1);
  if (idx.title < 0) {
    warnings.push(
      "No Title/Name column found — using the first column, no header row."
    );
    idx.title = 0;
    body = rows;
  }
  const dateCols = [idx.start, idx.end, idx.cstrDate, idx.actualStart, idx.actualFinish].filter(
    (i) => i >= 0
  );
  const detected = detectDateOrder(body.flatMap((r) => dateCols.map((i) => r[i])));
  const dateCtx: DateCtx = {
    order: remap?.dateOrder ?? detected.order,
    date1904: opts?.date1904 ?? false,
    invalid: [],
  };
  if (!remap?.dateOrder && detected.conflicting) {
    warnings.push(
      "This file mixes day/month and month/day dates. Read as " +
        (dateCtx.order === "mdy" ? "month/day" : "day/month") +
        " — check the dates, or change Date order in the Mapping step."
    );
  } else if (!remap?.dateOrder && detected.ambiguous) {
    warnings.push(
      "Dates like 04/02/2026 could be 4 Feb or 2 Apr. Read as day/month — change Date order in the Mapping step if the file is month/day (US)."
    );
  }
  for (const feat of OPTIONAL_FEATURES) {
    if (!feat.present(idx)) {
      bump(unsupported, "task", feat.field, "column not in file");
    }
  }

  const mapping: FieldMapRow[] = CSV_FIELD_MAP.map((m) => ({ ...m }));
  const tasks: CanonicalTask[] = [];
  const resources: CanonicalResource[] = [];
  const assignments: CanonicalAssignment[] = [];
  const resByName = new Map<string, CanonicalResource>();
  let truncated = 0;
  /** A row without its own numeric ID gets its row number (not a lasting ID). */
  let rowUids = false;

  for (const r of body) {
    const name = String(r[idx.title] ?? "").trim();
    if (!name) continue;
    if (tasks.length >= maxImportTasks()) {
      truncated += 1;
      continue;
    }
    const idRaw = idx.id >= 0 ? String(r[idx.id] ?? "").trim() : "";
    const hasId = Boolean(idRaw && /^\d+$/.test(idRaw));
    if (!hasId) rowUids = true;
    const uid = hasId ? Number(idRaw) : tasks.length + 1;
    const wbs = idx.wbs >= 0 ? String(r[idx.wbs] ?? "").trim() : "";
    const parentRaw = idx.parent >= 0 ? String(r[idx.parent] ?? "").trim() : "";
    const pct =
      idx.pct >= 0
        ? Math.min(
            100,
            Math.max(
              0,
              Math.round(Number(String(r[idx.pct] ?? "").replace("%", "")) || 0)
            )
          )
        : 0;
    const predRaw = idx.pred >= 0 ? String(r[idx.pred] ?? "").trim() : "";
    const cstrRaw = idx.cstr >= 0 ? String(r[idx.cstr] ?? "").trim() : "";
    const cstr = constraintOf(cstrRaw);
    if (cstr.unknown)
      bump(unsupported, "task", "Constraint (unmapped)", cstr.unknown);
    const constraintDate =
      idx.cstrDate >= 0
        ? isoCell(r[idx.cstrDate], dateCtx)
        : isoCell(cstrRaw.match(/\d{4}-\d{2}-\d{2}/)?.[0], dateCtx);
    const resName = idx.res >= 0 ? String(r[idx.res] ?? "").trim() : "";

    const task: CanonicalTask = {
      uid,
      id: uid,
      name: name.slice(0, 200),
      notes: "",
      wbs,
      outlineLevel: wbs ? wbs.split(".").length : 1,
      start: idx.start >= 0 ? isoCell(r[idx.start], dateCtx) : null,
      finish: idx.end >= 0 ? isoCell(r[idx.end], dateCtx) : null,
      percent: pct,
      priority: "medium",
      milestone: false,
      summary: false,
      calendarUid: null,
      predecessors: [],
      baselineStart: null,
      baselineFinish: null,
      constraintType: cstr.type,
      constraintDate,
      cost: null,
      customFields: parentRaw ? { csv_parent: parentRaw } : {},
      actualStart:
        idx.actualStart >= 0 ? isoCell(r[idx.actualStart], dateCtx) : null,
      actualFinish:
        idx.actualFinish >= 0 ? isoCell(r[idx.actualFinish], dateCtx) : null,
    };
    // Milestone: explicit Yes/True column, or a 0 duration ("0 days", "0d", "0").
    const msRaw = msIdx >= 0 ? String(r[msIdx] ?? "").trim().toLowerCase() : "";
    const durRaw = durIdx >= 0 ? String(r[durIdx] ?? "").trim() : "";
    if (/^(yes|y|true|1)$/.test(msRaw) || /^0+(\.0+)?\s*(e?(d|days?|h|hrs?|w|wks?|mo))?\??$/i.test(durRaw)) {
      task.milestone = true;
      if (task.start && !task.finish) task.finish = task.start;
    }
    if (predRaw) {
      task.predecessors = parsePredecessorTokens(predRaw).map((p) => ({
        uid: 0,
        type: p.type,
        lagDays: p.lagDays,
        // stash ref in a way apply/parse can resolve after all rows exist
      }));
      (task as CanonicalTask & { predRefs?: typeof predRaw }).predRefs =
        predRaw;
      task.customFields._pred = predRaw;
    }
    if (parentRaw) task.customFields.csv_parent = parentRaw;
    tasks.push(task);

    if (resName) {
      const key = resName.toLowerCase();
      let res = resByName.get(key);
      if (!res) {
        res = {
          uid: resources.length + 1,
          name: resName.slice(0, 120),
          type: "work",
          calendarUid: null,
          maxUnits: 1,
          standardRate: null,
        };
        resources.push(res);
        resByName.set(key, res);
      }
      assignments.push({ taskUid: uid, resourceUid: res.uid, units: 1 });
    }
  }

  if (truncated) {
    warnings.push(`Stopped at ${maxImportTasks()} tasks.`);
    bump(
      unsupported,
      "task",
      "truncated",
      `${truncated} tasks beyond the ${maxImportTasks()} cap were not imported`
    );
  }

  const byUid = new Map(tasks.map((t) => [t.uid, t]));
  const byIdStr = new Map(tasks.map((t) => [String(t.id), t]));
  const byWbs = new Map(
    tasks.filter((t) => t.wbs).map((t) => [t.wbs.toLowerCase(), t])
  );
  const byName = new Map(tasks.map((t) => [t.name.toLowerCase(), t]));

  for (const t of tasks) {
    const predRaw = t.customFields._pred;
    if (predRaw) {
      t.predecessors = parsePredecessorTokens(predRaw).flatMap((p) => {
        const hit =
          byIdStr.get(p.ref) ??
          byUid.get(Number(p.ref)) ??
          byWbs.get(p.ref.toLowerCase()) ??
          byName.get(p.ref.toLowerCase());
        if (!hit || hit.uid === t.uid) {
          bump(unsupported, "task", "external_predecessor", p.ref);
          return [];
        }
        if (p.unknownUnit) bump(unsupported, "task", "Lag unit (read as days)", p.unknownUnit);
        return [
          {
            uid: hit.uid,
            type: p.type,
            lagDays: p.lagDays,
            ...(p.lagPercent != null ? { lagPercent: p.lagPercent } : {}),
            ...(p.lagApprox ? { lagApprox: true } : {}),
          },
        ];
      });
      delete t.customFields._pred;
    }
    const parentRaw = t.customFields.csv_parent;
    let parent: CanonicalTask | undefined;
    if (parentRaw) {
      parent =
        byWbs.get(parentRaw.toLowerCase()) ??
        byIdStr.get(parentRaw) ??
        byName.get(parentRaw.toLowerCase());
    }
    if (!parent && t.wbs) parent = byWbs.get(wbsParent(t.wbs).toLowerCase());
    if (parent && parent.uid !== t.uid) {
      parent.summary = true;
      t.outlineLevel = parent.outlineLevel + 1;
    }
    if (parentRaw) delete t.customFields.csv_parent;
    if (t.customFields && !Object.keys(t.customFields).length)
      t.customFields = {};
  }

  resolveLagNotes(tasks, unsupported);
  if (dateCtx.invalid.length) {
    unsupported.push({
      area: "task",
      field: "Invalid date (left blank)",
      count: dateCtx.invalid.length,
      sample: dateCtx.invalid[0] ?? null,
    });
    warnings.push(
      `${dateCtx.invalid.length} date cell(s) are not real dates (e.g. "${dateCtx.invalid[0]}") and were left blank.`
    );
  }

  // apply.ts nests each task under the nearest shallower task ABOVE it, so
  // order must be the outline (pre-order). Sorting by level first put every
  // child under the last summary. Use natural WBS order when every row has
  // one; otherwise keep the file's row order.
  if (tasks.length && tasks.every((t) => t.wbs)) {
    const seg = (w: string) => w.split(".").map((x) => (/^\d+$/.test(x) ? Number(x) : x));
    tasks.sort((a, b) => {
      const A = seg(a.wbs);
      const B = seg(b.wbs);
      for (let i = 0; i < Math.max(A.length, B.length); i++) {
        if (A[i] === undefined) return -1;
        if (B[i] === undefined) return 1;
        if (A[i] !== B[i]) {
          return typeof A[i] === "number" && typeof B[i] === "number"
            ? (A[i] as number) - (B[i] as number)
            : String(A[i]).localeCompare(String(B[i]));
        }
      }
      return 0;
    });
  }

  return {
    format,
    name: "Imported schedule",
    minutesPerDay: 480,
    projectCalendarUid: null,
    tasks,
    calendars: [],
    resources,
    assignments,
    mapping,
    unsupported: unsupported.sort(
      (a, b) => b.count - a.count || a.field.localeCompare(b.field)
    ),
    recomputed: [
      {
        field: "EarlyStart / LateFinish / Critical",
        reason: "CPM dates and float are recalculated on our Gantt.",
      },
    ],
    warnings,
    ...(rowUids ? { rowUids: true } : {}),
    csvHeaders: rawHeader.filter(Boolean),
    csvRemap: { ...detectedRemap(idx, rawHeader), dateOrder: dateCtx.order },
    csvDateOrderAmbiguous: !remap?.dateOrder && (detected.ambiguous || detected.conflicting),
  };
}

export function parseCsvSchedule(
  text: string,
  remap?: CsvRemap
): CanonicalSchedule {
  const lines = text
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .filter((l) => l.trim());
  const sep =
    (lines[0] ?? "").split(";").length > (lines[0] ?? "").split(",").length
      ? ";"
      : ",";
  return rowsToCanonical(
    lines.map((l) => splitCsvLine(l, sep)),
    "csv",
    remap
  );
}

function colIndex(ref: string) {
  const letters = ref.replace(/\d+/g, "");
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

type WorkbookSheet = { name: string; path: string; hidden: boolean };

function workbookSheets(zip: Record<string, Uint8Array>): {
  sheets: WorkbookSheet[];
  date1904: boolean;
} {
  const wb = zip["xl/workbook.xml"] ? strFromU8(zip["xl/workbook.xml"]) : "";
  const rels = zip["xl/_rels/workbook.xml.rels"]
    ? strFromU8(zip["xl/_rels/workbook.xml.rels"])
    : "";
  const target = new Map<string, string>();
  for (const r of rels.match(/<Relationship\b[^>]*>/g) ?? []) {
    const id = r.match(/\bId="([^"]+)"/)?.[1];
    const t = r.match(/\bTarget="([^"]+)"/)?.[1];
    if (id && t) {
      const clean = t.replace(/^\/?xl\//, "").replace(/^\//, "");
      target.set(id, `xl/${clean}`);
    }
  }
  const sheets: WorkbookSheet[] = [];
  for (const tag of wb.match(/<sheet\b[^>]*>/g) ?? []) {
    const name = decodeXml(tag.match(/\bname="([^"]*)"/)?.[1] ?? "");
    const rid = tag.match(/\br:id="([^"]+)"/)?.[1] ?? tag.match(/\bid="([^"]+)"/)?.[1];
    const path = rid ? target.get(rid) : undefined;
    if (!path || !zip[path]) continue;
    sheets.push({ name, path, hidden: /\bstate="(hidden|veryHidden)"/.test(tag) });
  }
  if (!sheets.length) {
    // Minimal writers omit workbook.xml: fall back to sheetN order.
    for (const n of Object.keys(zip)
      .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k))
      .sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]))) {
      sheets.push({ name: n.replace(/^.*\/|\.xml$/g, ""), path: n, hidden: false });
    }
  }
  const date1904 = /<workbookPr\b[^>]*\bdate1904="(1|true)"/.test(wb);
  return { sheets, date1904 };
}

/** Does the first rows' text look like a schedule header (name + a date column)? */
function looksLikeSchedule(xml: string) {
  const head = (xml.match(/<row[^>]*>[\s\S]*?<\/row>/g) ?? []).slice(0, 5).join(" ").toLowerCase();
  return /name|task|activity|title/.test(head) && /start|finish|end|due/.test(head);
}

export function rowsFromXlsx(
  bytes: Uint8Array,
  wantSheet?: string
): {
  rows: (string | number | null)[][];
  warnings: string[];
  sheets: string[];
  sheet: string | null;
  date1904: boolean;
} {
  const zip = unzipSync(bytes, {
    filter: (f) =>
      f.name === "xl/sharedStrings.xml" ||
      f.name === "xl/workbook.xml" ||
      f.name === "xl/_rels/workbook.xml.rels" ||
      /^xl\/worksheets\/[^/]+\.xml$/.test(f.name),
  });
  const warnings: string[] = [];
  const { sheets, date1904 } = workbookSheets(zip);
  const visible = sheets.filter((s) => !s.hidden);
  if (!visible.length) {
    return { rows: [], warnings: ["Workbook has no worksheets."], sheets: [], sheet: null, date1904 };
  }
  let chosen: WorkbookSheet | undefined;
  if (wantSheet) {
    chosen = visible.find((s) => s.name === wantSheet);
    if (!chosen) warnings.push(`Worksheet "${wantSheet}" not found — reading "${visible[0]!.name}".`);
  }
  // Prefer the first visible sheet whose header looks like a schedule
  // (cover / notes tabs often come first).
  chosen ??=
    visible.find((s) => looksLikeSchedule(strFromU8(zip[s.path]!))) ?? visible[0]!;
  if (visible.length > 1 && !wantSheet) {
    warnings.push(
      `Workbook has ${visible.length} sheets — reading "${chosen.name}". Pick another in the Mapping step.`
    );
  }
  const sheetPath = chosen.path;
  const shared: string[] = [];
  const ss = zip["xl/sharedStrings.xml"];
  if (ss) {
    for (const si of strFromU8(ss).match(/<si>[\s\S]*?<\/si>/g) ?? []) {
      shared.push(
        decodeXml(
          (si.match(/<t[^>]*>([\s\S]*?)<\/t>/g) ?? [])
            .map((t) => t.replace(/<[^>]+>/g, ""))
            .join("")
        )
      );
    }
  }
  const rows: (string | number | null)[][] = [];
  for (const row of strFromU8(zip[sheetPath]!).match(
    /<row[^>]*>[\s\S]*?<\/row>/g
  ) ?? []) {
    const out: (string | number | null)[] = [];
    for (const c of row.match(/<c [^>]*?(?:\/>|>[\s\S]*?<\/c>)/g) ?? []) {
      const ref = c.match(/ r="([A-Z]+\d+)"/)?.[1];
      const type = c.match(/ t="(\w+)"/)?.[1];
      const v = c.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      const inline = c.match(/<is>[\s\S]*?<t[^>]*>([\s\S]*?)<\/t>/)?.[1];
      const value =
        type === "s" && v !== undefined
          ? (shared[Number(v)] ?? "")
          : type === "inlineStr"
            ? decodeXml(inline ?? "")
            : v !== undefined
              ? decodeXml(v)
              : null;
      out[ref ? colIndex(ref) : out.length] = value;
    }
    rows.push(Array.from(out, (x) => x ?? null));
  }
  return { rows, warnings, sheets: visible.map((v) => v.name), sheet: chosen?.name ?? null, date1904 };
}

export function parseXlsxSchedule(
  bytes: Uint8Array,
  remap?: CsvRemap
): CanonicalSchedule {
  const { rows, warnings, sheets, sheet, date1904 } = rowsFromXlsx(bytes, remap?.sheet);
  const parsed = rowsToCanonical(rows, "excel", remap, { date1904 });
  parsed.warnings = [...warnings, ...parsed.warnings];
  parsed.csvSheets = sheets;
  if (sheet) parsed.csvRemap = { ...(parsed.csvRemap ?? {}), sheet };
  return parsed;
}
