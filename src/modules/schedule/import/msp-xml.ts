import {
  effortTypeFromMsp,
  effortTypeToMsp,
  type EffortType,
} from "@/lib/schedule/effort";
import {
  contourFromMsp,
  contourOf,
  contourToMsp,
  type Contour,
} from "@/lib/schedule/contours";
import {
  assignmentDays,
  typedDaysFromTimephased,
} from "@/lib/schedule/timephased";
import { levelPriorityOf, priorityFromNumber, storedLevelPriority } from "@/lib/schedule/level-priority";
import type { MspRecurringData } from "@/lib/schedule/recurrence";
import {
  formatHm,
  normalizeRanges,
  normalizeWeekTimes,
  parseHm,
  standardDayRanges,
  type TimeRange,
  type WeekTimes,
} from "@/lib/schedule/working-time";
import { elapsedWorkingEstimate } from "@/lib/schedule/part-day";
import { isWorkingDay } from "@/lib/working-days";
import { lagFromMspdi, resolveLagNotes } from "@/modules/schedule/import/lag";
import {
  rangesToDays,
  rangesTotal,
  pauseRanges,
  piecesFromTimephased,
  timephasedMatchesWork,
  timephasedXml,
  type MspTimephasedRange,
} from "@/modules/schedule/import/timephased-xml";
import {
  CONSTRAINT_TO_MSP,
  constraintFromMsp,
  constraintOf,
} from "@/modules/schedule/constraints";
import type { DependencyType, Task, TaskPriority } from "@/modules/tasks/store";
import { maxImportTasks } from "@/modules/schedule/import/limits";
import {
  MSP_FIELD_MAP,
  type CanonicalAssignment,
  type CanonicalCalendar,
  type CanonicalRate,
  type CanonicalResource,
  type CanonicalSchedule,
  type CanonicalBaseline,
  type CanonicalTask,
  type RecomputedField,
  type UnsupportedField,
} from "@/modules/schedule/import/types";
import {
  allocateMspFields,
  canonicalFieldDefs,
  extendedAttributesXml,
  storedFromMsp,
  taskExtendedAttributesXml,
  type ExportFieldDef,
} from "@/modules/schedule/import/msp-fields";
import type { WireValue } from "@/lib/formula/indicators";

const MSP_NS = "http://schemas.microsoft.com/project";

/** MSPDI PredecessorLink/Type: 0 FF, 1 FS, 2 SF, 3 SS (same as MPXJ / Project VBA). */
const PRED_FROM_MSP: Record<string, DependencyType> = {
  "0": "FF",
  "1": "FS",
  "2": "SF",
  "3": "SS",
};
const PRED_TO_MSP: Record<DependencyType, string> = {
  FF: "0",
  FS: "1",
  SF: "2",
  SS: "3",
};

const MAPPED_TASK = new Set([
  "UID",
  "ID",
  "Name",
  "Type",
  "IsNull",
  "WBS",
  "OutlineNumber",
  "OutlineLevel",
  "Priority",
  "Start",
  "Finish",
  "Duration",
  "DurationFormat",
  "Work",
  "OvertimeWork",
  "EffortDriven",
  "PercentComplete",
  "PercentWorkComplete",
  "Summary",
  "Milestone",
  "Notes",
  "CalendarUID",
  "ConstraintType",
  "ConstraintDate",
  "Cost",
  "FixedCost",
  "ExtendedAttribute",
  "FieldID",
  "Value",
  "Alias",
  "PredecessorLink",
  "PredecessorUID",
  "LinkLag",
  "LagFormat",
  "Baseline",
  "BaselineStart",
  "BaselineFinish",
  "ActualStart",
  "ActualFinish",
  "Number",
  "CreateDate",
  "Active",
  "Manual",
  "Deadline",
  "LevelingDelay",
  "LevelingDelayFormat",
  // Reported in plain language by noteMspTaskQuirks instead of as raw tags.
  "DurationFormat",
  // A recurring series: the summary becomes a recurring task over its subtasks.
  "Recurring",
  "RecurringData",
  // Splits: read from the gaps in the assignments' hours by day (pieces);
  // Stop / Resume are where Project's split around the status date falls.
  "Stop",
  "Resume",
]);

const MAPPED_RESOURCE = new Set([
  "UID",
  "ID",
  "Name",
  "Type",
  "IsNull",
  "CalendarUID",
  "MaxUnits",
  "StandardRate",
  "StandardRateFormat",
  "OvertimeRate",
  "OvertimeRateFormat",
  "CostPerUse",
  "Rates",
  "Rate",
  "RatesFrom",
  "RatesTo",
  "RateTable",
  "Initials",
  // Units over time (1.40).
  "AvailabilityPeriods",
  "AvailabilityPeriod",
  "AvailableFrom",
  "AvailableTo",
  "AvailableUnits",
  // Recalculated by cost loading.
  "Cost",
]);

const MAPPED_ASSIGNMENT = new Set([
  "UID",
  "TaskUID",
  "ResourceUID",
  "Units",
  "Work",
  "OvertimeWork",
  "WorkContour",
  // Rate table A–E (1.40).
  "CostRateTable",
  "Start",
  "Finish",
  // Planned and actual work by day (Type 1 and 2); other types are skipped.
  "TimephasedData",
  // Recalculated by cost loading (resources × rates).
  "Cost",
]);

const MAPPED_CALENDAR = new Set([
  "UID",
  "Name",
  "IsBaseCalendar",
  "BaseCalendarUID",
  "WeekDays",
  "WeekDay",
  "DayType",
  "DayWorking",
  "WorkingTimes",
  "WorkingTime",
  "FromTime",
  "ToTime",
  "Exceptions",
  "Exception",
  "TimePeriod",
  "FromDate",
  "ToDate",
  "EnteredByOccurrences",
  "Occurrences",
  "Type",
  "DaysOfWeek",
  "Period",
]);

const MAPPED_PROJECT = new Set([
  "Name",
  "Title",
  "CalendarUID",
  "MinutesPerDay",
  "MinutesPerWeek",
  "MinutesPerMonth",
  "MinutesPerYear",
  "HoursPerDay",
  "HoursPerWeek",
  "DaysPerMonth",
  "StartDate",
  "FinishDate",
  // The update's data date (1.49.0).
  "StatusDate",
  "Calendars",
  "Calendar",
  "Tasks",
  "Task",
  "Resources",
  "Resource",
  "Assignments",
  "Assignment",
]);

const RECOMPUTED: RecomputedField[] = [
  {
    field: "EarlyStart / EarlyFinish / LateStart / LateFinish",
    reason: "CPM dates are recalculated on our Gantt.",
  },
  {
    field: "FreeSlack / TotalSlack / Critical",
    reason: "Float and critical path come from our CPM, not the file.",
  },
  {
    field: "OverAllocated",
    reason: "Overallocation vs max units is a Gantt heatmap, not imported.",
  },
];

const RECOMPUTED_TAGS = new Set([
  "EarlyStart",
  "EarlyFinish",
  "LateStart",
  "LateFinish",
  "FreeSlack",
  "TotalSlack",
  "StartSlack",
  "FinishSlack",
  "Critical",
  "OverAllocated",
]);

function decodeXml(s: string) {
  // Most values have no entities; skip seven regex passes (1.27.0).
  if (!s.includes("&")) return s;
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n) =>
      String.fromCharCode(Number.parseInt(n, 16))
    )
    .replace(/&amp;/g, "&");
}

