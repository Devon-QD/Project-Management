/**
 * Meeting notes → tasks (1.14.0). Pure helpers shared by the notes pane and
 * the Convert to task action, so the server parses the same way the pane
 * previews it.
 *
 * - An action item is a Markdown task line: `- [ ] Order rebar @Sam 12 Dec`.
 * - The assignee is the first `@name` that matches one project member
 *   (a mention token `@[Name](id)`, a full name written `@Sam Lee` or
 *   `@SamLee`, a unique first name `@Sam`, or an e-mail name `@sam.lee`).
 * - The due date is the first date in the line: 2026-12-12, 12/12/2026
 *   (day first, as the app shows dates), 12 Dec, Dec 12, Friday, today,
 *   tomorrow. A word like "by" or "due" in front of it goes with it.
 * - A converted line carries a link to its task:
 *   `[task](/projects/<project>/tasks?task=<task>)`, shown as a chip.
 */

export type NoteMember = {
  id: string;
  name: string;
  email?: string | null;
};

export type ParsedActionItem = {
  title: string;
  assignee: NoteMember | null;
  /** `@name` words that matched more than one person (not assigned). */
  ambiguous: string[];
  /** `@name` words that matched nobody on the project. */
  unknown: string[];
  /** YYYY-MM-DD. */
  due: string | null;
};

export const TASK_TITLE_MAX = 200;

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/** `[label](/projects/<uuid>/tasks?task=<uuid>)` anywhere in a line. */
export const TASK_MARKER_RE = new RegExp(
  `\\[([^\\]\\n]{0,80})\\]\\(/projects/(${UUID})/tasks\\?task=(${UUID})\\)`,
  "gi"
);

const ACTION_LINE_RE = /^(\s*)(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s?(.*)$/;
const LIST_PREFIX_RE = /^\s*(?:>\s*)*(?:#{1,6}\s+)?(?:(?:[-*+]|\d+[.)])\s+)?(?:\[[ xX]\]\s*)?/;
const MENTION_TOKEN_RE = /@\[([^\]\n]{1,120})\]\(([^)\s]{1,80})\)/g;

export function taskMarker(projectId: string, taskId: string, label = "task") {
  return `[${label}](/projects/${projectId}/tasks?task=${taskId})`;
}

/**
 * Re-point task links in a note body (restores): each `[label](/projects/
 * <p>/tasks?task=<t>)` goes to `projectId` and the mapped task id. Links to
 * tasks that did not come across are dropped, unless `keepUnmapped` (a note
 * already on this project keeps links to tasks the restore left alone).
 */
export function remapTaskMarkers(
  body: string,
  projectId: string,
  taskIdMap: ReadonlyMap<string, string>,
  opts: { keepUnmapped?: boolean } = {}
): string {
  return body.replace(
    new RegExp(`[ \\t]?${TASK_MARKER_RE.source}`, "gi"),
    (all, label: string, _p: string, taskId: string) => {
      const next = taskIdMap.get(taskId) ?? taskIdMap.get(taskId.toLowerCase());
      if (!next) return opts.keepUnmapped ? all : "";
      const lead = /^[ \t]/.test(all) ? all[0] : "";
      return `${lead}${taskMarker(projectId, next, label)}`;
    }
  );
}

export function splitNoteLines(body: string): string[] {
  return body.split(/\r?\n/);
}

