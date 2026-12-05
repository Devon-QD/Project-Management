/**
 * The functions a formula may call: Microsoft Project's common ones, each
 * written here (nothing is handed to a JavaScript evaluator). Names are
 * case-insensitive. Lazy functions (IIf, Switch, Choose) evaluate only the
 * branch they pick, so `IIf([Duration]=0, 0, [Work]/[Duration])` is safe.
 */
import type { WorkAxis } from "@/lib/formula/calendar";
import { formatValue, roundHalfEven } from "@/lib/formula/format";
import {
  checkText,
  FDate,
  FormulaError,
  numberFromText,
  parseDateText,
  toBool,
  toDate,
  toNumber,
  toText,
  typeName,
  type FValue,
} from "@/lib/formula/values";

export type StaticType = "number" | "text" | "date" | "flag" | "any";

export type EvalEnv = {
  /** Today (day number): Now(), Date(), [Current Date]. */
  today: number;
  /** The project calendar, for ProjDateDiff / ProjDateAdd / ProjDateSub. */
  work: WorkAxis;
};

export type EvalState = {
  steps: number;
  max: number;
  env: EvalEnv;
};

/** A compiled piece of formula: its value for one row. */
export type Thunk = (row: number, st: EvalState) => FValue;

export type FnSpec = {
  name: string;
  min: number;
  max: number;
  returns: StaticType;
  /** One line for the formula box's help. */
  help: string;
  eager?: (args: FValue[], st: EvalState) => FValue;
  lazy?: (args: Thunk[], row: number, st: EvalState) => FValue;
};

const num = (v: FValue, fn: string) => toNumber(v, fn);

function needText(v: FValue): string {
  return toText(v);
}

function intArg(v: FValue, fn: string, what: string): number {
  const n = toNumber(v, fn);
  if (n == null) throw new FormulaError(`${fn} needs a number for ${what}, not nothing.`);
  return Math.trunc(n);
}

/** Position on the working-day axis: a Finish counts from the end of its day. */
function workPos(d: FDate, env: EvalEnv) {
  return env.work.index(d.end ? d.day + 1 : d.day);
}

const DAY_INTERVALS = new Set(["d", "y", "w"]);

function addMonths(d: FDate, months: number): FDate {
  const dt = new Date(d.day * 86_400_000);
  const y = dt.getUTCFullYear();
  const m = dt.getUTCMonth() + months;
  const target = new Date(Date.UTC(y, m, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  const day = Math.min(dt.getUTCDate(), last);
  return new FDate(Math.round(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), day) / 86_400_000), d.end);
}

function ymdOf(d: FDate) {
  const dt = new Date(d.day * 86_400_000);
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth(), d: dt.getUTCDate(), wd: dt.getUTCDay() };
}

function intervalOf(v: FValue, fn: string) {
  const s = toText(v).trim().toLowerCase();
  if (!["d", "y", "w", "ww", "m", "q", "yyyy", "h", "n"].includes(s)) {
    throw new FormulaError(`${fn} needs an interval: "d" (days), "ww" (weeks), "m" (months), "q" (quarters) or "yyyy" (years), not "${toText(v)}".`);
  }
  return s;
}

function minMax(args: FValue[], fn: string, pick: (a: number, b: number) => boolean): FValue {
  let best: FValue = null;
  let bestKey = 0;
  let dates: boolean | null = null;
  for (const a of args) {
    if (a === null) continue;
    const isDate = a instanceof FDate;
    if (dates === null) dates = isDate;
    else if (dates !== isDate) throw new FormulaError(`${fn} cannot compare dates with numbers.`);
    const key = isDate ? (a as FDate).day : (toNumber(a, fn) as number);
    if (best === null || pick(key, bestKey)) {
      best = isDate ? a : key;
      bestKey = key;
    }
  }
  return best;
}

