#!/usr/bin/env node
/**
 * Compare an EdgeProjects XML export with what Microsoft Project made of it
 * (1.34). No dependencies: runs with plain Node on any machine.
 *
 *   node scripts/project-check/compare.mjs export.xml export.project-check.tsv [--json]
 *
 * The .tsv comes from EdgeProjectsCheck.bas, run in Project desktop after
 * opening the export (docs/project-desktop-check.md). The report lists, per
 * task UID: tasks missing on either side, and differences in name, outline,
 * summary, milestone, manual, dates, duration, calendar, links, constraint,
 * deadline and baseline. Dates on automatically scheduled tasks are
 * Project's own scheduling, so they are reported apart from what the file
 * itself lost or changed.
 *
 * Exit code: 0 when nothing differs, 1 when something does, 2 on bad input.
 */
import fs from "node:fs";

const [xmlPath, tsvPath, ...flags] = process.argv.slice(2);
if (!xmlPath || !tsvPath) {
  console.error("usage: node scripts/project-check/compare.mjs export.xml export.project-check.tsv [--json]");
  process.exit(2);
}
const asJson = flags.includes("--json");

// ------------------------------------------------------------------ the export

const decode = (s) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n) => String.fromCharCode(Number.parseInt(n, 16)))
    .replace(/&amp;/g, "&");