function esc(s: string) {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function stripXmlNs(xml: string) {
  return xml.replace(/^\uFEFF/, "").replace(/(<\/?)[\w.-]+:/g, "$1");
}

const FILENAME_STUB = /\.(xml|mpp|mpx|xer|csv|xlsx|txt)$/i;

/** True when MSP Name/Title is the save-as filename, not a project title. */
export function isMspFilenameStub(value: string) {
  const s = value.trim();
  if (!s) return true;
  if (FILENAME_STUB.test(s)) return true;
  if (/[/\\]/.test(s)) return true;
  return false;
}

/** True when MSP Title is a placeholder, not the job name. */
export function isMspGenericTitle(value: string) {
  const s = value.trim().toLowerCase();
  if (!s) return true;
  return /^(preliminary(\s+schedule)?|project(\s+\d+)?(\s+schedule)?|untitled(\s+project)?|new project|schedule)$/i.test(
    s
  );
}

/**
 * WBS 1 / first outline-level summary name from the file — used when Title is
 * generic and Name is a filename stub. Never a stub or “Preliminary Schedule”.
 */
export function mspOutlineDisplayName(
  tasks: { wbs: string; outlineLevel: number; name: string }[]
): string | null {
  const usable = (t: { wbs: string; outlineLevel: number; name: string }) => {
    const n = t.name.trim();
    return n.length > 0 && !isMspFilenameStub(n) && !isMspGenericTitle(n);
  };
  const wbs1 = tasks.find((t) => t.wbs === "1" && usable(t));
  if (wbs1) return wbs1.name.trim().slice(0, 200);
  const level1 = tasks.find((t) => t.outlineLevel === 1 && usable(t));
  return level1 ? level1.name.trim().slice(0, 200) : null;
}

/**
 * Display name from MSP Project Title, Name, and (when needed) WBS 1.
 * Prefers a real Title; if Name is also a real title (not a filename stub)
 * and differs, returns `Name / Title`. When Title is generic (“Preliminary
 * Schedule”) and Name is a stub, uses the outline/summary name. Returns null
 * when nothing usable — never invents, never uses a filename.
 */
export function mspProjectDisplayName(
  title: string | null | undefined,
  name: string | null | undefined,
  outlineName?: string | null
): string | null {
  const t = (title ?? "").trim();
  const n = (name ?? "").trim();
  const outline = (outlineName ?? "").trim();
  const titleOk = t.length > 0 && !isMspFilenameStub(t);
  const titleGeneric = titleOk && isMspGenericTitle(t);
  const nameOk = n.length > 0 && !isMspFilenameStub(n);
  const outlineOk =
    outline.length > 0 &&
    !isMspFilenameStub(outline) &&
    !isMspGenericTitle(outline);
  if (outlineOk && (titleGeneric || !titleOk) && !nameOk) {
    return outline.slice(0, 200);
  }
  if (titleOk && nameOk && t.toLowerCase() !== n.toLowerCase()) {
    return `${n} / ${t}`.slice(0, 200);
  }
  if (titleOk && !titleGeneric) return t.slice(0, 200);
  if (nameOk) return n.slice(0, 200);
  if (outlineOk) return outline.slice(0, 200);
  if (titleOk) return t.slice(0, 200);
  return null;
}

/** Compiled once per tag name: a 25,000-task file asks for ~2 million tags. */
const TAG_RE = new Map<string, RegExp>();
const BLOCKS_RE = new Map<string, RegExp>();

function tag(xml: string, name: string) {
  let re = TAG_RE.get(name);
  if (!re) {
    re = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`);
    TAG_RE.set(name, re);
  }
  const m = xml.match(re);
  return m ? decodeXml(m[1]!.trim()) : null;
}

function blocks(xml: string, name: string) {
  let re = BLOCKS_RE.get(name);
  if (!re) {
    re = new RegExp(`<${name}(?:\\s[^>]*)?>[\\s\\S]*?</${name}>`, "g");
    BLOCKS_RE.set(name, re);
  }
  return xml.match(re) ?? [];
}

function childTagNames(block: string) {
  const names: string[] = [];
  const re = /<([A-Za-z][\w]*)[\s>]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(block))) names.push(m[1]!);
  return names;
}

function toIsoDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const v = raw.trim();
  if (!v) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
  const d = new Date(v);
  return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : null;
}

/** The time of day of an MSPDI date-time ("2027-03-01T13:00:00" → "13:00"), else null. */
function toTime(raw: string | null | undefined): string | null {
  const m = /T(\d{2}):(\d{2})/.exec((raw ?? "").trim());
  return m ? `${m[1]}:${m[2]}` : null;
}

/**
 * Part-day lags (1.25): a lag entered in working minutes or hours (formats
 * 3, 5 and their estimated twins), or a working-day lag that is not whole,
 * in exact hours. Elapsed and percent lags keep the day conversion.
 */
function lagHoursOf(linkLag: string | null, lagFormat: string | null, minutesPerDay: number): number | null {
  const raw = lagFormat == null || lagFormat === "" ? null : Number(lagFormat);
  const fmt = raw != null && Number.isFinite(raw) && raw >= 35 ? raw - 32 : raw;
  if (fmt == null || ![3, 5, 7, 9, 11].includes(fmt)) return null;
  const minutes = num(linkLag, 0) / 10;
  if (!minutes) return null;
  const perDay = Math.max(1, minutesPerDay);
  if ((fmt === 7 || fmt === 9 || fmt === 11) && Math.abs(minutes / perDay - Math.round(minutes / perDay)) < 1e-9) {
    return null;
  }
  return Math.round((minutes / 60) * 100) / 100;
}

/**
 * An elapsed lag (1.36): formats 4 (em), 6 (eh), 8 (ed), 10 (ew), 12 (emo)
 * and their estimated twins, in clock hours. Elapsed percent lags (20) are
 * not one: they stay a share of the predecessor.
 */
function elapsedLagOf(linkLag: string | null, lagFormat: string | null): { hours: number; unit: "ed" | "eh" } | null {
  const raw = lagFormat == null || lagFormat === "" ? null : Number(lagFormat);
  const fmt = raw != null && Number.isFinite(raw) && raw >= 35 ? raw - 32 : raw;
  if (fmt == null || ![4, 6, 8, 10, 12].includes(fmt)) return null;
  const minutes = num(linkLag, 0) / 10;
  if (!minutes) return null;
  const hours = Math.round((minutes / 60) * 100) / 100;
  return { hours, unit: fmt === 4 || fmt === 6 ? "eh" : "ed" };
}

function num(raw: string | null, fallback = 0) {
  if (raw == null || raw === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

/** A block without its nested records, whose tags (Type, Work…) would shadow the row's own. */
function ownTags(block: string) {
  return block.replace(
    /<(PredecessorLink|Baseline|ExtendedAttribute|TimephasedData|RecurringData)(?:\s[^>]*)?>[\s\S]*?<\/\1>/g,
    ""
  );
}

/**
 * Microsoft Project XML stores money (Cost, FixedCost, CostPerUse) in
 * hundredths of the currency unit: TT$3,526.25 is written 352625. Rates
 * (StandardRate, OvertimeRate) are plain amounts per hour, or per unit for
 * materials. Checked against MPXJ's MPX → MSPDI conversion.
 */
export function mspMoney(raw: string | null | undefined): number | null {
  if (raw == null || raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.round(n) / 100 : null;
}

/** One of a task's baselines for the export (1.38). */
export type MspExportBaseline = {
  number: number;
  start: string | null;
  finish: string | null;
  /** Working hours. */
  duration_hours?: number | null;
  work_hours?: number | null;
  cost?: number | null;
};

/** A task's `<Baseline>` blocks, in the schema's order: Number, Start, Finish, Duration, DurationFormat, Work, Cost. */
function baselinesXml(list: readonly MspExportBaseline[]): string {
  return [...list]
    .filter((b) => Number.isInteger(b.number) && b.number >= 0 && b.number <= 10)
    .sort((a, b) => a.number - b.number)
    .map((b) => {
      const parts = [`\n          <Number>${b.number}</Number>`];
      if (b.start) parts.push(`\n          <Start>${isoDateTime(b.start)}</Start>`);
      if (b.finish) parts.push(`\n          <Finish>${isoDateTime(b.finish, "17:00:00")}</Finish>`);
      if (b.duration_hours != null && Number.isFinite(b.duration_hours)) {
        parts.push(`\n          <Duration>${mspWorkTag(b.duration_hours)}</Duration>\n          <DurationFormat>7</DurationFormat>`);
      }
      if (b.work_hours != null && Number.isFinite(b.work_hours)) parts.push(`\n          <Work>${mspWorkTag(b.work_hours)}</Work>`);
      if (b.cost != null && Number.isFinite(b.cost)) parts.push(`\n          <Cost>${mspMoneyTag(b.cost)}</Cost>`);
      return `\n        <Baseline>${parts.join("")}\n        </Baseline>`;
    })
    .join("");
}

/** Currency units → MSPDI hundredths. */
export function mspMoneyTag(amount: number): string {
  return String(Math.round(amount * 100));
}

function addIsoDays(iso: string, days: number) {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Rate table dates at or before this are Microsoft Project's "from the start". */
const MSP_RATES_START = "1984-01-01";
const MSP_RATES_END = "2049-12-31T23:59:00";

/** Resource tags without its rate table, availability or baselines. */
const OTHER_TABLES = ["B", "C", "D", "E"] as const;

/** Rate tables B–E that have rates (1.40). */
function parseOtherRateTables(block: string): CanonicalResource["otherRates"] {
  const out: NonNullable<CanonicalResource["otherRates"]> = {};
  OTHER_TABLES.forEach((t, i) => {
    const rows = parseRateTable(block, i + 1);
    if (rows.length) out[t] = rows;
  });
  return Object.keys(out).length ? out : undefined;
}

/**
 * `<AvailabilityPeriods>` (1.40): units over time. Project's "NA" ends
 * (1984 / 2049) read as open. One period for all time is the same as Max
 * units, so it is left out.
 */
function parseAvailabilityPeriods(block: string): CanonicalResource["availability"] {
  const list = blocks(block, "AvailabilityPeriod").flatMap((p) => {
    const units = Number(tag(p, "AvailableUnits"));
    if (!Number.isFinite(units) || units < 0) return [];
    const from = toIsoDate(tag(p, "AvailableFrom"));
    const to = toIsoDate(tag(p, "AvailableTo"));
    return [
      {
        from: from && from > MSP_RATES_START ? from : null,
        to: to && to < MSP_RATES_END.slice(0, 10) ? to : null,
        units,
      },
    ];
  });
  if (!list.length || (list.length === 1 && list[0]!.from == null && list[0]!.to == null)) return undefined;
  return list.sort((a, b) => (a.from ?? "").localeCompare(b.from ?? ""));
}

function resourceOwnTags(block: string) {
  return block.replace(
    /<(Rates|AvailabilityPeriods|Baseline|ExtendedAttribute|TimephasedData)(?:\s[^>]*)?>[\s\S]*?<\/\1>/g,
    ""
  );
}

/** One rate table (RateTable 0–4 = A–E), oldest first; the first row applies from the start. */
function parseRateTable(block: string, table = 0): NonNullable<CanonicalResource["rates"]> {
  const rows = blocks(block, "Rate")
    .filter((r) => num(tag(r, "RateTable"), 0) === table)
    .flatMap((r) => {
      const std = tag(r, "StandardRate");
      if (std == null || std === "" || !Number.isFinite(Number(std))) return [];
      const from = toIsoDate(tag(r, "RatesFrom"));
      const ot = tag(r, "OvertimeRate");
      return [
        {
          effectiveFrom: from && from > MSP_RATES_START ? from : null,
          standardRate: Number(std),
          overtimeRate: ot != null && ot !== "" && Number.isFinite(Number(ot)) ? Number(ot) : null,
        },
      ];
    })
    .sort((a, b) => (a.effectiveFrom ?? "").localeCompare(b.effectiveFrom ?? ""));
  if (rows[0]) rows[0] = { ...rows[0], effectiveFrom: null };
  return rows;
}

/**
 * MSPDI work ("PT80H0M0S", "PT7H30M0S") in hours. Days, if any, count as
 * working days of `hoursPerDay`. Null when missing or unreadable.
 */
export function mspWorkHours(raw: string | null, hoursPerDay = 8): number | null {
  if (!raw) return null;
  const m = /^P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(
    raw.trim()
  );
  if (!m || raw.trim() === "P" || raw.trim() === "PT") return null;
  const hours =
    Number(m[1] ?? 0) * hoursPerDay +
    Number(m[2] ?? 0) +
    Number(m[3] ?? 0) / 60 +
    Number(m[4] ?? 0) / 3600;
  return Number.isFinite(hours) ? Math.round(hours * 100) / 100 : null;
}

/** Hours → MSPDI work ("PT7H30M0S"). */
export function mspWorkTag(hours: number) {
  const totalMinutes = Math.max(0, Math.round(hours * 60));
  return `PT${Math.floor(totalMinutes / 60)}H${totalMinutes % 60}M0S`;
}

/**
 * Microsoft Project null/unassigned ResourceUID (MSPDI / VBA / MPXJ).
 * Assignments with this UID mean “no named resource”, not a missing labour row.
 */
export const MSP_UNASSIGNED_RESOURCE_UID = -65535;

/** Other known MSP “no resource” UIDs (rare; keep explicit — do not invent labour). */
const MSP_NULL_RESOURCE_UIDS = new Set<number>([
  MSP_UNASSIGNED_RESOURCE_UID,
]);

export function isMspUnassignedResourceUid(uid: number): boolean {
  return MSP_NULL_RESOURCE_UIDS.has(uid);
}

const MSP_UNASSIGNED_RESOURCE_NAME = "Unassigned";

/** MSP Type: 0 material, 1 work, 2 cost. */
function mspResourceTypeLabel(typeNum: number): string {
  if (typeNum === 0) return "Material";
  if (typeNum === 2) return "Cost";
  return "Work";
}

/**
 * Display name when MSP Resource/Name is blank — Initials, then Type label,
 * then `Resource {uid}`. UID 0 placeholders are skipped before this runs.
 * Sentinel unassigned UID always maps to “Unassigned”.
 */
function mspResourceDisplayName(
  name: string | null,
  initials: string | null,
  typeRaw: string | null,
  typeNum: number,
  uid: number
): string {
  if (isMspUnassignedResourceUid(uid)) return MSP_UNASSIGNED_RESOURCE_NAME;
  const fromName = (name ?? "").trim();
  if (fromName) return fromName.slice(0, 120);
  const fromInitials = (initials ?? "").trim();
  if (fromInitials) return fromInitials.slice(0, 120);
  if (typeRaw != null && typeRaw !== "") {
    return mspResourceTypeLabel(typeNum);
  }
  return `Resource ${uid}`;
}

function makeUnassignedResource(): CanonicalSchedule["resources"][number] {
  return {
    uid: MSP_UNASSIGNED_RESOURCE_UID,
    name: MSP_UNASSIGNED_RESOURCE_NAME,
    type: "work",
    calendarUid: null,
    maxUnits: null,
    standardRate: null,
  };
}

function priorityFromMsp(raw: string | null): TaskPriority {
  return priorityFromNumber(num(raw, 500));
}

function lagOf(
  linkLag: string | null,
  lagFormat: string | null,
  minutesPerDay: number
) {
  const fmt = lagFormat == null || lagFormat === "" ? null : Number(lagFormat);
  return lagFromMspdi(num(linkLag, 0), Number.isFinite(fmt) ? fmt : null, minutesPerDay);
}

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

/** MSPDI duration/lag formats that count calendar (24h) time. */
const ELAPSED_FORMATS = new Set([4, 6, 8, 10, 12, 20, 36, 38, 40, 42, 44, 52]);

/** A task with an elapsed duration (1.36): em/eh/ed/ew/emo and their estimated twins. */
function isElapsedTask(block: string): boolean {
  if (tag(block, "Summary") === "1" || tag(block, "Milestone") === "1") return false;
  const fmt = Number(tag(block, "DurationFormat"));
  return ELAPSED_FORMATS.has(fmt) && fmt !== 20 && fmt !== 52;
}

/**
 * An elapsed task that ends at midnight ends with the day before (1.36):
 * three elapsed days from Monday 00:00 finish on Wednesday, not Thursday.
 */
function elapsedMidnightFinish(block: string): { finish: string; finishTime: null } | Record<string, never> {
  const raw = tag(block, "Finish");
  const day = toIsoDate(raw);
  const start = toIsoDate(tag(block, "Start"));
  if (!day || !start || day <= start || toTime(raw) !== "00:00") return {};
  const prev = new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  return { finish: prev, finishTime: null };
}

function collectUnsupported(
  block: string,
  mapped: Set<string>,
  area: UnsupportedField["area"],
  into: UnsupportedField[],
  skipRoot: string
) {
  const seen = new Set<string>();
  for (const name of childTagNames(block)) {
    if (
      name === skipRoot ||
      mapped.has(name) ||
      RECOMPUTED_TAGS.has(name) ||
      seen.has(name)
    )
      continue;
    seen.add(name);
    bump(into, area, name, tag(block, name));
  }
}

const DEFAULT_WEEKDAYS = [false, true, true, true, true, true, false];

/**
 * `<WorkingTimes>` in a WeekDay or Exception as pieces, or null when the
 * element has none. Project writes midnight at the end of a day as ToTime
 * 00:00:00; that is 24:00 here.
 */
function parseWorkingTimes(block: string): TimeRange[] | null {
  const wrap = blocks(block, "WorkingTimes")[0];
  if (!wrap) return null;
  const out: TimeRange[] = [];
  for (const wt of blocks(wrap, "WorkingTime")) {
    const from = parseHm(tag(wt, "FromTime") ?? "");
    let to = parseHm(tag(wt, "ToTime") ?? "");
    if (from == null || to == null) continue;
    if (to === 0) to = 24 * 60;
    if (to <= from) continue;
    out.push({ from: formatHm(from), to: formatHm(to) });
  }
  return normalizeRanges(out);
}

function parseCalendar(block: string, hoursPerDay: number): CanonicalCalendar {
  const uid = num(tag(block, "UID"));
  const weekdays = DEFAULT_WEEKDAYS.slice();
  // Shift hours per weekday (release H); null = the file gave none for that day.
  const times: (TimeRange[] | null)[] = [null, null, null, null, null, null, null];
  for (const wd of blocks(block, "WeekDay")) {
    const dayType = num(tag(wd, "DayType")); // 1=Sun … 7=Sat
    if (dayType < 1 || dayType > 7) continue;
    weekdays[dayType - 1] = tag(wd, "DayWorking") !== "0";
    times[dayType - 1] = weekdays[dayType - 1] ? parseWorkingTimes(wd) : [];
  }
  const exceptions: CanonicalCalendar["exceptions"] = [];
  for (const ex of blocks(block, "Exception")) {
    const working = tag(ex, "DayWorking") === "1";
    const name = tag(ex, "Name") ?? "Exception";
    const type = num(tag(ex, "Type"), 1);
    const daysOfWeek = num(tag(ex, "DaysOfWeek"), 0);
    const exTimes = working ? parseWorkingTimes(ex) : null;
    // Type 6 = weekly recurrence. DaysOfWeek bit 0=Sun … 6=Sat (64 = Saturday).
    // Apply to the weekday pattern; do not explode the From–To window.
    if (type === 6 && daysOfWeek) {
      for (let i = 0; i < 7; i++) {
        if (daysOfWeek & (1 << i)) {
          weekdays[i] = working;
          times[i] = working ? exTimes : [];
        }
      }
      continue;
    }
    const from = toIsoDate(tag(ex, "FromDate"));
    const to = toIsoDate(tag(ex, "ToDate")) ?? from;
    if (!from) continue;
    const start = new Date(`${from}T12:00:00Z`);
    const end = new Date(`${to ?? from}T12:00:00Z`);
    for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
      exceptions.push({
        date: d.toISOString().slice(0, 10),
        name,
        working,
        ...(exTimes?.length ? { times: exTimes.map((r) => ({ ...r })) } : {}),
      });
    }
  }
  // Keep the working times when the file gives any: a working weekday the
  // file lists without hours works a standard day of the project's hours.
  const given = times.some((t) => t != null && t.length > 0);
  const workingTimes: WeekTimes | null = given
    ? normalizeWeekTimes(
        times.map((t, d) => (weekdays[d] ? (t?.length ? t : standardDayRanges(hoursPerDay)) : []))
      )
    : null;
  return {
    uid,
    name: tag(block, "Name") ?? `Calendar ${uid}`,
    isBase: tag(block, "IsBaseCalendar") !== "0",
    hoursPerDay,
    weekdays,
    exceptions,
    ...(workingTimes ? { workingTimes } : {}),
  };
}

/** Pieces as `<WorkingTimes>`: midnight at the end of a day is ToTime 00:00:00, as Project writes it. */
function workingTimesXml(ranges: readonly TimeRange[], indent: string): string {
  const list = normalizeRanges(ranges);
  if (!list.length) return "";
  const time = (hm: string) => `${hm === "24:00" ? "00:00" : hm}:00`;
  const rows = list
    .map(
      (r) => `${indent}  <WorkingTime>
${indent}    <FromTime>${time(r.from)}</FromTime>
${indent}    <ToTime>${time(r.to)}</ToTime>
${indent}  </WorkingTime>`
    )
    .join("\n");
  return `\n${indent}<WorkingTimes>\n${rows}\n${indent}</WorkingTimes>`;
}

function parseTask(block: string, minutesPerDay: number): CanonicalTask | null {
  if (tag(block, "IsNull") === "1") return null;
  const own = ownTags(block);
  const typeRaw = tag(own, "Type");
  const effortDrivenRaw = tag(own, "EffortDriven");
  const work = mspWorkHours(tag(own, "Work"), minutesPerDay / 60);
  const overtime = mspWorkHours(tag(own, "OvertimeWork"), minutesPerDay / 60);
  const manualRaw = tag(own, "Manual");
  const levelingRaw = tag(own, "LevelingDelay");
  const uid = num(tag(block, "UID"));
  const name = (tag(block, "Name") ?? "").trim();
  const outlineLevel = num(tag(block, "OutlineLevel"), 1);
  if (!name) return null;
  if (uid === 0 && outlineLevel <= 0) return null;
  const percent = Math.min(
    100,
    Math.max(0, Math.round(num(tag(block, "PercentComplete"))))
  );
  const predecessors = blocks(block, "PredecessorLink").map((p) => {
    const lag = lagOf(tag(p, "LinkLag"), tag(p, "LagFormat"), minutesPerDay);
    const lagHours = lagHoursOf(tag(p, "LinkLag"), tag(p, "LagFormat"), minutesPerDay);
    const elapsed = elapsedLagOf(tag(p, "LinkLag"), tag(p, "LagFormat"));
    if (elapsed) {
      // An elapsed lag (1.36) is kept exactly, in clock hours.
      return {
        uid: num(tag(p, "PredecessorUID")),
        type: PRED_FROM_MSP[tag(p, "Type") ?? "1"] ?? "FS",
        lagDays: elapsedWorkingEstimate(elapsed.hours),
        lagHours: elapsed.hours,
        lagElapsed: elapsed.unit,
      };
    }
    return {
      uid: num(tag(p, "PredecessorUID")),
      type: PRED_FROM_MSP[tag(p, "Type") ?? "1"] ?? "FS",
      lagDays: lag.days,
      ...(lag.percent != null ? { lagPercent: lag.percent } : {}),
      // An hour lag (1.25) is kept exactly, so it is not approximate.
      ...(lagHours != null
        ? { lagHours }
        : (lag.approx && lag.days !== 0) || lag.percent != null
          ? { lagApprox: true }
          : {}),
    };
  });
  // Baseline (0) and Baseline 1–10 (1.38), each with dates, duration, work and cost.
  const baselineBlocks = blocks(block, "Baseline");
  const baselineBlock = baselineBlocks.find((b) => num(tag(b, "Number"), 0) === 0);
  const baselines: CanonicalBaseline[] = [];
  for (const b of baselineBlocks) {
    const number = num(tag(b, "Number"), 0);
    if (!Number.isInteger(number) || number < 0 || number > 10 || baselines.some((x) => x.number === number)) continue;
    const entry: CanonicalBaseline = {
      number,
      start: toIsoDate(tag(b, "Start")),
      finish: toIsoDate(tag(b, "Finish")),
      durationHours: mspWorkHours(tag(b, "Duration"), minutesPerDay / 60),
      workHours: mspWorkHours(tag(b, "Work"), minutesPerDay / 60),
      cost: mspMoney(tag(b, "Cost")),
    };
    if (entry.start || entry.finish || entry.durationHours != null || entry.workHours != null || entry.cost != null) {
      baselines.push(entry);
    }
  }
  baselines.sort((a, b) => a.number - b.number);
  // Task-level only (`own`): <Baseline> blocks carry their own <Cost>.
  const costRaw = tag(own, "Cost") ?? tag(own, "FixedCost");
  const customFields: Record<string, string> = {};
  for (const ea of blocks(block, "ExtendedAttribute")) {
    const fieldId = tag(ea, "FieldID") ?? tag(ea, "FieldID");
    const alias = tag(ea, "Alias");
    const value = tag(ea, "Value");
    if (value == null || value === "") continue;
    const key = (alias || (fieldId ? `Field${fieldId}` : "")).slice(0, 64);
    if (key) customFields[key] = value.slice(0, 500);
  }
  return {
    uid,
    id: num(tag(block, "ID"), uid),
    name: name.slice(0, 200),
    notes: (tag(block, "Notes") ?? "").slice(0, 4000),
    wbs: tag(block, "WBS") ?? tag(block, "OutlineNumber") ?? "",
    outlineLevel,
    start: toIsoDate(tag(block, "Start")),
    finish: toIsoDate(tag(block, "Finish")),
    percent,
    priority: priorityFromMsp(tag(block, "Priority")),
    // Project's 0–1000 when it says more than low / medium / high / critical (1.41).
    levelPriority: storedLevelPriority(num(tag(block, "Priority"), 500)),
    // Active = No (1.45): kept, out of the schedule. Absent or 1 = active.
    inactive: tag(block, "Active") === "0",
    milestone: tag(block, "Milestone") === "1",
    summary: tag(block, "Summary") === "1",
    calendarUid: (() => {
      const v = tag(block, "CalendarUID");
      if (v == null || v === "" || v === "-1") return null;
      return num(v);
    })(),
    predecessors,
    baselineStart: toIsoDate(
      tag(block, "BaselineStart") ??
        (baselineBlock ? tag(baselineBlock, "Start") : null)
    ),
    baselineFinish: toIsoDate(
      tag(block, "BaselineFinish") ??
        (baselineBlock ? tag(baselineBlock, "Finish") : null)
    ),
    ...(baselines.length ? { baselines } : {}),
    constraintType:
      tag(block, "ConstraintType") != null
        ? num(tag(block, "ConstraintType"))
        : null,
    constraintDate: toIsoDate(tag(block, "ConstraintDate")),
    deadline: toIsoDate(tag(own, "Deadline")),
    cost: mspMoney(costRaw),
    customFields,
    actualStart: toIsoDate(tag(block, "ActualStart")),
    actualFinish: toIsoDate(tag(block, "ActualFinish")),
    // Part-day dates (1.25): the times as written; apply keeps only those off the day's edges.
    startTime: toTime(tag(block, "Start")),
    finishTime: toTime(tag(block, "Finish")),
    actualStartTime: toTime(tag(block, "ActualStart")),
    actualFinishTime: toTime(tag(block, "ActualFinish")),
    // Elapsed durations (1.36): the task runs round the clock.
    ...(isElapsedTask(block) ? { elapsedDuration: true, ...elapsedMidnightFinish(block) } : {}),
    effortType:
      typeRaw != null && typeRaw !== "" ? effortTypeFromMsp(Number(typeRaw)) : null,
    effortDriven:
      effortDrivenRaw === "1" ? true : effortDrivenRaw === "0" ? false : null,
    workHours: work != null && work > 0 ? work : null,
    ...(overtime != null && overtime > 0 ? { overtimeHours: overtime } : {}),
    ...(tag(own, "Recurring") === "1"
      ? { recurring: true, recurringData: recurringDataOf(blocks(block, "RecurringData")[0]) }
      : {}),
    // Manual 1 = manually scheduled, 0 = automatic (1.23).
    ...(manualRaw === "1" ? { manual: true } : manualRaw === "0" ? { manual: false } : {}),
    ...(levelingRaw != null && levelingRaw !== ""
      ? { levelingDelayDays: levelingDelayDays(levelingRaw, tag(own, "LevelingDelayFormat"), minutesPerDay) }
      : {}),
  };
}

/**
 * `<LevelingDelay>` (tenths of a minute, in `<LevelingDelayFormat>`; Project
 * writes elapsed days by default) as working days; 0 = none.
 */
/**
 * An automatic task with nothing before it and no constraint starts at the
 * project start (1.23). This project's start can differ from the file's, so
 * such a task keeps the start the file gives it as "Start no earlier than",
 * as switching a task to automatic does. Started tasks keep their actual
 * start anyway. Returns how many tasks were held.
 */
export function holdUnlinkedAutoStarts(tasks: CanonicalTask[]): number {
  let held = 0;
  for (const t of tasks) {
    if (t.manual !== false || t.summary || !t.start || t.actualStart) continue;
    if (t.predecessors.length) continue;
    if (constraintFromMsp(t.constraintType) !== "ASAP") continue;
    t.constraintType = CONSTRAINT_TO_MSP.SNET;
    t.constraintDate = t.start;
    held += 1;
  }
  return held;
}

function levelingDelayDays(raw: string, format: string | null, minutesPerDay: number): number | null {
  const fmt = format == null || format === "" ? 8 : Number(format);
  const days = lagFromMspdi(num(raw, 0), Number.isFinite(fmt) ? fmt : 8, minutesPerDay).days;
  return days > 0 ? days : null;
}

/**
 * Overtime on assignments (release D):
 * - a task with `<OvertimeWork>` whose assignments carry none shares it
 *   over its work assignments in proportion to their hours (files that
 *   only write the task total);
 * - an assignment's hours by day are each split into regular and
 *   overtime in the assignment's proportion, so they still add up.
 */
export function shareMspOvertime(
  tasks: readonly { uid: number; overtimeHours?: number | null }[],
  resources: readonly { uid: number; type?: string | null }[],
  assignments: CanonicalAssignment[]
) {
  const typeByUid = new Map(resources.map((r) => [r.uid, r.type ?? "work"]));
  const isWork = (a: CanonicalAssignment) => (typeByUid.get(a.resourceUid) ?? "work") === "work";
  for (const t of tasks) {
    const total = t.overtimeHours ?? 0;
    if (!(total > 0)) continue;
    const mine = assignments.filter((a) => a.taskUid === t.uid && isWork(a));
    if (!mine.length || mine.some((a) => (a.overtimeHours ?? 0) > 0)) continue;
    const work = mine.reduce((s, a) => s + Math.max(0, a.workHours ?? 0), 0);
    if (!(work > 0)) continue;
    for (const a of mine) {
      const share = Math.round(Math.min(a.workHours ?? 0, (total * (a.workHours ?? 0)) / work) * 100) / 100;
      if (share > 0) a.overtimeHours = share;
    }
  }
  for (const a of assignments) {
    const ot = a.overtimeHours ?? 0;
    const work = a.workHours ?? 0;
    if (!(ot > 0) || !(work > 0) || !a.days?.length) continue;
    const r = Math.min(1, ot / work);
    a.days = a.days.map((d) => {
      const o = Math.round(d.hours * r * 100) / 100;
      return { date: d.date, hours: Math.round((d.hours - o) * 100) / 100, overtime_hours: o || null };
    });
  }
}

/** `<RecurringData>` when a file has one (calendar exception encoding). */
function recurringDataOf(block: string | undefined): MspRecurringData | null {
  if (!block) return null;
  const n = (name: string) => {
    const v = tag(block, name);
    if (v == null || v === "") return null;
    const x = Number(v);
    return Number.isFinite(x) ? x : null;
  };
  return {
    type: n("Type"),
    period: n("Period"),
    daysOfWeek: n("DaysOfWeek"),
    monthDay: n("MonthDay"),
    monthItem: n("MonthItem"),
    monthPosition: n("MonthPosition"),
    occurrences: n("Occurrences"),
    fromDate: toIsoDate(tag(block, "FromDate")),
    toDate: toIsoDate(tag(block, "ToDate")),
  };
}

export function detectMspXml(text: string) {
  const t = stripXmlNs(text);
  return /<Project[\s>]/.test(t) && /<Task[\s>]/.test(t);
}

/** One record block of the file, as the scanner cuts it out (namespaces stripped). */
export type MspBlockKind = "Calendar" | "Task" | "Resource" | "Assignment";

/** An Assignment reduced to what the import reads, so its XML can be dropped. */
type SlimAssignment = {
  taskUid: number;
  resourceUid: number;
  workHours: number | null;
  otRaw: number | null;
  unitsRaw: string | null;
  contourRaw: string | null;
  /** `<CostRateTable>` 0–4. */
  rateTableRaw: string | null;
  ranges: MspTimephasedRange[];
};

/**
 * Builds a CanonicalSchedule from a Project XML file one record at a time
 * (1.27.0): the project header, then each Calendar, Task, Resource and
 * Assignment block, then `finish()`. Each record goes through the same code
 * as before; only whole-file regex passes are gone, so a 25,000-task file
 * never sits in memory as one string. `parseMspProject` (a string) and
 * `parseMspProjectStream` (a file) both feed this.
 */
export function createMspBuilder(opts?: { maxTasks?: number }) {
  const maxTasks = opts?.maxTasks ?? maxImportTasks();
  const warnings: string[] = [];
  const unsupported: UnsupportedField[] = [];
  let hasProject = false;
  let projectHead = "";
  let minutesPerDay = 480;
  let hoursPerDay = 8;
  let projectCalendarUid: number | null = null;
  /** Project › Status Date: what the file's progress is measured to (1.49.0). */
  let statusDate: string | null = null;
  let fieldDefs: ReturnType<typeof canonicalFieldDefs> | null = null;
  let headDone = false;
  const calendars: CanonicalCalendar[] = [];
  const tasks: CanonicalTask[] = [];
  let truncated = 0;
  let taskBlocks = 0;
  let tasksClosed = false;
  const resources: CanonicalSchedule["resources"] = [];
  const slimAssignments: SlimAssignment[] = [];

  function head(text: string) {
    if (headDone) return;
    headDone = true;
    projectHead = text;
    hasProject = /<Project[\s>]/.test(text);
    if (!hasProject) return;
    minutesPerDay = num(tag(projectHead, "MinutesPerDay"), 480) || 480;
    hoursPerDay = num(tag(projectHead, "HoursPerDay"), minutesPerDay / 60) || 8;
    projectCalendarUid = tag(projectHead, "CalendarUID")
      ? num(tag(projectHead, "CalendarUID"))
      : null;
    const status = (tag(projectHead, "StatusDate") ?? "").trim().slice(0, 10);
    statusDate = /^\d{4}-\d{2}-\d{2}$/.test(status) ? status : null;
    collectUnsupported(
      // Custom field definitions are read below (1.22).
      projectHead.replace(/<ExtendedAttributes>[\s\S]*?<\/ExtendedAttributes>/g, ""),
      MAPPED_PROJECT,
      "project",
      unsupported,
      "Project"
    );
    fieldDefs = canonicalFieldDefs(
      blocks(projectHead, "ExtendedAttribute").map((b) => ({
        fieldId: tag(b, "FieldID"),
        fieldName: tag(b, "FieldName"),
        alias: tag(b, "Alias"),
        formula: tag(b, "Formula"),
        rollupType: tag(b, "RollupType"),
        calculationType: tag(b, "CalculationType"),
      })),
      minutesPerDay
    );
    warnings.push(...fieldDefs.notes);
  }

  function calendar(b: string) {
    if (!hasProject) return;
    collectUnsupported(b, MAPPED_CALENDAR, "calendar", unsupported, "Calendar");
    calendars.push(parseCalendar(b, hoursPerDay));
  }

  function task(b: string) {
    if (!hasProject) return;
    taskBlocks += 1;
    collectUnsupported(b, MAPPED_TASK, "task", unsupported, "Task");
    const t = parseTask(b, minutesPerDay);
    if (!t) return;
    if (
      t.constraintType != null &&
      t.constraintType !== 0 &&
      !(t.constraintType in { 1: 1, 2: 1, 3: 1, 4: 1, 5: 1, 6: 1, 7: 1 })
    ) {
      bump(
        unsupported,
        "task",
        `ConstraintType ${t.constraintType}`,
        t.constraintDate
      );
    }
    if (tasks.length >= maxTasks) {
      truncated += 1;
      return;
    }
    tasks.push(t);
  }

  /** What the old parser did right after its task pass (before resources). */
  function closeTasks() {
    if (tasksClosed) return;
    tasksClosed = true;
    if (!calendars.length) {
      calendars.push({
        uid: 1,
        name: "Standard",
        isBase: true,
        hoursPerDay,
        weekdays: DEFAULT_WEEKDAYS.slice(),
        exceptions: [],
      });
      warnings.push("No calendars in the file — using Mon–Fri Standard.");
    }
    // A recurring task is a summary over its occurrences. Project (and MPXJ)
    // also flag the occurrences themselves; those are normal tasks here. A
    // recurring row with no occurrences under it imports as a normal task.
    const flagged = tasks.map((t) => Boolean(t.recurring));
    tasks.forEach((t, i) => {
      if (!t.recurring) return;
      const next = tasks[i + 1];
      if (next && next.outlineLevel > t.outlineLevel) return;
      t.recurring = false;
      delete t.recurringData;
      let parent = i - 1;
      while (parent >= 0 && tasks[parent]!.outlineLevel >= t.outlineLevel) parent -= 1;
      if (parent >= 0 && flagged[parent]) return;
      bump(unsupported, "task", "Recurring tasks without occurrences (imported as one task)", t.name);
    });
    if (truncated) {
      warnings.push(`Stopped at ${maxTasks} tasks.`);
      bump(
        unsupported,
        "task",
        "truncated",
        `${truncated} tasks beyond the ${maxTasks} cap were not imported`
      );
    }
    if (!tasks.length) warnings.push("No tasks found in the XML.");
    const held = holdUnlinkedAutoStarts(tasks);
    if (held) {
      warnings.push(
        `${held} automatic ${held === 1 ? "task has" : "tasks have"} nothing before ${held === 1 ? "it" : "them"}: ${held === 1 ? "it keeps its" : "they keep their"} start from the file as "Start no earlier than", so ${held === 1 ? "it does" : "they do"} not move to this project's start.`
      );
    }
    if (
      tasks.length &&
      tasks.every((t) => !t.baselineStart && !t.baselineFinish)
    ) {
      warnings.push(
        "No BaselineStart/Finish in the file — current dates will be stored as the baseline. Slip appears after a date moves."
      );
    }
  }

  function resource(b: string) {
    if (!hasProject) return;
    closeTasks();
    resources.push(...[b].flatMap((b) => {
      const uid = num(tag(b, "UID"));
      const isNull = tag(b, "IsNull") === "1";
      // UID 0 / IsNull stubs are MSP chrome — do not inflate unsupported appendix.
      // Keep the unassigned sentinel (−65535) even when IsNull=1.
      const skipStub =
        uid === 0 || (isNull && !isMspUnassignedResourceUid(uid));
      if (!skipStub) {
        collectUnsupported(
          b,
          MAPPED_RESOURCE,
          "resource",
          unsupported,
          "Resource"
        );
      }
      if (skipStub) return [];
      if (isMspUnassignedResourceUid(uid)) {
        return [makeUnassignedResource()];
      }
      const own = resourceOwnTags(b);
      const typeRaw = tag(own, "Type");
      const typeNum = num(typeRaw, 1);
      const rName = mspResourceDisplayName(
        tag(own, "Name"),
        tag(own, "Initials"),
        typeRaw,
        typeNum,
        uid
      );
      const rates = parseRateTable(b) ?? [];
      const otherRates = parseOtherRateTables(b);
      const availability = parseAvailabilityPeriods(b);
      const overtime = tag(own, "OvertimeRate");
      return [
        {
          uid,
          name: rName,
          type: (typeNum === 0
            ? "material"
            : typeNum === 2
              ? "cost"
              : "work") as CanonicalSchedule["resources"][number]["type"],
          calendarUid: tag(own, "CalendarUID") ? num(tag(own, "CalendarUID")) : null,
          maxUnits:
            tag(own, "MaxUnits") != null ? num(tag(own, "MaxUnits"), 1) : null,
          standardRate:
            tag(own, "StandardRate") != null ? num(tag(own, "StandardRate")) : null,
          overtimeRate: overtime != null && overtime !== "" ? num(overtime) : null,
          costPerUse: mspMoney(tag(own, "CostPerUse")),
          ...(rates.length ? { rates } : {}),
          ...(otherRates ? { otherRates } : {}),
          ...(availability && typeNum === 1 ? { availability } : {}),
        },
      ];
    }));
  }

  function assignment(b: string) {
    if (!hasProject) return;
    closeTasks();
    collectUnsupported(
      b.replace(/<TimephasedData(?:\s[^>]*)?>[\s\S]*?<\/TimephasedData>/g, "<TimephasedData></TimephasedData>"),
      MAPPED_ASSIGNMENT,
      "assignment",
      unsupported,
      "Assignment"
    );
    const own = ownTags(b);
    const contour = tag(own, "WorkContour");
    slimAssignments.push({
      taskUid: num(tag(b, "TaskUID")),
      resourceUid: num(tag(b, "ResourceUID")),
      workHours: mspWorkHours(tag(own, "Work"), hoursPerDay),
      otRaw: mspWorkHours(tag(own, "OvertimeWork"), hoursPerDay),
      unitsRaw: tag(b, "Units"),
      contourRaw: contour,
      rateTableRaw: tag(own, "CostRateTable"),
      ranges: blocks(b, "TimephasedData").map((td) => ({
        type: num(tag(td, "Type"), 0),
        start: tag(td, "Start") ?? "",
        finish: tag(td, "Finish") ?? "",
        hours: mspWorkHours(tag(td, "Value"), hoursPerDay) ?? 0,
      })),
    });
  }

  function finish(): CanonicalSchedule {
    if (!headDone) head("");
    if (!hasProject) {
      return {
        format: "msp_xml",
        name: "",
        minutesPerDay: 480,
        projectCalendarUid: null,
        tasks: [],
        calendars: [],
        resources: [],
        assignments: [],
        mapping: MSP_FIELD_MAP,
        unsupported: [],
        recomputed: RECOMPUTED,
        warnings: ["No <Project> root — is this an MS Project XML (MSPDI) file?"],
      };
    }
    closeTasks();
    const resourceUids = new Set(resources.map((r) => r.uid));
    // Hours by day: read on the days the app will spread the assignment on
    // (lib/schedule/overallocation.ts workingDayTest, with these calendars).
    const calByUid = new Map(calendars.map((c) => [c.uid, c]));
    const projectCal =
      (projectCalendarUid != null ? calByUid.get(projectCalendarUid) : undefined) ??
      calendars.find((c) => c.isBase) ??
      calendars[0] ??
      null;
    const resCalByUid = new Map(resources.map((r) => [r.uid, r.calendarUid]));
    const taskByUid = new Map(tasks.map((t) => [t.uid, t]));
    const worksFor = (task: CanonicalTask, resourceUid: number) => {
      const resCalUid = resCalByUid.get(resourceUid);
      const res = resCalUid != null ? (calByUid.get(resCalUid) ?? null) : null;
      const own = task.calendarUid != null ? (calByUid.get(task.calendarUid) ?? null) : null;
      if (res && own) return (d: string) => isWorkingDay(d, res) && isWorkingDay(d, own);
      if (res) return (d: string) => isWorkingDay(d, res);
      const cal = own ?? projectCal;
      return (d: string) => isWorkingDay(d, cal);
    };
    // Split tasks: a stretch inside a task where no assignment has any work is
    // a pause (timephased-xml.ts piecesFromTimephased). Only tasks whose every
    // assignment with work has hours by day that add up can say; the rest
    // stay as the file's dates say (segments absent).
    const hoursByTask = new Map<
      number,
      { works: (d: string) => boolean; days: { date: string; hours: number }[] }[] | null
    >();
    for (const b of slimAssignments) {
      const taskUid = b.taskUid;
      const resourceUid = b.resourceUid;
      const task = taskByUid.get(taskUid);
      if (!task?.start || resourceUid === 0 || hoursByTask.get(taskUid) === null) continue;
      const workHours = b.workHours;
      if (!(workHours != null && workHours > 0)) continue;
      const ranges = b.ranges;
      if (!ranges.length || !timephasedMatchesWork(rangesTotal(ranges), workHours)) {
        hoursByTask.set(taskUid, null);
        continue;
      }
      const works = worksFor(task, resourceUid);
      const list = hoursByTask.get(taskUid) ?? [];
      list.push({ works, days: rangesToDays(ranges, works) });
      hoursByTask.set(taskUid, list);
    }
    for (const [uid, list] of hoursByTask) {
      const task = taskByUid.get(uid);
      if (!task?.start || !list || task.summary || task.milestone) continue;
      const own = task.calendarUid != null ? (calByUid.get(task.calendarUid) ?? null) : null;
      const taskCal = own ?? projectCal;
      task.segments = piecesFromTimephased(
        { start: task.start, finish: task.finish },
        (d) => isWorkingDay(d, taskCal),
        list
      );
    }
    let timephasedMismatch = 0;
    const shapeOf = (
      b: SlimAssignment,
      taskUid: number,
      resourceUid: number,
      workHours: number | null
    ): { contour?: Contour; days?: { date: string; hours: number }[] } => {
      const contour = contourFromMsp(
        b.contourRaw != null ? num(b.contourRaw, -1) : null
      );
      const out: { contour?: Contour; days?: { date: string; hours: number }[] } =
        contour && contour !== "flat" ? { contour } : {};
      const ranges = b.ranges;
      const task = taskByUid.get(taskUid);
      if (!ranges.length || !task?.start) return out;
      if (!timephasedMatchesWork(rangesTotal(ranges), workHours)) {
        if (rangesTotal(ranges) > 0) timephasedMismatch += 1;
        return out;
      }
      const works = worksFor(task, resourceUid);
      // A split task's hours fall only in its pieces.
      const { working } = assignmentDays(
        { start: task.start, finish: task.finish, segments: task.segments?.length ? task.segments : null },
        works
      );
      const days = typedDaysFromTimephased(rangesToDays(ranges, works), {
        contour: contourOf(contour),
        working,
      });
      if (days.length) out.days = days;
      return out;
    };
    let droppedMissingResource = 0;
    const missingResourceSamples = new Set<number>();
    let unassignedAssignmentCount = 0;
    const assignments = slimAssignments.flatMap((b) => {
      const taskUid = b.taskUid;
      const resourceUid = b.resourceUid;
      const workHours = b.workHours;
      const otRaw = b.otRaw;
      const overtime =
        otRaw != null && otRaw > 0 ? { overtimeHours: workHours != null ? Math.min(otRaw, workHours) : otRaw } : {};
      const tableNum = num(b.rateTableRaw, 0);
      const rateTable = tableNum >= 1 && tableNum <= 4 ? { rateTable: OTHER_TABLES[tableNum - 1]! } : {};
      // ResourceUID 0 is junk; −65535 is the unassigned sentinel (truthy — keep).
      if (!taskUid || resourceUid === 0) return [];
      if (isMspUnassignedResourceUid(resourceUid)) {
        unassignedAssignmentCount += 1;
        if (!resourceUids.has(MSP_UNASSIGNED_RESOURCE_UID)) {
          resources.push(makeUnassignedResource());
          resourceUids.add(MSP_UNASSIGNED_RESOURCE_UID);
        }
        return [
          {
            taskUid,
            resourceUid: MSP_UNASSIGNED_RESOURCE_UID,
            units: num(b.unitsRaw, 1) || 1,
            workHours,
            ...overtime,
            ...shapeOf(b, taskUid, MSP_UNASSIGNED_RESOURCE_UID, workHours),
          },
        ];
      }
      if (!resourceUids.has(resourceUid)) {
        droppedMissingResource += 1;
        if (missingResourceSamples.size < 8) {
          missingResourceSamples.add(resourceUid);
        }
        return [];
      }
      return [
        {
          taskUid,
          resourceUid,
          units: num(b.unitsRaw, 1) || 1,
          workHours,
          ...overtime,
          ...rateTable,
          ...shapeOf(b, taskUid, resourceUid, workHours),
        },
      ];
    });
    shareMspOvertime(tasks, resources, assignments);
    if (unassignedAssignmentCount > 0) {
      warnings.push(
        `${unassignedAssignmentCount} assignment(s) use Microsoft Project’s unassigned resource (ResourceUID ${MSP_UNASSIGNED_RESOURCE_UID}); imported as schedule resource “${MSP_UNASSIGNED_RESOURCE_NAME}” (units kept; no user assignee).`
      );
    }
    if (timephasedMismatch > 0) {
      warnings.push(
        `${timephasedMismatch} assignment(s) have hours by day that do not add up to their work; their contour is used instead.`
      );
    }
    if (droppedMissingResource > 0) {
      const sample = [...missingResourceSamples].join(", ");
      warnings.push(
        `${droppedMissingResource} assignment(s) reference missing resource UID(s): ${sample}. Those assignments were skipped (not the MSP unassigned sentinel ${MSP_UNASSIGNED_RESOURCE_UID}).`
      );
    }

    tasks.sort((a, b) => a.id - b.id || a.uid - b.uid);
    const name =
      mspProjectDisplayName(
        tag(projectHead, "Title"),
        tag(projectHead, "Name"),
        mspOutlineDisplayName(tasks)
      ) ?? "";

    resolveLagNotes(tasks, unsupported);

    // Values of defined custom fields go under the field's key, as pm-tu stores them.
    if (fieldDefs?.keyById.size) {
      const defByKey = new Map(fieldDefs.defs.map((d) => [d.key, d]));
      for (const t of tasks) {
        const next: Record<string, string> = {};
        for (const [k, v] of Object.entries(t.customFields)) {
          const m = /^Field(\d+)$/.exec(k);
          const key = m ? fieldDefs.keyById.get(m[1]!) : undefined;
          const def = key ? defByKey.get(key) : undefined;
          if (def) next[def.key] = storedFromMsp(def, v, minutesPerDay);
          else next[k] = v;
        }
        t.customFields = next;
      }
    }

    return {
      format: "msp_xml",
      name,
      minutesPerDay,
      projectCalendarUid,
      tasks,
      calendars,
      resources,
      assignments,
      mapping: MSP_FIELD_MAP,
      unsupported: unsupported.sort(
        (a, b) => b.count - a.count || a.field.localeCompare(b.field)
      ),
      recomputed: RECOMPUTED,
      warnings,
      ...(statusDate ? { statusDate } : {}),
      ...(fieldDefs?.defs.length ? { customFieldDefs: fieldDefs.defs } : {}),
    };
  }

  return {
    head,
    block(kind: MspBlockKind, b: string) {
      if (kind === "Calendar") calendar(b);
      else if (kind === "Task") task(b);
      else if (kind === "Resource") resource(b);
      else assignment(b);
    },
    finish,
    /** Task blocks seen so far (progress). */
    taskCount: () => taskBlocks,
  };
}

