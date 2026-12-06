#!/usr/bin/env node
/**
 * Synthetic Microsoft Project XML (MSPDI) schedules for import load tests.
 *
 *   node scripts/gen-large-mspdi.mjs --tasks 25000 --out /tmp/plan-25k.xml
 *   node scripts/gen-large-mspdi.mjs --tasks 5000 --out plan.xml --notes 2000
 *
 * Deterministic (seeded): the same --tasks and --seed give the same file.
 * Each file has a WBS of summaries over leaf tasks, finish-to-start links
 * with lags, milestones, constraints, baselines, two calendars with
 * exceptions, work resources with rate tables, assignments with hours by
 * day (TimephasedData), notes and two custom fields — the parts of a real
 * enterprise programme the importer reads.
 */
import fs from "node:fs";

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

const TASKS = Math.max(2, Number(arg("tasks", "688")));
const OUT = arg("out", `plan-${TASKS}.xml`);
const SEED = Number(arg("seed", "42"));
/** Extra characters of notes per leaf task (inflates the file). */
const NOTES = Math.max(0, Number(arg("notes", "60")));

let seed = SEED >>> 0 || 1;
function rnd() {
  // xorshift32
  seed ^= seed << 13;
  seed >>>= 0;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  seed >>>= 0;
  return seed / 0x100000000;
}
const pick = (n) => Math.floor(rnd() * n);

const DAY = 86_400_000;
const START = Date.UTC(2027, 0, 4); // a Monday
function isWorking(ms) {
  const d = new Date(ms).getUTCDay();
  return d !== 0 && d !== 6;
}
function nextWorking(ms) {
  let t = ms;
  while (!isWorking(t)) t += DAY;
  return t;
}
function addWorkingDays(ms, days) {
  // `days` working days starting on `ms` (inclusive); returns the last day.
  let t = nextWorking(ms);
  for (let left = days - 1; left > 0; ) {
    t += DAY;
    if (isWorking(t)) left -= 1;
  }
  return t;
}
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const esc = (s) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const AREAS = ["North", "South", "East", "West", "Core", "Plant"];
const VERBS = ["Excavate", "Pour", "Install", "Inspect", "Fabricate", "Commission", "Design", "Procure", "Test", "Erect"];
const THINGS = ["foundations", "slab", "ductwork", "switchgear", "steel frame", "façade panels", "pipework", "HVAC", "cable trays", "roof deck"];

// ---- outline: level-1 phases, level-2 work packages, level-3 leaves
const rows = []; // { uid, level, summary, name, wbs, children: [] }
let uid = 1;
const phases = Math.max(1, Math.round(TASKS / 400));
const perPackage = 12;
{
  const counters = [0, 0, 0, 0];
  let made = 0;
  outer: for (let p = 0; p < phases; p++) {
    counters[1] += 1;
    counters[2] = 0;
    const phase = { uid: uid++, level: 1, summary: true, name: `Phase ${p + 1} — ${AREAS[p % AREAS.length]} works`, wbs: `${counters[1]}` };
    rows.push(phase);
    if (++made >= TASKS) break;
    const packages = Math.max(1, Math.round(TASKS / phases / (perPackage + 1)));
    for (let w = 0; w < packages; w++) {
      counters[2] += 1;
      counters[3] = 0;
      const pkg = { uid: uid++, level: 2, summary: true, name: `Package ${counters[1]}.${counters[2]}`, wbs: `${counters[1]}.${counters[2]}` };
      rows.push(pkg);
      if (++made >= TASKS) break outer;
      for (let l = 0; l < perPackage; l++) {
        counters[3] += 1;
        rows.push({
          uid: uid++,
          level: 3,
          summary: false,
          name: `${VERBS[pick(VERBS.length)]} ${THINGS[pick(THINGS.length)]} ${counters[1]}.${counters[2]}.${counters[3]}`,
          wbs: `${counters[1]}.${counters[2]}.${counters[3]}`,
        });
        if (++made >= TASKS) break outer;
      }
    }
  }
  // Top up with leaves under the last package so the count is exact.
  while (rows.length < TASKS) {
    counters[3] += 1;
    rows.push({ uid: uid++, level: 3, summary: false, name: `Snag item ${counters[3]}`, wbs: `${counters[1]}.${counters[2]}.${counters[3]}` });
  }
}
// A summary with no children would be a leaf: demote it.
for (let i = 0; i < rows.length; i++) {
  const r = rows[i];
  if (r.summary && !(rows[i + 1] && rows[i + 1].level > r.level)) r.summary = false;
}