const LIST: FnSpec[] = [
  {
    name: "IIf",
    min: 3,
    max: 3,
    returns: "any",
    help: "IIf(test, if true, if false)",
    lazy: (a, row, st) => (toBool(a[0]!(row, st)) ? a[1]!(row, st) : a[2]!(row, st)),
  },
  {
    name: "Switch",
    min: 2,
    max: 64,
    returns: "any",
    help: "Switch(test 1, value 1, test 2, value 2, …): the value of the first true test",
    lazy: (a, row, st) => {
      if (a.length % 2) throw new FormulaError("Switch needs pairs: a test, then its value.");
      for (let i = 0; i < a.length; i += 2) if (toBool(a[i]!(row, st))) return a[i + 1]!(row, st);
      return null;
    },
  },
  {
    name: "Choose",
    min: 2,
    max: 64,
    returns: "any",
    help: "Choose(n, first, second, …): the n-th value",
    lazy: (a, row, st) => {
      const n = toNumber(a[0]!(row, st), "Choose");
      if (n == null) return null;
      const i = Math.trunc(n);
      if (i < 1 || i >= a.length) return null;
      return a[i]!(row, st);
    },
  },
  {
    name: "Abs",
    min: 1,
    max: 1,
    returns: "number",
    help: "Abs(n): n without its sign",
    eager: ([v]) => {
      const n = num(v!, "Abs");
      return n == null ? null : Math.abs(n);
    },
  },
  {
    name: "Round",
    min: 1,
    max: 2,
    returns: "number",
    help: "Round(n, places): halves go to the even number, as in Project (Round(2.5) is 2)",
    eager: ([v, p]) => {
      const n = num(v!, "Round");
      if (n == null) return null;
      const places = p === undefined ? 0 : intArg(p, "Round", "the places");
      if (places < 0 || places > 10) throw new FormulaError("Round takes 0 to 10 decimal places.");
      return roundHalfEven(n, places);
    },
  },
  {
    name: "Int",
    min: 1,
    max: 1,
    returns: "number",
    help: "Int(n): the whole number at or below n (Int(-2.5) is -3)",
    eager: ([v]) => {
      const n = num(v!, "Int");
      return n == null ? null : Math.floor(n);
    },
  },
  {
    name: "Fix",
    min: 1,
    max: 1,
    returns: "number",
    help: "Fix(n): n with its decimals cut off (Fix(-2.5) is -2)",
    eager: ([v]) => {
      const n = num(v!, "Fix");
      return n == null ? null : Math.trunc(n);
    },
  },
  {
    name: "Sgn",
    min: 1,
    max: 1,
    returns: "number",
    help: "Sgn(n): 1, 0 or -1",
    eager: ([v]) => {
      const n = num(v!, "Sgn");
      return n == null ? null : Math.sign(n);
    },
  },
  {
    name: "Sqr",
    min: 1,
    max: 1,
    returns: "number",
    help: "Sqr(n): square root",
    eager: ([v]) => {
      const n = num(v!, "Sqr");
      if (n == null) return null;
      if (n < 0) throw new FormulaError("Sqr cannot take the square root of a negative number.");
      return Math.sqrt(n);
    },
  },
  {
    name: "Min",
    min: 1,
    max: 64,
    returns: "any",
    help: "Min(a, b, …): the smallest number or earliest date (blanks are skipped)",
    eager: (args) => minMax(args, "Min", (a, b) => a < b),
  },
  {
    name: "Max",
    min: 1,
    max: 64,
    returns: "any",
    help: "Max(a, b, …): the largest number or latest date (blanks are skipped)",
    eager: (args) => minMax(args, "Max", (a, b) => a > b),
  },
  {
    name: "Len",
    min: 1,
    max: 1,
    returns: "number",
    help: "Len(text): number of characters",
    eager: ([v]) => (v === null ? null : needText(v!).length),
  },
  {
    name: "Left",
    min: 2,
    max: 2,
    returns: "text",
    help: "Left(text, n): the first n characters",
    eager: ([v, n]) => {
      const k = intArg(n!, "Left", "how many characters");
      if (k < 0) throw new FormulaError("Left needs 0 or more characters.");
      return v === null ? null : needText(v!).slice(0, k);
    },
  },
  {
    name: "Right",
    min: 2,
    max: 2,
    returns: "text",
    help: "Right(text, n): the last n characters",
    eager: ([v, n]) => {
      const k = intArg(n!, "Right", "how many characters");
      if (k < 0) throw new FormulaError("Right needs 0 or more characters.");
      if (v === null) return null;
      const s = needText(v!);
      return k === 0 ? "" : s.slice(-k);
    },
  },
  {
    name: "Mid",
    min: 2,
    max: 3,
    returns: "text",
    help: "Mid(text, start, n): n characters from position start (1 = first)",
    eager: ([v, s, n]) => {
      const start = intArg(s!, "Mid", "the start");
      if (start < 1) throw new FormulaError("Mid starts at position 1 or later.");
      const len = n === undefined ? undefined : intArg(n, "Mid", "how many characters");
      if (len != null && len < 0) throw new FormulaError("Mid needs 0 or more characters.");
      if (v === null) return null;
      const text = needText(v!);
      return len == null ? text.slice(start - 1) : text.slice(start - 1, start - 1 + len);
    },
  },
  {
    name: "InStr",
    min: 2,
    max: 3,
    returns: "number",
    help: "InStr([start,] text, find): where find first appears (0 = not there); ignores case",
    eager: (args) => {
      let start = 1;
      let a = args;
      if (args.length === 3) {
        start = intArg(args[0]!, "InStr", "the start");
        if (start < 1) throw new FormulaError("InStr starts at position 1 or later.");
        a = args.slice(1);
      }
      if (a[0] === null || a[1] === null) return null;
      const hay = needText(a[0]!).toLowerCase();
      const needle = needText(a[1]!).toLowerCase();
      return hay.indexOf(needle, start - 1) + 1;
    },
  },
  {
    name: "Trim",
    min: 1,
    max: 1,
    returns: "text",
    help: "Trim(text): without spaces at either end",
    eager: ([v]) => (v === null ? null : needText(v!).trim()),
  },
  {
    name: "LTrim",
    min: 1,
    max: 1,
    returns: "text",
    help: "LTrim(text): without leading spaces",
    eager: ([v]) => (v === null ? null : needText(v!).replace(/^\s+/, "")),
  },
  {
    name: "RTrim",
    min: 1,
    max: 1,
    returns: "text",
    help: "RTrim(text): without trailing spaces",
    eager: ([v]) => (v === null ? null : needText(v!).replace(/\s+$/, "")),
  },
  {
    name: "UCase",
    min: 1,
    max: 1,
    returns: "text",
    help: "UCase(text): in capitals",
    eager: ([v]) => (v === null ? null : needText(v!).toUpperCase()),
  },
  {
    name: "LCase",
    min: 1,
    max: 1,
    returns: "text",
    help: "LCase(text): in small letters",
    eager: ([v]) => (v === null ? null : needText(v!).toLowerCase()),
  },
  {
    name: "Replace",
    min: 3,
    max: 3,
    returns: "text",
    help: "Replace(text, find, with): every find swapped for with",
    eager: ([v, f, w]) => {
      if (v === null) return null;
      const find = needText(f!);
      if (!find) return needText(v!);
      return checkText(needText(v!).split(find).join(needText(w!)));
    },
  },
  {
    name: "CStr",
    min: 1,
    max: 1,
    returns: "text",
    help: "CStr(value): as text",
    eager: ([v]) => needText(v!),
  },
  {
    name: "Val",
    min: 1,
    max: 1,
    returns: "number",
    help: "Val(text): the number at the start of the text (0 when none)",
    eager: ([v]) => {
      if (v === null) return 0;
      if (typeof v === "number") return v;
      const m = /^\s*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(needText(v!).replace(/,/g, ""));
      return m ? Number(m[0]) : 0;
    },
  },
  {
    name: "CDbl",
    min: 1,
    max: 1,
    returns: "number",
    help: "CDbl(value): as a number",
    eager: ([v]) => {
      const n = num(v!, "CDbl");
      if (n == null) throw new FormulaError("CDbl needs a value, not nothing.");
      return n;
    },
  },
  {
    name: "CInt",
    min: 1,
    max: 1,
    returns: "number",
    help: "CInt(value): as a whole number (halves go to the even number)",
    eager: ([v]) => {
      const n = num(v!, "CInt");
      if (n == null) throw new FormulaError("CInt needs a value, not nothing.");
      return roundHalfEven(n, 0);
    },
  },
  {
    name: "CBool",
    min: 1,
    max: 1,
    returns: "flag",
    help: "CBool(value): as Yes/No",
    eager: ([v]) => toBool(v!),
  },
  {
    name: "IsNumeric",
    min: 1,
    max: 1,
    returns: "flag",
    help: "IsNumeric(value): Yes when it reads as a number",
    eager: ([v]) =>
      typeof v === "number" || (typeof v === "string" && numberFromText(v) != null),
  },
  {
    name: "IsDate",
    min: 1,
    max: 1,
    returns: "flag",
    help: "IsDate(value): Yes when it reads as a date",
    eager: ([v]) => v instanceof FDate || (typeof v === "string" && parseDateText(v) != null),
  },
  {
    name: "IsNull",
    min: 1,
    max: 1,
    returns: "flag",
    help: "IsNull(value): Yes when it is empty or NA",
    eager: ([v]) => v === null,
  },
  {
    name: "Format",
    min: 1,
    max: 2,
    returns: "text",
    help: 'Format(value, "pattern"): "0.0", "#,##0", "0%", "dd/mm/yyyy", "d mmm", "Yes/No"',
    eager: ([v, f]) => checkText(f === undefined ? needText(v!) : formatValue(v!, needText(f))),
  },
  {
    name: "Now",
    min: 0,
    max: 0,
    returns: "date",
    help: "Now(): today",
    eager: (_a, st) => new FDate(st.env.today),
  },
  {
    name: "Date",
    min: 0,
    max: 0,
    returns: "date",
    help: "Date(): today",
    eager: (_a, st) => new FDate(st.env.today),
  },
  {
    name: "Year",
    min: 1,
    max: 1,
    returns: "number",
    help: "Year(date)",
    eager: ([v]) => {
      const d = toDate(v!, "Year");
      return d ? ymdOf(d).y : null;
    },
  },
  {
    name: "Month",
    min: 1,
    max: 1,
    returns: "number",
    help: "Month(date): 1 to 12",
    eager: ([v]) => {
      const d = toDate(v!, "Month");
      return d ? ymdOf(d).m + 1 : null;
    },
  },
  {
    name: "Day",
    min: 1,
    max: 1,
    returns: "number",
    help: "Day(date): day of the month",
    eager: ([v]) => {
      const d = toDate(v!, "Day");
      return d ? ymdOf(d).d : null;
    },
  },
  {
    name: "Weekday",
    min: 1,
    max: 1,
    returns: "number",
    help: "Weekday(date): 1 = Sunday … 7 = Saturday",
    eager: ([v]) => {
      const d = toDate(v!, "Weekday");
      return d ? ymdOf(d).wd + 1 : null;
    },
  },
  {
    name: "ProjDateValue",
    min: 1,
    max: 1,
    returns: "date",
    help: 'ProjDateValue("31/01/2026"): text as a date; ProjDateValue("NA") is no date',
    eager: ([v]) => toDate(v!, "ProjDateValue"),
  },
  {
    name: "DateValue",
    min: 1,
    max: 1,
    returns: "date",
    help: 'DateValue("2026-01-31"): text as a date',
    eager: ([v]) => toDate(v!, "DateValue"),
  },
  {
    name: "CDate",
    min: 1,
    max: 1,
    returns: "date",
    help: "CDate(value): as a date",
    eager: ([v]) => toDate(v!, "CDate"),
  },
  {
    name: "ProjDateDiff",
    min: 2,
    max: 3,
    returns: "number",
    help: "ProjDateDiff(from, to): working days between them on the project calendar (negative when to is earlier)",
    eager: ([a, b], st) => {
      const from = toDate(a!, "ProjDateDiff");
      const to = toDate(b!, "ProjDateDiff");
      if (!from || !to) return null;
      return workPos(to, st.env) - workPos(from, st.env);
    },
  },
  {
    name: "ProjDateAdd",
    min: 2,
    max: 3,
    returns: "date",
    help: "ProjDateAdd(date, days): the date that many working days later on the project calendar",
    eager: ([a, b], st) => {
      const d = toDate(a!, "ProjDateAdd");
      const n = num(b!, "ProjDateAdd");
      if (!d || n == null) return null;
      return projDateShift(d, Math.round(n), st.env);
    },
  },
  {
    name: "ProjDateSub",
    min: 2,
    max: 3,
    returns: "date",
    help: "ProjDateSub(date, days): the date that many working days earlier on the project calendar",
    eager: ([a, b], st) => {
      const d = toDate(a!, "ProjDateSub");
      const n = num(b!, "ProjDateSub");
      if (!d || n == null) return null;
      return projDateShift(d, -Math.round(n), st.env);
    },
  },
  {
    name: "DateDiff",
    min: 3,
    max: 3,
    returns: "number",
    help: 'DateDiff("d", from, to): calendar days ("ww" weeks, "m" months, "q" quarters, "yyyy" years) between them',
    eager: ([i, a, b]) => {
      const interval = intervalOf(i!, "DateDiff");
      const from = toDate(a!, "DateDiff");
      const to = toDate(b!, "DateDiff");
      if (!from || !to) return null;
      const days = to.day - from.day;
      if (DAY_INTERVALS.has(interval)) return interval === "w" ? Math.trunc(days / 7) : days;
      if (interval === "h") return days * 24;
      if (interval === "n") return days * 1440;
      if (interval === "ww") {
        // Sundays crossed, as VBA counts calendar weeks.
        const sunday = (d: number) => Math.floor((d + 4) / 7);
        return sunday(to.day) - sunday(from.day);
      }
      const x = ymdOf(from);
      const y = ymdOf(to);
      if (interval === "m") return (y.y - x.y) * 12 + (y.m - x.m);
      if (interval === "q") return (y.y - x.y) * 4 + (Math.floor(y.m / 3) - Math.floor(x.m / 3));
      return y.y - x.y;
    },
  },
  {
    name: "DateAdd",
    min: 3,
    max: 3,
    returns: "date",
    help: 'DateAdd("d", n, date): n calendar days ("ww" weeks, "m" months, "q" quarters, "yyyy" years) later',
    eager: ([i, nRaw, dRaw]) => {
      const interval = intervalOf(i!, "DateAdd");
      const n = num(nRaw!, "DateAdd");
      const d = toDate(dRaw!, "DateAdd");
      if (n == null || !d) return null;
      const k = Math.trunc(n);
      if (DAY_INTERVALS.has(interval)) return new FDate(d.day + k, d.end);
      if (interval === "ww") return new FDate(d.day + 7 * k, d.end);
      if (interval === "m") return addMonths(d, k);
      if (interval === "q") return addMonths(d, 3 * k);
      if (interval === "yyyy") return addMonths(d, 12 * k);
      throw new FormulaError("DateAdd works in days, weeks, months, quarters or years; dates here have no time of day.");
    },
  },
];

