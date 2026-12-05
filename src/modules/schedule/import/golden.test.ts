/**
 * Golden-file import checks: every sample schedule in fixtures/schedule is
 * parsed and compared field-by-field with fixtures/schedule/golden/<file>.json
 * (task names, outline, dates, milestones, progress, links + lags).
 *
 * A parser change that moves a date or drops a link fails here with a diff.
 * After an intended change, refresh the goldens and review the JSON diff:
 *
 *   UPDATE_GOLDEN=1 scripts/test-docker.sh npx vitest run src/modules/schedule/import/golden.test.ts
 *
 * MPXJ formats (.mpp/.mpx/.planner/.gan) need Java 21 (CI + test-docker have it).
 */
import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { parseSchedule } from "@/modules/schedule/import/parse";
import type { CanonicalSchedule } from "@/modules/schedule/import/types";

const ROOT = path.join(process.cwd(), "fixtures/schedule");
const GOLDEN = path.join(ROOT, "golden");
const UPDATE = process.env.UPDATE_GOLDEN === "1";

const FIXTURES = [
  "sample.mpx",
  "mpp9task.mpp",
  ...fs.readdirSync(path.join(ROOT, "mpxj")).map((f) => `mpxj/${f}`),
  ...fs.readdirSync(path.join(ROOT, "csv")).map((f) => `csv/${f}`),
].sort();

export function summarize(parsed: CanonicalSchedule) {
  const nameOf = new Map(parsed.tasks.map((t) => [t.uid, t.name]));
  return {
    format: parsed.format,
    taskCount: parsed.tasks.length,
    linkCount: parsed.tasks.reduce((n, t) => n + t.predecessors.length, 0),
    calendars: parsed.calendars.length,
    resources: parsed.resources.map((r) => r.name).sort(),
    tasks: parsed.tasks.map((t) => ({
      name: t.name,
      wbs: t.wbs || undefined,
      outline: t.outlineLevel,
      start: t.start,
      finish: t.finish,
      milestone: t.milestone || undefined,
      summary: t.summary || undefined,
      percent: t.percent || undefined,
      preds: t.predecessors.length
        ? t.predecessors.map(
            (p) => `${nameOf.get(p.uid) ?? `#${p.uid}`} ${p.type}${p.lagDays ? (p.lagDays > 0 ? "+" : "") + p.lagDays : ""}`
          )
        : undefined,
    })),
  };
}

function load(rel: string) {
  const res = parseSchedule(path.basename(rel), new Uint8Array(fs.readFileSync(path.join(ROOT, rel))));
  if (!res.ok) throw new Error(`${rel}: ${res.error}`);
  return res.parsed;
}

describe("golden imports", () => {
  for (const rel of FIXTURES) {
    it(`${rel} imports exactly as recorded`, () => {
      const actual = JSON.parse(JSON.stringify(summarize(load(rel))));
      const file = path.join(GOLDEN, `${rel.replace(/\//g, "__")}.json`);
      if (UPDATE || !fs.existsSync(file)) {
        if (!UPDATE) throw new Error(`No golden for ${rel}. Run with UPDATE_GOLDEN=1 and review it.`);
        fs.mkdirSync(GOLDEN, { recursive: true });
        fs.writeFileSync(file, JSON.stringify(actual, null, 2) + "\n");
      }
      expect(actual).toEqual(JSON.parse(fs.readFileSync(file, "utf8")));
    });
  }
});

describe("same schedule, every format, same result", () => {
  const strip = (rel: string) => summarize(load(rel)).tasks.map(({ name, start, finish, preds }) => ({ name, start, finish, preds }));

  it("MS Project 98 / 2003 / 2007 binaries and MPX agree", () => {
    const base = strip("mpxj/task-links-project98.mpx");
    for (const rel of [
      "mpxj/task-links-project98-mpp8.mpp",
      "mpxj/task-links-project2003-mpp9.mpp",
      "mpxj/task-links-project2007-mpp12.mpp",
    ]) {
      expect(strip(rel), rel).toEqual(base);
    }
  });

  it("MS Project 2019 .mpp matches its own XML export", () => {
    expect(strip("mpxj/task-links-project2019-mpp14.mpp")).toEqual(strip("mpxj/task-links-project2019-mspdi.xml"));
  });

  it("Primavera XER matches the same project's P6 XML", () => {
    expect(strip("mpxj/percent-complete-8.4.xer")).toEqual(strip("mpxj/percent-complete-8.4.pmxml"));
  });

  it("GanttProject keeps every link (MPXJ drops nested ones)", () => {
    expect(summarize(load("mpxj/HouseBuildingSample.gan")).linkCount).toBe(17);
  });
});