const MSP_HEAD_END = /<(Calendars|Tasks|Resources|Assignments)>/i;
const MSP_BLOCK_OPEN = /<(Calendar|Task|Resource|Assignment)(?:\s[^>]*)?>/g;
/** A Project XML header past this is not a header (a file with no sections). */
const MSP_HEAD_MAX_CHARS = 64 * 1024 * 1024;
/** One record past this is refused (a real Task or Assignment is kilobytes). */
const MSP_BLOCK_MAX_CHARS = 64 * 1024 * 1024;

/**
 * Cuts Project XML text into the header and record blocks, as it arrives
 * (1.27.0). Finds exactly what the old whole-file regexes found: the header
 * is everything before the first <Calendars>/<Tasks>/<Resources>/
 * <Assignments>; a block runs from <Task …> to the first </Task> after it.
 * Text is namespace-stripped in pieces that never split a tag, so
 * `<msp:Task>` reads as `<Task>` wherever a chunk boundary falls.
 */
export function createMspScanner(sink: {
  head(text: string): void;
  block(kind: MspBlockKind, text: string): void;
}) {
  let pending = "";
  let buf = "";
  let started = false;
  let headDone = false;
  /** Where to resume looking for the header end / the open block's close. */
  let searchFrom = 0;
  let open: { kind: MspBlockKind; at: number; bodyFrom: number } | null = null;

  const fail = (msg: string) => {
    throw new Error(msg);
  };

  function scanBlocks(text: string, from: number): number {
    // Returns the index up to which `text` is consumed.
    let pos = from;
    for (;;) {
      if (open) {
        const close = `</${open.kind}>`;
        const k = text.indexOf(close, Math.max(open.bodyFrom, searchFrom));
        if (k < 0) {
          if (text.length - open.at > MSP_BLOCK_MAX_CHARS) {
            fail(`A <${open.kind}> record in this file is larger than ${MSP_BLOCK_MAX_CHARS / 1024 / 1024} MB.`);
          }
          searchFrom = Math.max(open.bodyFrom, text.length - close.length);
          return open.at;
        }
        sink.block(open.kind, text.slice(open.at, k + close.length));
        pos = k + close.length;
        open = null;
        searchFrom = 0;
        continue;
      }
      MSP_BLOCK_OPEN.lastIndex = pos;
      const m = MSP_BLOCK_OPEN.exec(text);
      if (!m) return text.length;
      open = { kind: m[1] as MspBlockKind, at: m.index, bodyFrom: m.index + m[0].length };
      searchFrom = 0;
    }
  }

  function pump(final: boolean) {
    if (!headDone) {
      const m = MSP_HEAD_END.exec(buf);
      if (!m) {
        if (!final) {
          if (buf.length > MSP_HEAD_MAX_CHARS) {
            fail("This XML has no <Tasks> section in its first 64 MB. Is it a Microsoft Project XML file?");
          }
          return;
        }
        // No sections at all: the whole text is the header, and the old
        // parser still found records anywhere in it.
        headDone = true;
        sink.head(buf);
        scanBlocks(buf, 0);
        buf = "";
        return;
      }
      headDone = true;
      const headText = buf.slice(0, m.index);
      sink.head(headText);
      // Stray records before the first section (the old regexes saw them too).
      if (MSP_BLOCK_OPEN.test(headText)) {
        open = null;
        scanBlocks(headText, 0);
        open = null;
      }
      buf = buf.slice(m.index);
    }
    const used = scanBlocks(buf, 0);
    // Keep only an unfinished block; rebase its offsets.
    if (open) {
      const shift = open.at;
      buf = buf.slice(shift);
      open = { ...open, at: 0, bodyFrom: open.bodyFrom - shift };
      searchFrom = Math.max(0, searchFrom - shift);
    } else {
      buf = buf.slice(used);
    }
  }

  return {
    feed(chunk: string) {
      if (!chunk) return;
      let text = chunk;
      if (!started) {
        started = true;
        text = text.replace(/^﻿/, "");
      }
      pending += text;
      // Strip namespaces only up to the last tag that is complete.
      const lt = pending.lastIndexOf("<");
      const cut = lt >= 0 && pending.indexOf(">", lt) < 0 ? lt : pending.length;
      if (cut === 0) return;
      buf += pending.slice(0, cut).replace(/(<\/?)[\w.-]+:/g, "$1");
      pending = pending.slice(cut);
      pump(false);
    },
    end() {
      if (pending) {
        buf += pending.replace(/(<\/?)[\w.-]+:/g, "$1");
        pending = "";
      }
      pump(true);
      // An open block with no close is not a record (the old regex skipped it).
      open = null;
      buf = "";
    },
  };
}