/**
 * Working-day shift as Project does it: adding lands at the end of the
 * last working day used (Mon start + 5 days = Fri finish), going back
 * lands at the start of a working day (Fri finish − 5 days = Mon start).
 */
function projDateShift(d: FDate, n: number, env: EvalEnv): FDate {
  const p = workPos(d, env) + n;
  if (n > 0 || (n === 0 && d.end)) return new FDate(env.work.at(p - 1), true);
  return new FDate(env.work.at(p), false);
}

export const FUNCTIONS: ReadonlyMap<string, FnSpec> = new Map(LIST.map((f) => [f.name.toLowerCase(), f]));

/** Every supported function name, for the formula box's help and the import report. */
export const FUNCTION_NAMES: readonly string[] = LIST.map((f) => f.name);

/**
 * Project functions this app does not have, with what to write instead.
 * Anything else unknown gets the generic advice.
 */
export const UNSUPPORTED_ADVICE: Record<string, string> = {
  projdurconv: "Durations are whole working days here: use the number of days instead of ProjDurConv.",
  projdurvalue: "Durations are whole working days here: use the number of days instead of ProjDurValue.",
  datepart: "Use Year, Month, Day or Weekday instead of DatePart.",
  dateserial: 'Write the date as #2026-01-31# or use ProjDateValue("2026-01-31") instead of DateSerial.',
  timevalue: "Dates here have no time of day: remove the TimeValue part.",
  time: "Dates here have no time of day: remove the Time part.",
  timer: "Dates here have no time of day: remove the Timer part.",
  hour: "Dates here have no time of day: remove the Hour part.",
  minute: "Dates here have no time of day: remove the Minute part.",
  second: "Dates here have no time of day: remove the Second part.",
  cvdate: "Use CDate or ProjDateValue instead of CVDate.",
  ccur: "Use CDbl instead of CCur.",
  csng: "Use CDbl instead of CSng.",
  cvar: "Remove CVar: values convert on their own.",
  cbyte: "Use CInt instead of CByte.",
  clng: "Use CInt instead of CLng.",
  chr: 'Write the character in quotes instead of Chr, for example "-".',
  asc: "Asc is not available: compare the text directly instead.",
  space: 'Write the spaces in quotes, for example "   ", instead of Space.',
  string: "Write the repeated text in quotes instead of String.",
  strconv: "Use UCase or LCase instead of StrConv.",
  strcomp: "Compare with = or <> instead of StrComp (comparisons ignore capitals).",
  strreverse: "StrReverse is not available: remove it.",
  rnd: "Random numbers are not available: a formula must give the same answer each time.",
  sin: "Sin is not available here: drop that part or work it out in another field.",
  cos: "Cos is not available here: drop that part or work it out in another field.",
  tan: "Tan is not available here: drop that part or work it out in another field.",
  atn: "Atn is not available here: drop that part or work it out in another field.",
  exp: "Exp is not available here: drop that part or work it out in another field.",
  log: "Log is not available here: drop that part or work it out in another field.",
  hex: "Hex is not available here: show the number as it is.",
  oct: "Oct is not available here: show the number as it is.",
  partition: "Use Switch with ranges instead of Partition.",
  iserror: "IsError is not available: a formula with an error shows #ERROR with the reason.",
  isempty: "Use IsNull instead of IsEmpty.",
  nz: 'Use IIf(IsNull(value), 0, value) instead of Nz.',
};

export function unsupportedAdvice(name: string): string {
  return (
    UNSUPPORTED_ADVICE[name.toLowerCase()] ??
    `${name} is not available here: rewrite that part with ${["IIf", "Switch", "Round", "Left", "InStr", "ProjDateDiff"].join(", ")} or the other functions listed in the formula box.`
  );
}

export function describeType(v: FValue) {
  return typeName(v);
}
