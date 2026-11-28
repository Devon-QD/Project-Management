import { describe, expect, it } from "vitest";

import {
  chainPackageStepDates,
  defaultPackageStepDates,
  packageKpis,
  phaseStepsProgress,
  stepCalendarDays,
  stepsProgress,
  type ProgressStep,
} from "@/modules/procurement/packages/progress";
import type { StepStatus } from "@/modules/procurement/packages/phases";

function step(
  key: string,
  status: StepStatus,
  planned_end: string | null = null
): ProgressStep {
  return { key, phase_id: key[0]!.toUpperCase(), status, planned_end };
}

describe("stepsProgress", () => {
  it("counts done as 1, in progress as 0.5, not started as 0", () => {
    const p = stepsProgress([
      step("a1", "done"),
      step("a2", "in_progress"),
      step("a3", "not_started"),
      step("a4", "not_started"),
    ]);
    expect(p).toMatchObject({ done: 1, inProgress: 1, total: 4, pct: 38 });
    expect(p.status).toBe("in_progress");
  });

  it("moves the percentage when a step goes not started → in progress", () => {
    const before = stepsProgress([step("a1", "not_started"), step("a2", "done")]);
    const after = stepsProgress([step("a1", "in_progress"), step("a2", "done")]);
    expect(before.pct).toBe(50);
    expect(after.pct).toBe(75);
  });

  it("excludes N/A steps from the denominator", () => {
    const p = stepsProgress([
      step("b1", "done"),
      step("b2", "na"),
      step("b3", "not_started"),
    ]);
    expect(p).toMatchObject({ done: 1, total: 2, pct: 50 });
  });

  it("is done at 100% when every applicable step is done", () => {
    const p = stepsProgress([step("c1", "done"), step("c2", "na")]);
    expect(p).toMatchObject({ done: 1, total: 1, pct: 100, status: "done" });
  });

  it("treats an all-N/A phase as complete rather than 0%", () => {
    const p = stepsProgress([step("d1", "na"), step("d2", "na")]);
    expect(p).toMatchObject({ total: 0, pct: 100, status: "na" });
  });

  it("is not started with 0% when nothing has moved", () => {
    expect(stepsProgress([step("e1", "not_started")])).toMatchObject({
      pct: 0,
      status: "not_started",
    });
  });

  it("handles an empty list", () => {
    expect(stepsProgress([])).toMatchObject({
      done: 0,
      total: 0,
      status: "not_started",
    });
  });
});

describe("phaseStepsProgress", () => {
  it("only looks at the requested phase", () => {
    const steps = [step("a1", "done"), step("b1", "not_started")];
    expect(phaseStepsProgress(steps, "A").pct).toBe(100);
    expect(phaseStepsProgress(steps, "B").pct).toBe(0);
  });
});

describe("stepCalendarDays", () => {
  it("counts inclusive calendar days, including weekends", () => {
    expect(stepCalendarDays("2026-01-09", "2026-01-12")).toBe(4);
    expect(stepCalendarDays("2026-01-09", "2026-01-09")).toBe(1);
    expect(stepCalendarDays("2026-01-28", "2026-02-02")).toBe(6);
  });

  it("is 0 when dates are missing or inverted", () => {
    expect(stepCalendarDays(null, "2026-01-12")).toBe(0);
    expect(stepCalendarDays("2026-01-12", "2026-01-09")).toBe(0);
  });
});

describe("chainPackageStepDates", () => {
  it("chains inclusive calendar days including weekends", () => {
    const spans = chainPackageStepDates("2026-03-06", [
      { key: "a", durationDays: 3 },
      { key: "b", durationDays: 2 },
      { key: "gate", durationDays: 0 },
      { key: "c", durationDays: 1 },
    ]);
    expect(spans).toEqual([
      { key: "a", planned_start: "2026-03-06", planned_end: "2026-03-08" },
      { key: "b", planned_start: "2026-03-09", planned_end: "2026-03-10" },
      { key: "gate", planned_start: "2026-03-11", planned_end: "2026-03-11" },
      { key: "c", planned_start: "2026-03-12", planned_end: "2026-03-12" },
    ]);
    expect(stepCalendarDays(spans[0]!.planned_start, spans[0]!.planned_end)).toBe(
      3
    );
  });

  it("builds A–H defaults from one start date", () => {
    const spans = defaultPackageStepDates("2026-03-02");
    const prf = spans.find((s) => s.key === "a_prf")!;
    const funds = spans.find((s) => s.key === "a_funds")!;
    const method = spans.find((s) => s.key === "a_method")!;
    expect(prf).toEqual({
      key: "a_prf",
      planned_start: "2026-03-02",
      planned_end: "2026-03-04",
    });
    expect(funds.planned_start).toBe("2026-03-05");
    expect(method.planned_start).toBe(method.planned_end);
    expect(spans[0]!.planned_start).toBe("2026-03-02");
    expect(spans.at(-1)!.planned_end >= spans[0]!.planned_start).toBe(true);
  });
});

describe("packageKpis", () => {
  const steps = [
    step("a1", "done", "2026-01-10"),
    step("a2", "in_progress", "2026-01-20"),
    step("b1", "not_started", "2026-03-01"),
    step("b2", "na", "2026-01-01"),
  ];

  it("derives totals from the saved step statuses", () => {
    const k = packageKpis(steps, "2026-02-01");
    expect(k.stepsDone).toBe(1);
    expect(k.stepsInProgress).toBe(1);
    expect(k.stepsTotal).toBe(3);
    expect(k.stepsNotStarted).toBe(1);
    expect(k.overallPct).toBe(50);
  });

  it("counts open steps past their planned end as overdue (not N/A or done)", () => {
    expect(packageKpis(steps, "2026-02-01").overdueSteps).toBe(1);
    expect(packageKpis(steps, "2026-01-05").overdueSteps).toBe(0);
    expect(packageKpis(steps, "2026-04-01").overdueSteps).toBe(2);
  });

  it("reports the first open step as next", () => {
    const k = packageKpis(steps, "2026-02-01", (key) => `label:${key}`);
    expect(k.nextStep).toEqual({
      key: "a2",
      label: "label:a2",
      plannedEnd: "2026-01-20",
    });
  });

  it("counts a phase with only N/A steps as complete", () => {
    const k = packageKpis([step("a1", "done"), step("b1", "na")], "2026-02-01");
    expect(k.phasesComplete).toBe(2);
    expect(k.nextStep).toBeNull();
  });

  it("recomputes immediately when a step is saved", () => {
    const saved = steps.map((s) =>
      s.key === "b1" ? { ...s, status: "done" as const } : s
    );
    expect(packageKpis(saved, "2026-02-01").overallPct).toBe(83);
    expect(packageKpis(saved, "2026-02-01").stepsDone).toBe(2);
  });
});