export function parseMspProject(
  text: string,
  opts?: { maxTasks?: number }
): CanonicalSchedule {
  const builder = createMspBuilder(opts);
  const scanner = createMspScanner(builder);
  scanner.feed(text);
  scanner.end();
  return builder.finish();
}

/** Decoder for a Project XML byte stream (UTF-8, or UTF-16 by its BOM). */
export function mspTextDecoder(firstBytes: Uint8Array) {
  if (firstBytes[0] === 0xff && firstBytes[1] === 0xfe) return new TextDecoder("utf-16le");
  if (firstBytes[0] === 0xfe && firstBytes[1] === 0xff) return new TextDecoder("utf-16be");
  return new TextDecoder("utf-8");
}

/**
 * Parse Project XML from a byte stream (a file on disk) without holding it
 * whole (1.27.0). Yields to the event loop between chunks so other requests
 * on this worker keep being served; `signal` stops it between chunks.
 */
export async function parseMspProjectStream(
  source: AsyncIterable<Uint8Array>,
  opts?: {
    maxTasks?: number;
    signal?: AbortSignal;
    onProgress?: (p: { bytes: number; tasks: number }) => void;
  }
): Promise<CanonicalSchedule> {
  const builder = createMspBuilder(opts);
  const scanner = createMspScanner(builder);
  let decoder: TextDecoder | null = null;
  let bytes = 0;
  for await (const chunk of source) {
    opts?.signal?.throwIfAborted();
    decoder ??= mspTextDecoder(chunk);
    bytes += chunk.byteLength;
    scanner.feed(decoder.decode(chunk, { stream: true }));
    opts?.onProgress?.({ bytes, tasks: builder.taskCount() });
  }
  if (decoder) scanner.feed(decoder.decode());
  scanner.end();
  opts?.signal?.throwIfAborted();
  return builder.finish();
}