// ---- dates for leaves (FS chain with occasional parallel starts), then roll up
let cursor = START;
let prevLeaf = null;
for (const r of rows) {
  if (r.summary) continue;
  const milestone = rnd() < 0.04;
  const days = milestone ? 1 : 1 + pick(15);
  const linked = prevLeaf && rnd() < 0.75;
  const lagDays = linked && rnd() < 0.1 ? 1 + pick(3) : 0;
  let start;
  if (linked) {
    start = nextWorking(prevLeaf.finishMs + DAY);
    for (let k = 0; k < lagDays; k++) start = nextWorking(start + DAY);
  } else {
    start = nextWorking(cursor + pick(10) * DAY);
  }
  r.milestone = milestone;
  r.startMs = start;
  r.finishMs = milestone ? start : addWorkingDays(start, days);
  r.days = milestone ? 0 : days;
  r.pred = linked ? { uid: prevLeaf.uid, lagDays } : null;
  r.percent = r.startMs < START + 120 * DAY ? Math.min(100, pick(11) * 10) : 0;
  cursor = Math.max(cursor, start);
  prevLeaf = r;
}
for (let i = rows.length - 1; i >= 0; i--) {
  const r = rows[i];
  if (!r.summary) continue;
  let s = Infinity;
  let f = -Infinity;
  for (let j = i + 1; j < rows.length && rows[j].level > r.level; j++) {
    if (rows[j].summary && rows[j].startMs == null) continue;
    s = Math.min(s, rows[j].startMs);
    f = Math.max(f, rows[j].finishMs);
  }
  r.startMs = s;
  r.finishMs = f;
  r.days = Math.max(1, Math.round((f - s) / DAY));
}

// ---- resources and assignments
const resourceCount = Math.max(3, Math.round(TASKS / 40));
const out = fs.createWriteStream(OUT);
const w = (s) => out.write(s);

