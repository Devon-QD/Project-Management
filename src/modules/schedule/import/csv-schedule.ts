import { strFromU8, unzipSync } from "fflate";

import {
  CONSTRAINT_FROM_MSP,
  CONSTRAINT_TYPES,
  type ConstraintType,
} from "@/modules/schedule/constraints";
import type { DependencyType } from "@/modules/tasks/store";
import {
  CSV_FIELD_MAP,
  MAX_IMPORT_TASKS,
  type CanonicalAssignment,
  type CanonicalResource,
  type CanonicalSchedule,
  type CanonicalTask,
  type CsvRemap,
  type CsvRemapKey,
  type FieldMapRow,
  type UnsupportedField,
} from "@/modules/schedule/import/types";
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

function isoCell(raw: string | number | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const v = String(raw).trim();
  if (!v) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
  const dmy = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (dmy) {
    const d = new Date(
      Date.UTC(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]))
    );
    return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : null;
  }
  if (/^\d+(\.\d+)?$/.test(v)) {
    const serial = Number(v);
    if (serial > 20000 && serial < 80000) {
      const d = new Date(
        Date.UTC(1899, 11, 30) + Math.floor(serial) * 86_400_000
      );
      return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : null;
    }
  }
  return xmlToIso(v);
}

export function parsePredecessorTokens(raw: string): {
  ref: string;
  type: DependencyType;
  lagDays: number;
}[] {
  const out: { ref: string; type: DependencyType; lagDays: number }[] = [];
  const re =
    /([0-9]+(?:\.[0-9]+)*|[A-Za-z][\w.-]*)\s*(FS|SS|FF|SF)?\s*([+-]\s*\d+)?\s*d?/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) {
    const lagRaw = (m[3] ?? "").replace(/\s+/g, "");
    out.push({
      ref: m[1]!,
      type: ((m[2] ?? "FS").toUpperCase() as DependencyType) || "FS",
      lagDays: lagRaw ? Number(lagRaw) : 0,
    });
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
  remap?: CsvRemap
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
  let body = rows.slice(1);
  if (idx.title < 0) {
    warnings.push(
      "No Title/Name column found — using the first column, no header row."
    );
    idx.title = 0;
    body = rows;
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

  for (const r of body) {
    const name = String(r[idx.title] ?? "").trim();
    if (!name) continue;
    if (tasks.length >= MAX_IMPORT_TASKS) {
      truncated += 1;
      continue;
    }
    const idRaw = idx.id >= 0 ? String(r[idx.id] ?? "").trim() : "";
    const uid = idRaw && /^\d+$/.test(idRaw) ? Number(idRaw) : tasks.length + 1;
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
        ? isoCell(r[idx.cstrDate])
        : isoCell(cstrRaw.match(/\d{4}-\d{2}-\d{2}/)?.[0]);
    const resName = idx.res >= 0 ? String(r[idx.res] ?? "").trim() : "";

    const task: CanonicalTask = {
      uid,
      id: uid,
      name: name.slice(0, 200),
      notes: "",
      wbs,
      outlineLevel: wbs ? wbs.split(".").length : 1,
      start: idx.start >= 0 ? isoCell(r[idx.start]) : null,
      finish: idx.end >= 0 ? isoCell(r[idx.end]) : null,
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
      actualStart: idx.actualStart >= 0 ? isoCell(r[idx.actualStart]) : null,
      actualFinish: idx.actualFinish >= 0 ? isoCell(r[idx.actualFinish]) : null,
    };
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
    warnings.push(`Stopped at ${MAX_IMPORT_TASKS} tasks.`);
    bump(
      unsupported,
      "task",
      "truncated",
      `${truncated} tasks beyond the ${MAX_IMPORT_TASKS} cap were not imported`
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
        return [{ uid: hit.uid, type: p.type, lagDays: p.lagDays }];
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

  tasks.sort(
    (a, b) => a.outlineLevel - b.outlineLevel || a.id - b.id || a.uid - b.uid
  );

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
    csvHeaders: rawHeader.filter(Boolean),
    csvRemap: detectedRemap(idx, rawHeader),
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

export function rowsFromXlsx(bytes: Uint8Array): {
  rows: (string | number | null)[][];
  warnings: string[];
} {
  const zip = unzipSync(bytes, {
    filter: (f) =>
      f.name === "xl/sharedStrings.xml" ||
      /^xl\/worksheets\/sheet\d+\.xml$/.test(f.name),
  });
  const sheetName = Object.keys(zip)
    .filter((n) => n.startsWith("xl/worksheets/"))
    .sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]))[0];
  if (!sheetName)
    return { rows: [], warnings: ["Workbook has no worksheets."] };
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
  for (const row of strFromU8(zip[sheetName]!).match(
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
  return { rows, warnings: [] };
}

export function parseXlsxSchedule(
  bytes: Uint8Array,
  remap?: CsvRemap
): CanonicalSchedule {
  const { rows, warnings } = rowsFromXlsx(bytes);
  const parsed = rowsToCanonical(rows, "excel", remap);
  parsed.warnings = [...warnings, ...parsed.warnings];
  return parsed;
}