function isoDateTime(iso: string | null, hours = "08:00:00") {
  if (!iso) return "";
  return `${iso}T${hours}`;
}

/** "13:00" → "13:00:00"; none → the fallback (the day's 08:00 / 17:00). */
function timeTag(time: string | null | undefined, fallback: string): string {
  return time && /^\d{2}:\d{2}$/.test(time) ? `${time}:00` : fallback;
}

/**
 * An elapsed task's `<Finish>` (1.36): one that runs to the end of its last
 * day finishes at the next midnight, as Project writes it.
 */
function elapsedFinishTag(t: { elapsed?: boolean; end_date: string | null; end_time?: string | null }): string | null {
  if (!t.elapsed || !t.end_date) return null;
  const end = t.end_time && /^\d{2}:\d{2}$/.test(t.end_time) && t.end_time !== "24:00" ? t.end_time : null;
  if (end) return `${t.end_date}T${end}:00`;
  const next = new Date(Date.parse(`${t.end_date.slice(0, 10)}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  return `${next}T00:00:00`;
}

/** A part-day task's `<Duration>` from its working hours (1.25): "PT4H30M0S". */
function hoursDurationTag(hours: number): string {
  const total = Math.max(0, Math.round(hours * 60));
  return `PT${Math.floor(total / 60)}H${total % 60}M0S`;
}

/** A split task's duration: its pieces' days, without the pauses. */
function splitDurationTag(pieces: readonly { start: string; finish: string }[], hoursPerDay: number) {
  let days = 0;
  for (const p of pieces) {
    const a = Date.parse(`${p.start.slice(0, 10)}T00:00:00Z`);
    const b = Date.parse(`${p.finish.slice(0, 10)}T00:00:00Z`);
    if (Number.isFinite(a) && Number.isFinite(b)) days += Math.max(0, Math.round((b - a) / 86_400_000) + 1);
  }
  return `PT${days * hoursPerDay}H0M0S`;
}

function durationTag(
  start: string | null,
  end: string | null,
  hoursPerDay: number
) {
  if (!start || !end) return "PT0H0M0S";
  const a = Date.parse(`${start}T00:00:00Z`);
  const b = Date.parse(`${end}T00:00:00Z`);
  const days = Math.max(0, Math.round((b - a) / 86_400_000) + 1);
  return `PT${days * hoursPerDay}H0M0S`;
}

export type ExportInput = {
  projectName: string;
  minutesPerDay?: number;
  tasks: {
    id: string;
    title: string;
    description: string;
    start_date: string | null;
    end_date: string | null;
    progress: number;
    priority: TaskPriority;
    parent_id: string | null;
    wbs?: string;
    outlineLevel: number;
    milestone: boolean;
    summary: boolean;
    calendarUid?: number;
    dependencies: {
      predUid: number;
      type: DependencyType | null;
      lag_days: number | null;
      /** A lag given in hours (1.25): written as `<LagFormat>` 5 (hours). */
      lag_hours?: number | null;
      /** "ed"/"eh": an elapsed lag (1.36), `lag_hours` in clock hours (formats 8 and 6). */
      lag_unit?: "ed" | "eh" | null;
    }[];
    /** Part-day times (1.25), "HH:MM"; absent = the day's 08:00 / 17:00. */
    start_time?: string | null;
    end_time?: string | null;
    actual_start_time?: string | null;
    actual_finish_time?: string | null;
    /** Working hours from start to finish of a task with times (its `<Duration>`); clock hours when elapsed. */
    duration_hours?: number | null;
    /** An elapsed duration (1.36): `<DurationFormat>` 8 (ed) or 6 (eh), and midnight edges. */
    elapsed?: boolean;
    baseline_start: string | null;
    baseline_due: string | null;
    /**
     * Project's baselines (1.38): Baseline (0) and Baseline 1–10 with dates,
     * duration (working hours), work and cost. When given, written in place
     * of `baseline_start` / `baseline_due`.
     */
    baselines?: MspExportBaseline[];
    constraint_type?: string | null;
    constraint_date?: string | null;
    /** Deadline (YYYY-MM-DD); written as `<Deadline>` at the end of that day. */
    deadline?: string | null;
    /** Total cost (currency units): resources × rates, else the task's own figure. */
    cost_amount?: number | null;
    /** The part of the cost that is the task's own figure (Microsoft Project FixedCost). */
    fixed_cost?: number | null;
    actual_start?: string | null;
    actual_finish?: string | null;
    /** Null = fixed_duration (the app default). */
    effort_type?: EffortType | null;
    effort_driven?: boolean | null;
    work_hours?: number | null;
    /** Planned overtime hours (its assignments' total): `<OvertimeWork>`. */
    overtime_hours?: number | null;
    /** Null = manual for a task, automatic (rolls up) for a summary: `<Manual>`. */
    schedule_mode?: "manual" | "auto" | null;
    /** Working days: `<LevelingDelay>` (format 7, days). */
    leveling_delay?: number | null;
    /** Project's Priority, 0–1000 (1.41); null = from `priority`. */
    level_priority?: number | null;
    /** Project's Active = No (1.45): `<Active>0</Active>`. */
    inactive?: boolean | null;
    /**
     * A recurring task's summary: written as `<Recurring>1</Recurring>`,
     * with its occurrences as its subtasks (what Project itself writes).
     */
    recurring?: boolean;
    /**
     * A split task's pieces: its assignments' hours by day go out with a
     * zero-work record over each pause, and its duration leaves the pauses out.
     */
    segments?: { start: string; finish: string }[] | null;
    uid: number;
  }[];
  calendars: CanonicalCalendar[];
  resources: {
    uid: number;
    name: string;
    type: "work" | "material" | "cost";
    /** The rate in force today (per hour, or per unit for materials). */
    standardRate?: number | null;
    overtimeRate?: number | null;
    costPerUse?: number | null;
    /** Rate table A, oldest first; the first row applies from the start. */
    rates?: CanonicalRate[];
    /** Rate tables B–E (1.40). */
    otherRates?: Partial<Record<"B" | "C" | "D" | "E", CanonicalRate[]>>;
    /** Work resources: Max units (1 = 100%); written when not 100% (1.40). */
    maxUnits?: number | null;
    /** Units over time (1.40); null dates = open. */
    availability?: readonly { from: string | null; to: string | null; units: number }[] | null;
  }[];
  assignments: {
    taskUid: number;
    resourceUid: number;
    units: number;
    workHours?: number | null;
    /** Planned overtime within the work: `<OvertimeWork>`. */
    overtimeHours?: number | null;
    /** Cost-loaded cost of this assignment (currency units). */
    cost?: number | null;
    /** Rate table A–E (1.40): `<CostRateTable>`; A writes nothing. */
    rateTable?: string | null;
    /** Work contour; null/flat writes nothing unless `days` is given. */
    contour?: Contour | string | null;
    /**
     * Hours by day for an assignment edited by hand: written as
     * `<TimephasedData>` with `<WorkContour>` 8 (Contoured).
     */
    days?: { date: string; hours: number }[] | null;
    /**
     * Hours by day of a split task's assignment that is not edited by hand
     * (its contour spread over the pieces): written as `<TimephasedData>`
     * with the pauses, keeping its own contour.
     */
    splitDays?: { date: string; hours: number }[] | null;
  }[];
  /**
   * UID of the project's own calendar (Project Information › Calendar).
   * Absent: the first calendar marked `isBase`, else the first calendar.
   */
  projectCalendarUid?: number;
  /**
   * Custom task fields (1.22): written as `<ExtendedAttributes>`, with each
   * task's values (typed-in, or worked out by the formula) keyed by task id.
   */
  customFields?: {
    defs: ExportFieldDef[];
    values: Readonly<Record<string, Readonly<Record<string, WireValue>>>>;
  };
};

export function exportMspXml(input: ExportInput): string {
  const minutes = input.minutesPerDay ?? 480;
  // The project's calendar, by its own UID (1.34): always writing 1 sent
  // Project to whichever calendar happened to have UID 1.
  const projectCalendarUid =
    input.projectCalendarUid ??
    input.calendars.find((c) => c.isBase)?.uid ??
    input.calendars[0]?.uid ??
    1;
  const fieldSlots = allocateMspFields(input.customFields?.defs ?? []).slots;
  const hours = minutes / 60;
  // A schedule with no calendar (a CSV import) gets Project's Standard one,
  // so the project's <CalendarUID> names a calendar in the file (1.34).
  const calendarsOut: CanonicalCalendar[] = input.calendars.length
    ? input.calendars
    : [{ uid: projectCalendarUid, name: "Standard", isBase: true, hoursPerDay: hours, weekdays: DEFAULT_WEEKDAYS.slice(), exceptions: [] }];
  const calXml = calendarsOut
    .map((c) => {
      // Shift hours (release H): written only for a calendar that has them,
      // so a day-based calendar exports exactly as before.
      const times = normalizeWeekTimes(c.workingTimes);
      const days = c.weekdays
        .map(
          (working, i) => `        <WeekDay>
          <DayType>${i + 1}</DayType>
          <DayWorking>${working ? 1 : 0}</DayWorking>${times && working ? workingTimesXml(times[i] ?? [], "          ") : ""}
        </WeekDay>`
        )
        .join("\n");
      const ex = c.exceptions
        .map(
          (e) => `        <Exception>
          <TimePeriod>
            <FromDate>${isoDateTime(e.date)}</FromDate>
            <ToDate>${isoDateTime(e.date, "17:00:00")}</ToDate>
          </TimePeriod>
          <Name>${esc(e.name)}</Name>
          <DayWorking>${e.working ? 1 : 0}</DayWorking>${e.working && e.times?.length ? workingTimesXml(e.times, "          ") : ""}
        </Exception>`
        )
        .join("\n");
      // Every calendar goes out as a base calendar (1.34): tasks use them,
      // and Project only lets a task use a base calendar. Before, all but
      // the project calendar were written as resource calendars with no
      // base, so their tasks could open on the project calendar.
      return `      <Calendar>
        <UID>${c.uid}</UID>
        <Name>${esc(c.name)}</Name>
        <IsBaseCalendar>1</IsBaseCalendar>
        <WeekDays>
${days}
        </WeekDays>${ex ? `\n        <Exceptions>\n${ex}\n        </Exceptions>` : ""}
      </Calendar>`;
    })
    .join("\n");

  const taskXml = input.tasks
    // <ID> is the row number MS Project sorts by; UIDs are not in outline
    // order (GanttProject ids, tasks added later), so writing UID as ID made
    // exported files open scrambled.
    .map((t, rowIndex) => {
      const preds = t.dependencies
        .map((d) => {
          // Hour lags (1.25) go out in hours (format 5), elapsed ones (1.36)
          // in elapsed days (8) or hours (6), others in days.
          const hourLag = d.lag_hours != null && Number.isFinite(d.lag_hours);
          const elapsed = hourLag && (d.lag_unit === "ed" || d.lag_unit === "eh") ? d.lag_unit : null;
          const lag = hourLag
            ? Math.round(d.lag_hours! * 600)
            : Math.round((d.lag_days ?? 0) * minutes * 10);
          const format = elapsed === "ed" ? 8 : elapsed === "eh" ? 6 : hourLag ? 5 : 7;
          return `        <PredecessorLink>
          <PredecessorUID>${d.predUid}</PredecessorUID>
          <Type>${PRED_TO_MSP[d.type ?? "FS"]}</Type>
          <LinkLag>${lag}</LinkLag>
          <LagFormat>${format}</LagFormat>
        </PredecessorLink>`;
        })
        .join("\n");
      const notes = t.description
        ? `\n        <Notes>${esc(t.description)}</Notes>`
        : "";
      // ConstraintType, CalendarUID, ConstraintDate is the schema's order.
      const constraint = `\n        <ConstraintType>${CONSTRAINT_TO_MSP[constraintOf(t.constraint_type)]}</ConstraintType>${
        t.calendarUid != null
          ? `\n        <CalendarUID>${t.calendarUid}</CalendarUID>`
          : ""
      }${
        t.constraint_date
          ? `\n        <ConstraintDate>${isoDateTime(t.constraint_date)}</ConstraintDate>`
          : ""
      }`;
      // Project stores a deadline as the end of that working day.
      const deadline = t.deadline
        ? `\n        <Deadline>${isoDateTime(t.deadline.slice(0, 10), "17:00:00")}</Deadline>`
        : "";
      const fixedCost =
        t.fixed_cost != null && Number.isFinite(t.fixed_cost) && t.fixed_cost > 0
          ? `\n        <FixedCost>${mspMoneyTag(t.fixed_cost)}</FixedCost>`
          : "";
      const cost =
        t.cost_amount != null && Number.isFinite(t.cost_amount)
          ? `\n        <Cost>${mspMoneyTag(t.cost_amount)}</Cost>`
          : "";
      const actual =
        (t.actual_start
          ? `\n        <ActualStart>${isoDateTime(t.actual_start, timeTag(t.actual_start_time, "08:00:00"))}</ActualStart>`
          : "") +
        (t.actual_finish
          ? `\n        <ActualFinish>${isoDateTime(t.actual_finish, timeTag(t.actual_finish_time, "17:00:00"))}</ActualFinish>`
          : "");
      const base = baselinesXml(
        t.baselines ??
          (t.baseline_start || t.baseline_due
            ? [{ number: 0, start: t.baseline_start ?? t.baseline_due, finish: t.baseline_due ?? t.baseline_start }]
            : [])
      );
      const effortType = t.effort_type ?? "fixed_duration";
      const work =
        t.work_hours != null && Number.isFinite(t.work_hours) && t.work_hours > 0
          ? `\n        <Work>${mspWorkTag(t.work_hours)}</Work>`
          : "";
      const overtimeWork =
        t.overtime_hours != null && Number.isFinite(t.overtime_hours) && t.overtime_hours > 0
          ? `\n        <OvertimeWork>${mspWorkTag(t.overtime_hours)}</OvertimeWork>`
          : "";
      // Manual (1.23): a task with no mode is manual; a summary rolls up.
      const manual = (t.schedule_mode ?? (t.summary ? "auto" : "manual")) === "manual" ? 1 : 0;
      const levelingDelay =
        t.leveling_delay != null && Number.isFinite(t.leveling_delay) && t.leveling_delay > 0
          ? `\n        <LevelingDelay>${Math.round(t.leveling_delay * minutes * 10)}</LevelingDelay>\n        <LevelingDelayFormat>7</LevelingDelayFormat>`
          : "";
      // Children follow the MSPDI schema's sequence for Task (checked against
      // the schema in MPXJ's jar by roundtrip.test.ts): Project refuses or
      // misreads elements out of order. PredecessorLink, then
      // ExtendedAttribute, then Baseline close the task.
      return `      <Task>
        <UID>${t.uid}</UID>
        <ID>${rowIndex + 1}</ID>
        <Name>${esc(t.title)}</Name>
        <Active>${t.inactive ? 0 : 1}</Active>
        <Manual>${manual}</Manual>
        <Type>${effortTypeToMsp(effortType)}</Type>
        <WBS>${esc(t.wbs ?? String(t.outlineLevel))}</WBS>
        <OutlineLevel>${t.outlineLevel}</OutlineLevel>
        <Priority>${levelPriorityOf(t)}</Priority>
        <Start>${isoDateTime(t.start_date, timeTag(t.start_time, t.elapsed ? "00:00:00" : "08:00:00"))}</Start>
        <Finish>${elapsedFinishTag(t) ?? isoDateTime(t.end_date, timeTag(t.end_time, "17:00:00"))}</Finish>
        <Duration>${
          t.segments && t.segments.length >= 2
            ? splitDurationTag(t.segments, hours)
            : t.duration_hours != null && Number.isFinite(t.duration_hours)
              ? hoursDurationTag(t.duration_hours)
              : durationTag(t.start_date, t.end_date, hours)
        }</Duration>${
          t.elapsed && t.duration_hours != null
            ? `\n        <DurationFormat>${Math.abs(t.duration_hours / 24 - Math.round(t.duration_hours / 24)) < 1e-6 ? 8 : 6}</DurationFormat>`
            : ""
        }${work}
        <EffortDriven>${t.effort_driven || effortType === "fixed_work" ? 1 : 0}</EffortDriven>${
          t.recurring && t.summary ? "\n        <Recurring>1</Recurring>" : ""
        }
        <Milestone>${t.milestone ? 1 : 0}</Milestone>
        <Summary>${t.summary ? 1 : 0}</Summary>${
          // Primavera (XER/PMXML via MPXJ) takes activity dates from the early
          // dates; without them every exported activity arrived dateless.
          t.start_date
            ? `\n        <EarlyStart>${isoDateTime(t.start_date)}</EarlyStart>`
            : ""
        }${
          t.end_date
            ? `\n        <EarlyFinish>${isoDateTime(t.end_date, "17:00:00")}</EarlyFinish>`
            : ""
        }${fixedCost}
        <PercentComplete>${Math.round(t.progress)}</PercentComplete>${cost}${overtimeWork}${actual}${constraint}${deadline}${levelingDelay}${notes}
${preds}${taskExtendedAttributesXml(fieldSlots, input.customFields?.values[t.id])}${base}
      </Task>`;
    })
    .join("\n");

  const resXml = input.resources
    .map((r) => {
      const type = r.type === "material" ? 0 : r.type === "cost" ? 2 : 1;
      // 2 = per hour; 8 = material rate (per unit).
      const format = r.type === "material" ? 8 : 2;
      const money = (n: number | null | undefined) => n != null && Number.isFinite(n);
      const perUse = money(r.costPerUse) ? mspMoneyTag(r.costPerUse!) : null;
      const tables: [number, readonly CanonicalRate[]][] =
        r.type === "cost"
          ? []
          : [
              [0, r.rates ?? []],
              ...(["B", "C", "D", "E"] as const).map((t, i) => [i + 1, r.otherRates?.[t] ?? []] as [number, readonly CanonicalRate[]]),
            ];
      const rateXml = tables
        .flatMap(([table, rates]) => rates.map((x, i) => ({ x, i, table, rates })))
        .map(({ x, i, table, rates }) => {
          const next = rates[i + 1]?.effectiveFrom;
          const to = next ? `${addIsoDays(next, -1)}T23:59:00` : MSP_RATES_END;
          return `          <Rate>
            <RatesFrom>${i === 0 || !x.effectiveFrom ? `${MSP_RATES_START}T00:00:00` : `${x.effectiveFrom}T00:00:00`}</RatesFrom>
            <RatesTo>${to}</RatesTo>
            <RateTable>${table}</RateTable>
            <StandardRate>${x.standardRate}</StandardRate>
            <StandardRateFormat>${format}</StandardRateFormat>${
              x.overtimeRate != null
                ? `\n            <OvertimeRate>${x.overtimeRate}</OvertimeRate>
            <OvertimeRateFormat>2</OvertimeRateFormat>`
                : ""
            }${perUse != null ? `\n            <CostPerUse>${perUse}</CostPerUse>` : ""}
          </Rate>`;
        })
        .join("\n");
      const periods = r.type === "work" ? (r.availability ?? []) : [];
      const availabilityXml = periods
        .map(
          (p) => `          <AvailabilityPeriod>
            <AvailableFrom>${p.from ? `${p.from}T00:00:00` : `${MSP_RATES_START}T00:00:00`}</AvailableFrom>
            <AvailableTo>${p.to ? `${p.to}T23:59:00` : MSP_RATES_END}</AvailableTo>
            <AvailableUnits>${p.units}</AvailableUnits>
          </AvailabilityPeriod>`
        )
        .join("\n");
      const fields = [
        r.type === "work" && r.maxUnits != null && Number.isFinite(r.maxUnits) && r.maxUnits > 0 && r.maxUnits !== 1
          ? `        <MaxUnits>${r.maxUnits}</MaxUnits>`
          : "",
        r.type !== "cost" && money(r.standardRate)
          ? `        <StandardRate>${r.standardRate}</StandardRate>\n        <StandardRateFormat>${format}</StandardRateFormat>`
          : "",
        r.type === "work" && money(r.overtimeRate)
          ? `        <OvertimeRate>${r.overtimeRate}</OvertimeRate>\n        <OvertimeRateFormat>2</OvertimeRateFormat>`
          : "",
        perUse != null ? `        <CostPerUse>${perUse}</CostPerUse>` : "",
        availabilityXml ? `        <AvailabilityPeriods>\n${availabilityXml}\n        </AvailabilityPeriods>` : "",
        rateXml ? `        <Rates>\n${rateXml}\n        </Rates>` : "",
      ].filter(Boolean);
      return `      <Resource>
        <UID>${r.uid}</UID>
        <ID>${r.uid}</ID>
        <Name>${esc(r.name)}</Name>
        <Type>${type}</Type>${fields.length ? `\n${fields.join("\n")}` : ""}
      </Resource>`;
    })
    .join("\n");

  const pausesByUid = new Map(
    input.tasks
      .filter((t) => t.segments && t.segments.length >= 2)
      .map((t) => [t.uid, pauseRanges(t.segments)])
  );
  const asgXml = input.assignments
    .map((a, i) => {
      const pauses = pausesByUid.get(a.taskUid) ?? [];
      const byDay = a.days?.length ? a.days : pauses.length && a.splitDays?.length ? a.splitDays : null;
      return `      <Assignment>
        <UID>${i + 1}</UID>
        <TaskUID>${a.taskUid}</TaskUID>
        <ResourceUID>${a.resourceUid}</ResourceUID>${
          // Schema order: Cost, CostRateTable, OvertimeWork, Units, Work, WorkContour.
          a.cost != null && Number.isFinite(a.cost)
            ? `\n        <Cost>${mspMoneyTag(a.cost)}</Cost>`
            : ""
        }${
          "BCDE".includes(a.rateTable ?? "-") && a.rateTable!.length === 1
            ? `\n        <CostRateTable>${"ABCDE".indexOf(a.rateTable!)}</CostRateTable>`
            : ""
        }${
          a.overtimeHours != null && Number.isFinite(a.overtimeHours) && a.overtimeHours > 0
            ? `\n        <OvertimeWork>${mspWorkTag(a.overtimeHours)}</OvertimeWork>`
            : ""
        }
        <Units>${a.units}</Units>${
          a.workHours != null && Number.isFinite(a.workHours)
            ? `\n        <Work>${mspWorkTag(a.workHours)}</Work>`
            : ""
        }${
          a.days?.length || contourOf(a.contour) !== "flat"
            ? `\n        <WorkContour>${contourToMsp(a.contour, Boolean(a.days?.length))}</WorkContour>`
            : ""
        }${byDay ? `\n${timephasedXml(i + 1, byDay, mspWorkTag, undefined, pauses)}` : ""}
      </Assignment>`;
    })
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Project xmlns="${MSP_NS}">
  <Name>${esc(input.projectName)}</Name>
  <Title>${esc(input.projectName)}</Title>
  <CalendarUID>${projectCalendarUid}</CalendarUID>
  <MinutesPerDay>${minutes}</MinutesPerDay>
${extendedAttributesXml(fieldSlots)}  <Calendars>
${calXml}
  </Calendars>
  <Tasks>
${taskXml}
  </Tasks>
  <Resources>
${resXml}
  </Resources>
  <Assignments>
${asgXml}
  </Assignments>
</Project>
`;
}

export function defaultWeekdays() {
  return DEFAULT_WEEKDAYS.slice();
}

/** Test/QA fixture covering mapped fields plus a few unsupported ones. */
export function sampleMspXml(stamp = "QA") {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Project xmlns="${MSP_NS}">
  <Name>MSP ${stamp}</Name>
  <Title>MSP ${stamp}</Title>
  <CalendarUID>1</CalendarUID>
  <MinutesPerDay>480</MinutesPerDay>
  <HoursPerDay>8</HoursPerDay>
  <CurrencyCode>USD</CurrencyCode>
  <Calendars>
    <Calendar>
      <UID>1</UID>
      <Name>Standard</Name>
      <IsBaseCalendar>1</IsBaseCalendar>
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
          <Name>Site holiday</Name>
          <TimePeriod>
            <FromDate>2026-03-30T00:00:00</FromDate>
            <ToDate>2026-03-30T23:59:00</ToDate>
          </TimePeriod>
          <DayWorking>0</DayWorking>
        </Exception>
      </Exceptions>
    </Calendar>
  </Calendars>
  <Tasks>
    <Task>
      <UID>0</UID><ID>0</ID><Name>MSP ${stamp}</Name><OutlineLevel>0</OutlineLevel><Summary>1</Summary>
    </Task>
    <Task>
      <UID>1</UID><ID>1</ID>
      <Name>${stamp} Civil</Name>
      <OutlineLevel>1</OutlineLevel>
      <WBS>1</WBS>
      <Summary>1</Summary>
      <Start>2026-02-02T08:00:00</Start>
      <Finish>2026-02-20T17:00:00</Finish>
      <PercentComplete>40</PercentComplete>
      <Priority>500</Priority>
      <Notes>Imported summary</Notes>
    </Task>
    <Task>
      <UID>2</UID><ID>2</ID>
      <Name>${stamp} Mobilise</Name>
      <OutlineLevel>2</OutlineLevel>
      <WBS>1.1</WBS>
      <Start>2026-02-02T08:00:00</Start>
      <Finish>2026-02-06T17:00:00</Finish>
      <PercentComplete>100</PercentComplete>
      <Priority>700</Priority>
      <Summary>0</Summary>
      <Milestone>0</Milestone>
      <Work>PT40H0M0S</Work>
      <Cost>1200000</Cost>
      <ActualStart>2026-02-02T08:00:00</ActualStart>
      <ActualFinish>2026-02-06T17:00:00</ActualFinish>
      <BaselineStart>2026-02-02T08:00:00</BaselineStart>
      <BaselineFinish>2026-02-06T17:00:00</BaselineFinish>
    </Task>
    <Task>
      <UID>3</UID><ID>3</ID>
      <Name>${stamp} Piling</Name>
      <OutlineLevel>2</OutlineLevel>
      <WBS>1.2</WBS>
      <Start>2026-02-09T08:00:00</Start>
      <Finish>2026-02-20T17:00:00</Finish>
      <PercentComplete>25</PercentComplete>
      <Priority>500</Priority>
      <ConstraintType>4</ConstraintType>
      <ConstraintDate>2026-02-09T08:00:00</ConstraintDate>
      <PredecessorLink>
        <PredecessorUID>2</PredecessorUID>
        <Type>1</Type>
        <LinkLag>0</LinkLag>
      </PredecessorLink>
      <EarlyStart>2026-02-09T08:00:00</EarlyStart>
      <Critical>1</Critical>
    </Task>
    <Task>
      <UID>4</UID><ID>4</ID>
      <Name>${stamp} Handover</Name>
      <OutlineLevel>1</OutlineLevel>
      <WBS>2</WBS>
      <Start>2026-02-23T08:00:00</Start>
      <Finish>2026-02-23T08:00:00</Finish>
      <PercentComplete>0</PercentComplete>
      <Milestone>1</Milestone>
      <PredecessorLink>
        <PredecessorUID>3</PredecessorUID>
        <Type>1</Type>
        <LinkLag>4800</LinkLag>
      </PredecessorLink>
    </Task>
  </Tasks>
  <Resources>
    <Resource><UID>0</UID><Name></Name></Resource>
    <Resource><UID>1</UID><Name>Site engineer</Name><Type>1</Type></Resource>
  </Resources>
  <Assignments>
    <Assignment><UID>1</UID><TaskUID>2</TaskUID><ResourceUID>1</ResourceUID><Units>1</Units></Assignment>
    <Assignment><UID>2</UID><TaskUID>3</TaskUID><ResourceUID>1</ResourceUID><Units>1</Units><Cost>800000</Cost></Assignment>
  </Assignments>
</Project>`;
}

/** Build export payload from live tasks (WBS = outline). */
export function tasksToExportShape(
  tasks: Task[],
  idToUid: Map<string, number>
) {
  const children = new Set(tasks.map((t) => t.parent_id).filter(Boolean));
  const byId = new Map(tasks.map((t) => [t.id, t]));
  function depth(t: Task) {
    let d = 1;
    let p = t.parent_id ? byId.get(t.parent_id) : null;
    const seen = new Set<string>();
    while (p && !seen.has(p.id)) {
      seen.add(p.id);
      d += 1;
      p = p.parent_id ? byId.get(p.parent_id) : null;
    }
    return d;
  }
  return tasks.map((t) => ({
    id: t.id,
    title: t.title,
    description: t.description,
    start_date: t.start_date,
    end_date: t.end_date,
    progress: t.progress,
    priority: t.priority,
    parent_id: t.parent_id,
    wbs: t.wbs_code ?? "",
    outlineLevel: depth(t),
    milestone:
      Boolean(t.milestone) ||
      // A one-day task with times (1.25) is work, not a milestone.
      (!!t.start_date && t.start_date === t.end_date && !t.start_time && !t.end_time),
    summary: children.has(t.id),
    dependencies: (t.dependencies ?? []).map((d) => ({
      predUid: idToUid.get(d.depends_on_task_id) ?? 0,
      type: d.type,
      lag_days: d.lag_days,
      ...(d.lag_unit === "h" && typeof d.lag_hours === "number" ? { lag_hours: d.lag_hours } : {}),
      ...((d.lag_unit === "ed" || d.lag_unit === "eh") && typeof d.lag_hours === "number"
        ? { lag_hours: d.lag_hours, lag_unit: d.lag_unit }
        : {}),
    })),
    ...(t.start_time ? { start_time: t.start_time } : {}),
    ...(t.end_time ? { end_time: t.end_time } : {}),
    ...(t.actual_start_time ? { actual_start_time: t.actual_start_time } : {}),
    ...(t.actual_finish_time ? { actual_finish_time: t.actual_finish_time } : {}),
    baseline_start: t.baseline_start ?? null,
    baseline_due: t.baseline_due ?? null,
    constraint_type: t.constraint_type ?? null,
    constraint_date: t.constraint_date ?? null,
    deadline: t.deadline ?? null,
    cost_amount: t.cost_amount ?? null,
    actual_start: t.actual_start ?? null,
    actual_finish: t.actual_finish ?? null,
    effort_type: t.effort_type ?? null,
    effort_driven: t.effort_driven ?? null,
    work_hours: t.work_hours ?? null,
    schedule_mode: t.schedule_mode ?? null,
    leveling_delay: t.leveling_delay ?? null,
    level_priority: t.level_priority ?? null,
    inactive: t.inactive ?? null,
    recurring: Boolean(t.recurrence_id) && t.occurrence_index == null && children.has(t.id),
    uid: idToUid.get(t.id) ?? 0,
  }));
}

export { EXPORT_STAYS_IN_PMTU } from "@/modules/schedule/import/types";