w(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`);
w(`<Project xmlns="http://schemas.microsoft.com/project">\n`);
w(`<SaveVersion>14</SaveVersion><Name>Synthetic programme ${TASKS}.xml</Name><Title>Synthetic programme (${TASKS} tasks)</Title>\n`);
w(`<ScheduleFromStart>1</ScheduleFromStart><StartDate>${iso(START)}T08:00:00</StartDate>\n`);
w(`<CalendarUID>1</CalendarUID><MinutesPerDay>480</MinutesPerDay><MinutesPerWeek>2400</MinutesPerWeek><DaysPerMonth>20</DaysPerMonth>\n`);
w(`<CurrencySymbol>$</CurrencySymbol><CurrencyCode>USD</CurrencyCode><DurationFormat>7</DurationFormat><WorkFormat>2</WorkFormat>\n`);
w(`<ExtendedAttributes>`);
w(`<ExtendedAttribute><FieldID>188743731</FieldID><FieldName>Text1</FieldName><Alias>Area</Alias></ExtendedAttribute>`);
w(`<ExtendedAttribute><FieldID>188743767</FieldID><FieldName>Number1</FieldName><Alias>Quantity</Alias></ExtendedAttribute>`);
w(`</ExtendedAttributes>\n`);

function weekDays(nightShift) {
  let s = "<WeekDays>";
  for (let d = 1; d <= 7; d++) {
    const working = d !== 1 && d !== 7;
    s += `<WeekDay><DayType>${d}</DayType><DayWorking>${working ? 1 : 0}</DayWorking>`;
    if (working) {
      s += nightShift
        ? `<WorkingTimes><WorkingTime><FromTime>22:00:00</FromTime><ToTime>06:00:00</ToTime></WorkingTime></WorkingTimes>`
        : `<WorkingTimes><WorkingTime><FromTime>08:00:00</FromTime><ToTime>12:00:00</ToTime></WorkingTime><WorkingTime><FromTime>13:00:00</FromTime><ToTime>17:00:00</ToTime></WorkingTime></WorkingTimes>`;
    }
    s += `</WeekDay>`;
  }
  return `${s}</WeekDays>`;
}
function exceptions() {
  let s = "<Exceptions>";
  for (let y = 2027; y <= 2030; y++) {
    for (const [m, d, name] of [[1, 1, "New Year"], [12, 25, "Christmas"], [12, 26, "Boxing Day"]]) {
      const day = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      s += `<Exception><EnteredByOccurrences>0</EnteredByOccurrences><TimePeriod><FromDate>${day}T00:00:00</FromDate><ToDate>${day}T23:59:00</ToDate></TimePeriod><Occurrences>1</Occurrences><Name>${name}</Name><Type>1</Type><DayWorking>0</DayWorking></Exception>`;
    }
  }
  return `${s}</Exceptions>`;
}
w(`<Calendars>\n`);
w(`<Calendar><UID>1</UID><Name>Standard</Name><IsBaseCalendar>1</IsBaseCalendar><BaseCalendarUID>-1</BaseCalendarUID>${weekDays(false)}${exceptions()}</Calendar>\n`);
w(`<Calendar><UID>2</UID><Name>Night shift</Name><IsBaseCalendar>1</IsBaseCalendar><BaseCalendarUID>-1</BaseCalendarUID>${weekDays(true)}${exceptions()}</Calendar>\n`);
w(`</Calendars>\n<Tasks>\n`);
w(`<Task><UID>0</UID><ID>0</ID><Name>Synthetic programme</Name><Type>1</Type><IsNull>0</IsNull><OutlineNumber>0</OutlineNumber><OutlineLevel>0</OutlineLevel><Summary>1</Summary></Task>\n`);

const pad = (n) => String(n).padStart(2, "0");
const filler = "Coordinate access, permits and method statement with the site team before starting. ";
let id = 0;
for (const r of rows) {
  id += 1;
  const start = `${iso(r.startMs)}T08:00:00`;
  const finish = `${iso(r.finishMs)}T${r.milestone ? "08:00:00" : "17:00:00"}`;
  const hours = r.days * 8;
  let t = `<Task><UID>${r.uid}</UID><ID>${id}</ID><Name>${esc(r.name)}</Name><Type>${r.summary ? 1 : 0}</Type><IsNull>0</IsNull>`;
  t += `<CreateDate>2026-11-01T08:00:00</CreateDate><WBS>${r.wbs}</WBS><OutlineNumber>${r.wbs}</OutlineNumber><OutlineLevel>${r.level}</OutlineLevel>`;
  t += `<Priority>500</Priority><Start>${start}</Start><Finish>${finish}</Finish>`;
  t += `<Duration>PT${hours}H0M0S</Duration><DurationFormat>7</DurationFormat><Work>PT${hours}H0M0S</Work>`;
  t += `<Milestone>${r.milestone ? 1 : 0}</Milestone><Summary>${r.summary ? 1 : 0}</Summary><Critical>0</Critical>`;
  t += `<PercentComplete>${r.summary ? 0 : r.percent}</PercentComplete><Active>1</Active><Manual>0</Manual><EffortDriven>0</EffortDriven>`;
  if (!r.summary && !r.pred && rnd() < 0.3) {
    t += `<ConstraintType>4</ConstraintType><ConstraintDate>${start}</ConstraintDate>`;
  } else {
    t += `<ConstraintType>0</ConstraintType>`;
  }
  t += `<CalendarUID>${!r.summary && rnd() < 0.05 ? 2 : -1}</CalendarUID>`;
  if (!r.summary && r.percent > 0) t += `<ActualStart>${start}</ActualStart>`;
  if (!r.summary && r.percent === 100) t += `<ActualFinish>${finish}</ActualFinish>`;
  if (!r.summary && NOTES > 0) {
    let note = "";
    while (note.length < NOTES) note += filler;
    t += `<Notes>${esc(note.slice(0, NOTES))}</Notes>`;
  }
  if (r.pred) {
    t += `<PredecessorLink><PredecessorUID>${r.pred.uid}</PredecessorUID><Type>1</Type><CrossProject>0</CrossProject><LinkLag>${r.pred.lagDays * 4800}</LinkLag><LagFormat>7</LagFormat></PredecessorLink>`;
  }
  if (!r.summary) {
    t += `<ExtendedAttribute><FieldID>188743731</FieldID><Value>${AREAS[r.uid % AREAS.length]}</Value></ExtendedAttribute>`;
    t += `<ExtendedAttribute><FieldID>188743767</FieldID><Value>${1 + (r.uid % 50)}</Value></ExtendedAttribute>`;
  }
  t += `<Baseline><Number>0</Number><Start>${start}</Start><Finish>${finish}</Finish><Duration>PT${hours}H0M0S</Duration></Baseline>`;
  t += `</Task>\n`;
  w(t);
}
w(`</Tasks>\n<Resources>\n`);
w(`<Resource><UID>0</UID><ID>0</ID><Type>1</Type><IsNull>0</IsNull></Resource>\n`);
for (let r = 1; r <= resourceCount; r++) {
  const rate = 40 + (r % 9) * 5;
  w(
    `<Resource><UID>${r}</UID><ID>${r}</ID><Name>Crew ${r}</Name><Type>1</Type><IsNull>0</IsNull><Initials>C${r}</Initials><MaxUnits>1.00</MaxUnits>` +
      `<StandardRate>${rate}</StandardRate><StandardRateFormat>2</StandardRateFormat><OvertimeRate>${rate * 1.5}</OvertimeRate><CostPerUse>0</CostPerUse><CalendarUID>1</CalendarUID>` +
      `<Rates><Rate><RatesFrom>1984-01-01T00:00:00</RatesFrom><RatesTo>2027-06-30T23:59:00</RatesTo><RateTable>0</RateTable><StandardRate>${rate}</StandardRate><OvertimeRate>${rate * 1.5}</OvertimeRate></Rate>` +
      `<Rate><RatesFrom>2027-07-01T00:00:00</RatesFrom><RatesTo>2049-12-31T23:59:00</RatesTo><RateTable>0</RateTable><StandardRate>${rate + 5}</StandardRate><OvertimeRate>${(rate + 5) * 1.5}</OvertimeRate></Rate></Rates></Resource>\n`
  );
}
w(`</Resources>\n<Assignments>\n`);
let auid = 1;
for (const r of rows) {
  if (r.summary || r.milestone || rnd() < 0.4) continue;
  const res = 1 + pick(resourceCount);
  const hours = r.days * 8;
  let a = `<Assignment><UID>${auid++}</UID><TaskUID>${r.uid}</TaskUID><ResourceUID>${res}</ResourceUID><Units>1</Units>`;
  a += `<Work>PT${hours}H0M0S</Work><Start>${iso(r.startMs)}T08:00:00</Start><Finish>${iso(r.finishMs)}T17:00:00</Finish><WorkContour>0</WorkContour>`;
  // Hours by day, one record per working day (what Project writes for a flat contour).
  for (let d = r.startMs, n = 0; d <= r.finishMs && n < 40; d += DAY) {
    if (!isWorking(d)) continue;
    n += 1;
    const day = iso(d);
    a += `<TimephasedData><Type>1</Type><UID>${auid}</UID><Start>${day}T08:00:00</Start><Finish>${day}T17:00:00</Finish><Unit>2</Unit><Value>PT8H0M0S</Value></TimephasedData>`;
  }
  a += `</Assignment>\n`;
  w(a);
}
w(`</Assignments>\n</Project>\n`);
out.end(() => {
  const bytes = fs.statSync(OUT).size;
  console.log(`${OUT}: ${TASKS} tasks, ${resourceCount} resources, ${auid - 1} assignments, ${(bytes / 1024 / 1024).toFixed(1)} MB`);
});
void pad;