const pick = (block, name) => {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(block);
  return m ? decode(m[1].trim()) : null;
};
const each = (xml, name) => xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>[\\s\\S]*?</${name}>`, "g")) ?? [];
const section = (xml, name) => {
  const a = xml.indexOf(`<${name}>`);
  const b = a < 0 ? -1 : xml.indexOf(`</${name}>`, a);
  return b < 0 ? "" : xml.slice(a, b);
};
const own = (block, children) => {
  let end = block.length;
  for (const c of children) {
    const at = block.indexOf(`<${c}>`);
    if (at > 0 && at < end) end = at;
  }
  return block.slice(0, end);
};
/** "2027-02-01T08:00:00" → "2027-02-01 08:00" */
const minute = (v) => (v && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v) ? `${v.slice(0, 10)} ${v.slice(11, 16)}` : "");
/** PT8H0M0S / P1DT2H → minutes */
const durationMinutes = (v, minutesPerDay) => {
  const m = /^-?P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(v ?? "");
  if (!m) return null;
  return Math.round(Number(m[1] ?? 0) * minutesPerDay + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0) + Number(m[4] ?? 0) / 60);
};
const TYPE_BY_MSP = { 0: "FF", 1: "FS", 2: "SF", 3: "SS" };

const xml = fs.readFileSync(xmlPath, "utf8").replace(/^﻿/, "").replace(/(<\/?)[\w.-]+:/g, "$1");
const head = own(xml, ["ExtendedAttributes", "Calendars", "Tasks", "Resources", "Assignments"]);
const minutesPerDay = Number(pick(head, "MinutesPerDay") ?? 480);
const calendarName = new Map();
for (const b of each(section(xml, "Calendars"), "Calendar")) {
  const me = own(b, ["WeekDays", "Exceptions", "WorkWeeks"]);
  calendarName.set(Number(pick(me, "UID")), pick(me, "Name") ?? "");
}
const projectCalendar = calendarName.get(Number(pick(head, "CalendarUID"))) ?? "";

const ours = new Map();
for (const b of each(section(xml, "Tasks"), "Task")) {
  const me = own(b, ["PredecessorLink", "ExtendedAttribute", "Baseline", "OutlineCode", "TimephasedData"]);
  const uid = Number(pick(me, "UID"));
  if (!Number.isFinite(uid) || uid === 0) continue;
  const baseline0 = each(b, "Baseline").find((x) => (pick(x, "Number") ?? "0") === "0");
  const calUid = pick(me, "CalendarUID");
  ours.set(uid, {
    uid,
    name: pick(me, "Name") ?? "",
    outlineLevel: Number(pick(me, "OutlineLevel") ?? 1),
    summary: pick(me, "Summary") === "1",
    milestone: pick(me, "Milestone") === "1",
    manual: pick(me, "Manual") === "1",
    // Active = No (1.45): absent means active.
    active: pick(me, "Active") !== "0",
    start: minute(pick(me, "Start")),
    finish: minute(pick(me, "Finish")),
    duration: durationMinutes(pick(me, "Duration"), minutesPerDay),
    calendar: calUid && calUid !== "-1" ? (calendarName.get(Number(calUid)) ?? `UID ${calUid}`) : "None",
    links: each(b, "PredecessorLink")
      .map((l) => {
        const lag = Number(pick(l, "LinkLag") ?? 0) / 10; // tenths of a minute
        return { uid: Number(pick(l, "PredecessorUID")), type: TYPE_BY_MSP[pick(l, "Type") ?? "1"] ?? "FS", lag: Math.round(lag) };
      })
      .sort((a, b2) => a.uid - b2.uid),
    constraintType: Number(pick(me, "ConstraintType") ?? 0),
    constraintDate: minute(pick(me, "ConstraintDate")),
    deadline: minute(pick(me, "Deadline")),
    baselineStart: baseline0 ? minute(pick(baseline0, "Start")) : "",
    baselineFinish: baseline0 ? minute(pick(baseline0, "Finish")) : "",
  });
}

// ------------------------------------------------------------------ Project's view

const tsv = fs.readFileSync(tsvPath, "utf8").replace(/^﻿/, "").split(/\r?\n/);
let projectInfo = {};
const projectCalendars = [];
let header = null;
const theirs = new Map();
for (const line of tsv) {
  if (!line.trim()) continue;
  const cells = line.split("\t");
  if (cells[0] === "#project") {
    // #project <name> then key/value pairs: calendar, version, minutesPerDay, tasks.
    projectInfo = { name: cells[1] ?? "" };
    for (let i = 2; i + 1 < cells.length; i += 2) projectInfo[cells[i]] = cells[i + 1];
    continue;
  }
  if (cells[0] === "#calendar") {
    projectCalendars.push(cells[1] ?? "");
    continue;
  }
  if (!header) {
    header = cells;
    continue;
  }
  const row = Object.fromEntries(header.map((h, i) => [h, cells[i] ?? ""]));
  const uid = Number(row.UID);
  if (!Number.isFinite(uid) || uid === 0) continue;
  theirs.set(uid, row);
}
if (!header) {
  console.error(`${tsvPath}: no header row; is this the file EdgeProjectsCheck wrote?`);
  process.exit(2);
}
const theirMinutesPerDay = Number(projectInfo.minutesPerDay ?? minutesPerDay);

/** Project's "3SS+2 days,5,7FF-1 hr" → [{uid, type, lag (minutes)}]; English unit names. */
function parseLinks(text) {
  if (!text) return [];
  const units = [
    [/^(?:e?mo|e?mons?|e?months?)$/i, 20 * theirMinutesPerDay, 30 * 1440],
    [/^(?:e?w|e?wks?|e?weeks?)$/i, 5 * theirMinutesPerDay, 7 * 1440],
    [/^(?:e?d|e?dys?|e?days?)$/i, theirMinutesPerDay, 1440],
    [/^(?:e?h|e?hrs?|e?hours?)$/i, 60, 60],
    [/^(?:e?m|e?mins?|e?minutes?)$/i, 1, 1],
  ];
  return text
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const m = /^(\d+)(FS|SS|FF|SF)?(?:([+-])\s*([\d.]+)\s*([A-Za-z%]+)\??)?$/.exec(s);
      if (!m) return { uid: NaN, type: "?", lag: 0, raw: s };
      let lag = 0;
      if (m[3]) {
        const n = Number(m[4]) * (m[3] === "-" ? -1 : 1);
        const unit = m[5];
        const hit = units.find(([re]) => re.test(unit));
        lag = hit ? Math.round(n * (/^e/i.test(unit) ? hit[2] : hit[1])) : NaN;
      }
      return { uid: Number(m[1]), type: m[2] ?? "FS", lag };
    })
    .sort((a, b) => a.uid - b.uid);
}
const linkText = (list) => list.map((l) => `${l.uid}${l.type}${l.lag ? (l.lag > 0 ? `+${l.lag}m` : `${l.lag}m`) : ""}`).join(", ") || "none";
const CONSTRAINT = ["ASAP", "ALAP", "MSO", "MFO", "SNET", "SNLT", "FNET", "FNLT"];

// ------------------------------------------------------------------ compare

const diffs = []; // { kind, uid, name, field, ours, theirs }
const add = (kind, t, field, a, b) => diffs.push({ kind, uid: t.uid, name: t.name, field, ours: String(a), theirs: String(b) });

for (const t of ours.values()) {
  const p = theirs.get(t.uid);
  if (!p) {
    add("file", t, "task", "present", "missing in Project");
    continue;
  }
  if (p.Name !== t.name) add("file", t, "name", t.name, p.Name);
  if (Number(p.OutlineLevel) !== t.outlineLevel) add("file", t, "outline level", t.outlineLevel, p.OutlineLevel);
  if ((p.Summary === "1") !== t.summary) add("file", t, "summary", t.summary, p.Summary === "1");
  if ((p.Milestone === "1") !== t.milestone) add("file", t, "milestone", t.milestone, p.Milestone === "1");
  if (p.Manual !== "" && (p.Manual === "1") !== t.manual) add("file", t, "manual", t.manual, p.Manual === "1");
  if (p.Active !== undefined && p.Active !== "" && (p.Active === "1") !== t.active) add("file", t, "active", t.active, p.Active === "1");
  // Dates: a manual task keeps the file's dates; an automatic one is
  // Project's own scheduling of the same links and calendars.
  const kind = t.manual || t.summary ? "file" : "schedule";
  if (p.Start !== t.start) add(kind, t, "start", t.start, p.Start);
  if (p.Finish !== t.finish) add(kind, t, "finish", t.finish, p.Finish);
  if (!t.summary && t.duration != null && Math.abs(Number(p.DurationMinutes) - t.duration) > 1) {
    add(kind, t, "duration (min)", t.duration, p.DurationMinutes);
  }
  if ((p.Calendar || "None") !== t.calendar) add("file", t, "calendar", t.calendar, p.Calendar || "None");
  const theirLinks = parseLinks(p.Predecessors);
  if (linkText(theirLinks) !== linkText(t.links)) add("file", t, "links", linkText(t.links), linkText(theirLinks));
  if (CONSTRAINT[t.constraintType] !== CONSTRAINT[Number(p.ConstraintType)]) {
    add("file", t, "constraint", CONSTRAINT[t.constraintType] ?? t.constraintType, CONSTRAINT[Number(p.ConstraintType)] ?? p.ConstraintType);
  } else if (t.constraintType >= 2 && p.ConstraintDate !== t.constraintDate) {
    add("file", t, "constraint date", t.constraintDate, p.ConstraintDate);
  }
  if ((p.Deadline || "") !== t.deadline) add("file", t, "deadline", t.deadline || "none", p.Deadline || "none");
  if (t.baselineStart && p.BaselineStart !== t.baselineStart) add("file", t, "baseline start", t.baselineStart, p.BaselineStart || "none");
  if (t.baselineFinish && p.BaselineFinish !== t.baselineFinish) add("file", t, "baseline finish", t.baselineFinish, p.BaselineFinish || "none");
}
for (const [uid, p] of theirs) {
  if (!ours.has(uid)) diffs.push({ kind: "file", uid, name: p.Name, field: "task", ours: "not in the export", theirs: "added by Project" });
}
const projectDiffs = [];
if (projectInfo.calendar !== undefined && projectInfo.calendar !== projectCalendar) {
  projectDiffs.push(`Project calendar: export "${projectCalendar}", Project "${projectInfo.calendar}"`);
}
for (const name of calendarName.values()) {
  if (projectCalendars.length && !projectCalendars.includes(name)) projectDiffs.push(`Calendar "${name}" is not a base calendar in Project`);
}
const critical = [...theirs.values()].filter((r) => r.Critical === "1" && r.Summary !== "1").length;

// ------------------------------------------------------------------ report

const summary = {
  export: xmlPath,
  project: { ...projectInfo, baseCalendars: projectCalendars.length, criticalTasks: critical },
  tasks: { export: ours.size, project: theirs.size },
  projectDifferences: projectDiffs,
  fileDifferences: diffs.filter((d) => d.kind === "file").length,
  scheduleDifferences: diffs.filter((d) => d.kind === "schedule").length,
};
if (asJson) {
  console.log(JSON.stringify({ summary, differences: diffs }, null, 2));
} else {
  console.log(`Export ${xmlPath}: ${ours.size} tasks. Project ${projectInfo.version ?? "?"}: ${theirs.size} tasks, ${critical} critical.`);
  for (const d of projectDiffs) console.log(`  ${d}`);
  const show = (kind, title) => {
    const list = diffs.filter((d) => d.kind === kind);
    console.log(`\n${title}: ${list.length}`);
    const byField = new Map();
    for (const d of list) byField.set(d.field, [...(byField.get(d.field) ?? []), d]);
    for (const [field, rows] of byField) {
      console.log(`  ${field}: ${rows.length}`);
      for (const d of rows.slice(0, 10)) console.log(`    UID ${d.uid} ${d.name.slice(0, 40)}: export ${d.ours} | Project ${d.theirs}`);
      if (rows.length > 10) console.log(`    …and ${rows.length - 10} more`);
    }
  };
  show("file", "What Project read differently from the file");
  show("schedule", "Automatic tasks Project schedules differently");
  if (!diffs.length && !projectDiffs.length) console.log("\nNo differences: Project read the export exactly as written.");
}
process.exit(diffs.length || projectDiffs.length ? 1 : 0);