/** Task ids linked from a line, in order. */
export function lineTaskIds(line: string): string[] {
  const ids: string[] = [];
  for (const m of line.matchAll(TASK_MARKER_RE)) {
    const id = m[3]!.toLowerCase();
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

export type ActionLine = {
  index: number;
  text: string;
  checked: boolean;
  indent: number;
  /** The words after the checkbox. */
  content: string;
  /** Tasks already made from this line. */
  taskIds: string[];
};

/** `- [ ] …` / `* [x] …` / `1. [ ] …`, or null for any other line. */
export function parseActionLine(text: string, index = 0): ActionLine | null {
  const m = ACTION_LINE_RE.exec(text);
  if (!m) return null;
  return {
    index,
    text,
    checked: m[2] !== " ",
    indent: m[1]!.replace(/\t/g, "  ").length,
    content: m[3] ?? "",
    taskIds: lineTaskIds(text),
  };
}

export function listActionLines(body: string): ActionLine[] {
  const out: ActionLine[] = [];
  let fenced = false;
  splitNoteLines(body).forEach((line, i) => {
    if (/^\s*```/.test(line)) {
      fenced = !fenced;
      return;
    }
    if (fenced) return;
    const a = parseActionLine(line, i);
    if (a) out.push(a);
  });
  return out;
}

// ---------------------------------------------------------------- people

function norm(s: string) {
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[\s._'’-]+/g, "");
}

function firstName(name: string) {
  return norm(name.trim().split(/\s+/)[0] ?? "");
}

type Resolve = { member: NoteMember | null; ambiguous: boolean; consumed: number };

/**
 * Match `@handle` (and, when it makes a full name, the word after it)
 * against the project team.
 */
function resolveHandle(
  handle: string,
  nextWord: string | null,
  members: NoteMember[]
): Resolve {
  const h = norm(handle);
  if (!h) return { member: null, ambiguous: false, consumed: 0 };
  if (nextWord) {
    const two = norm(`${handle}${nextWord}`);
    const full = members.filter((m) => norm(m.name) === two);
    if (full.length === 1) return { member: full[0]!, ambiguous: false, consumed: 1 };
  }
  const exact = members.filter(
    (m) => norm(m.name) === h || (m.email ? norm(m.email.split("@")[0]!) === h : false)
  );
  if (exact.length === 1) return { member: exact[0]!, ambiguous: false, consumed: 0 };
  if (exact.length > 1) return { member: null, ambiguous: true, consumed: 0 };
  const first = members.filter((m) => firstName(m.name) === h);
  if (first.length === 1) return { member: first[0]!, ambiguous: false, consumed: 0 };
  return { member: null, ambiguous: first.length > 1, consumed: 0 };
}

// ----------------------------------------------------------------- dates

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8,
  sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11,
  dec: 12, december: 12,
};
const WEEKDAYS: Record<string, number> = {
  sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2,
  wed: 3, wednesday: 3, thu: 4, thur: 4, thurs: 4, thursday: 4,
  fri: 5, friday: 5, sat: 6, saturday: 6,
};

function pad(n: number) {
  return String(n).padStart(2, "0");
}

function isoOf(y: number, m: number, d: number): string | null {
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31 && y >= 1900 && y <= 2200)) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

function addDaysIso(iso: string, days: number) {
  const dt = new Date(`${iso}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

/** A day and month with no year: this year, or next year once it is well past. */
function withInferredYear(today: string, m: number, d: number) {
  const y = Number(today.slice(0, 4));
  const iso = isoOf(y, m, d);
  if (!iso) return null;
  return iso < addDaysIso(today, -30) ? isoOf(y + 1, m, d) : iso;
}

function fullYear(y: string) {
  const n = Number(y);
  return y.length <= 2 ? 2000 + n : n;
}

const CONNECTOR_REQUIRED = String.raw`(?:(?:due|by|on|before|until|for)\s+(?:on\s+|by\s+)?)`;
const CONNECTOR = `${CONNECTOR_REQUIRED}?`;
const MONTH_NAMES = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join("|");
const DAY_NAMES = Object.keys(WEEKDAYS)
  .filter((k) => k.endsWith("day"))
  .join("|");
const DAY_ABBRS = "Mon|Tues|Tue|Wed|Thurs|Thur|Thu|Fri|Sat|Sun";

const DATE_PATTERNS: { re: RegExp; read: (m: RegExpExecArray, today: string) => string | null }[] = [
  {
    re: new RegExp(String.raw`(?<![\w/-])${CONNECTOR}(\d{4})-(\d{1,2})-(\d{1,2})(?![\w/-])`, "i"),
    read: (m) => isoOf(Number(m[1]), Number(m[2]), Number(m[3])),
  },
  {
    re: new RegExp(String.raw`(?<![\w/-])${CONNECTOR}(\d{1,2})/(\d{1,2})/(\d{4}|\d{2})(?![\w/-])`, "i"),
    read: (m) => isoOf(fullYear(m[3]!), Number(m[2]), Number(m[1])),
  },
  {
    // 12/12 with no year only after "by", "due"…: "1/2 inch" is not a date.
    re: new RegExp(String.raw`(?<![\w/-])${CONNECTOR_REQUIRED}(\d{1,2})/(\d{1,2})(?![\w/-])`, "i"),
    read: (m, today) => withInferredYear(today, Number(m[2]), Number(m[1])),
  },
  {
    re: new RegExp(
      String.raw`(?<![\w-])${CONNECTOR}(\d{1,2})(?:st|nd|rd|th)?\s+(${MONTH_NAMES})\.?(?:,?\s+(\d{4}))?(?![\w-])`,
      "i"
    ),
    read: (m, today) => {
      const mo = MONTHS[m[2]!.toLowerCase()]!;
      return m[3] ? isoOf(Number(m[3]), mo, Number(m[1])) : withInferredYear(today, mo, Number(m[1]));
    },
  },
  {
    re: new RegExp(
      String.raw`(?<![\w-])${CONNECTOR}(${MONTH_NAMES})\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?(?![\w-])`,
      "i"
    ),
    read: (m, today) => {
      const mo = MONTHS[m[1]!.toLowerCase()]!;
      return m[3] ? isoOf(Number(m[3]), mo, Number(m[2])) : withInferredYear(today, mo, Number(m[2]));
    },
  },
  {
    re: new RegExp(String.raw`(?<![\w-])${CONNECTOR}(today|tomorrow|tmrw)(?![\w-])`, "i"),
    read: (m, today) => (m[1]!.toLowerCase() === "today" ? today : addDaysIso(today, 1)),
  },
  {
    re: new RegExp(String.raw`(?<![\w-])${CONNECTOR}(?:next\s+|this\s+)?(${DAY_NAMES})(?![\w-])`, "i"),
    read: (m, today) => nextWeekday(today, m[1]!),
  },
  {
    // Short day names only when capitalised: "we sat down" is not a date.
    re: new RegExp(String.raw`(?<![\w-])${CONNECTOR}(?:next\s+|this\s+)?(${DAY_ABBRS})\.?(?![\w-])`),
    read: (m, today) => nextWeekday(today, m[1]!),
  },
];

/** The next such weekday after today (a week out when it is today). */
function nextWeekday(today: string, name: string) {
  const want = WEEKDAYS[name.toLowerCase()]!;
  const now = new Date(`${today}T00:00:00Z`).getUTCDay();
  const ahead = ((want - now + 7) % 7) || 7;
  return addDaysIso(today, ahead);
}

/** The first date in `text` and the words it took up, or null. */
export function findDueDate(
  text: string,
  today: string
): { iso: string; start: number; end: number } | null {
  let best: { iso: string; start: number; end: number } | null = null;
  for (const p of DATE_PATTERNS) {
    const m = p.re.exec(text);
    if (!m) continue;
    const iso = p.read(m, today);
    if (!iso) continue;
    if (!best || m.index < best.start) {
      best = { iso, start: m.index, end: m.index + m[0].length };
    }
  }
  return best;
}

// ----------------------------------------------------------------- title

function stripInlineMarkdown(s: string) {
  return s
    .replace(TASK_MARKER_RE, "")
    .replace(/\[([^\]\n]*)\]\((?:[^)\s]+)\)/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|\W)[*_]([^*_\n]+)[*_](?=\W|$)/g, "$1$2")
    .replace(/`([^`\n]*)`/g, "$1")
    .replace(/~~(.+?)~~/g, "$1");
}

function tidyTitle(s: string) {
  let t = s
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .trim();
  // Dangling joiners left where a name or date was taken out.
  t = t
    .replace(/^(?:[-–—:,;]\s*)+/, "")
    .replace(/(?:\s*[-–—:,;(]+)+$/, "")
    .replace(/\(\s*\)/g, "")
    .replace(/\s+(?:to|for|by|due|on|with|and)$/i, "")
    .trim();
  if (t.length > TASK_TITLE_MAX) {
    const cut = t.slice(0, TASK_TITLE_MAX - 1);
    const space = cut.lastIndexOf(" ");
    t = `${(space > TASK_TITLE_MAX * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
  }
  return t;
}

/**
 * Title, assignee and due date from one note line (or a selection in it).
 * `context` is the whole line when `text` is a selection: names and dates
 * found there count when the selection itself has none.
 */
export function parseActionItem(
  text: string,
  opts: { members: NoteMember[]; today: string; context?: string }
): ParsedActionItem {
  const ambiguous: string[] = [];
  const unknown: string[] = [];
  let assignee: NoteMember | null = null;

  let work = text.replace(LIST_PREFIX_RE, "").replace(TASK_MARKER_RE, " ");

  // 1. Mention tokens @[Name](id) — exact user ids.
  work = work.replace(MENTION_TOKEN_RE, (_all, name: string, id: string) => {
    const member =
      opts.members.find((m) => m.id === id) ??
      opts.members.find((m) => norm(m.name) === norm(name)) ??
      null;
    if (member && !assignee) {
      assignee = member;
      return " ";
    }
    return name;
  });

  // 2. Plain @handles.
  const handleRe = /(^|[\s(])@([\p{L}\p{N}][\p{L}\p{N}._'’-]*)(?:\s+(\p{Lu}[\p{L}'’-]*))?/gu;
  work = work.replace(
    handleRe,
    (all, lead: string, handle: string, next: string | undefined) => {
      const cleanHandle = handle.replace(/[._'’-]+$/, "");
      const r = resolveHandle(cleanHandle, next ?? null, opts.members);
      const tail = r.consumed ? "" : next ? ` ${next}` : "";
      if (r.member) {
        if (!assignee) {
          assignee = r.member;
          return `${lead}${tail}`;
        }
        return `${lead}${r.member.name}${tail}`;
      }
      if (r.ambiguous) ambiguous.push(cleanHandle);
      else unknown.push(cleanHandle);
      return all;
    }
  );

  // 3. First date.
  let due: string | null = null;
  const found = findDueDate(work, opts.today);
  if (found) {
    due = found.iso;
    work = `${work.slice(0, found.start)} ${work.slice(found.end)}`;
  }

  // Names or dates only in the rest of the line (selection conversions).
  if (opts.context && (!assignee || !due)) {
    const ctx = parseActionItem(opts.context, { members: opts.members, today: opts.today });
    if (!assignee && ctx.assignee) assignee = ctx.assignee;
    if (!due && ctx.due) due = ctx.due;
  }

  let title = tidyTitle(stripInlineMarkdown(work));
  if (!title) title = tidyTitle(stripInlineMarkdown(text.replace(LIST_PREFIX_RE, "")));
  return { title, assignee, ambiguous, unknown, due };
}

// ------------------------------------------------------- note mutations

/**
 * Append a task link to the line it came from. `lineText` finds the line
 * again when lines moved while the task was being made; the nearest exact
 * match to `lineIndex` wins. Unplaced links go on a new last line.
 */
export function insertTaskMarker(
  body: string,
  lineIndex: number,
  lineText: string,
  marker: string
): { body: string; line: number; placed: boolean } {
  const lines = splitNoteLines(body);
  let target = -1;
  if (lines[lineIndex] === lineText) target = lineIndex;
  else {
    let bestDist = Infinity;
    lines.forEach((l, i) => {
      if (l === lineText && Math.abs(i - lineIndex) < bestDist) {
        bestDist = Math.abs(i - lineIndex);
        target = i;
      }
    });
  }
  if (target < 0) {
    const tail = body.endsWith("\n") || body === "" ? "" : "\n";
    return { body: `${body}${tail}${marker}`, line: lines.length, placed: false };
  }
  lines[target] = `${lines[target]!.replace(/\s+$/, "")} ${marker}`;
  return { body: lines.join("\n"), line: target, placed: true };
}

/** Line index and text around a selection in the note body. */
export function selectionLine(body: string, selStart: number, selEnd: number) {
  const start = Math.max(0, Math.min(selStart, selEnd, body.length));
  const end = Math.max(0, Math.min(Math.max(selStart, selEnd), body.length));
  const lineStart = body.lastIndexOf("\n", start - 1) + 1;
  const nl = body.indexOf("\n", start);
  const lineEnd = nl < 0 ? body.length : nl;
  const index = body.slice(0, lineStart).split("\n").length - 1;
  const selected = body.slice(start, end);
  return {
    index,
    lineText: body.slice(lineStart, lineEnd),
    /** The first non-empty selected line. */
    selected: selected.split(/\r?\n/).map((s) => s.trim()).find(Boolean) ?? "",
  };
}
