import { describe, expect, it } from "vitest";

import { earnedSchedule, formatDaysVariance } from "@/lib/evm/earned-schedule";

/** Ten days (100 to 109), 10% a day. */
const even = (d: number) => Math.min(100, Math.max(0, (d - 99) * 10));
const plan = { plannedAt: even, lo: 100, hi: 109 };

describe("earnedSchedule", () => {
  it("is 1.00 on plan, below when behind, above when ahead", () => {
    // Four days passed, 40 / 25 / 60% earned.
    expect(earnedSchedule({ ...plan, asOf: 103, earnedPct: 40 })).toMatchObject({ es: 4, at: 4, spiT: 1, plannedDays: 10 });
    const late = earnedSchedule({ ...plan, asOf: 103, earnedPct: 25 })!;
    expect(late.es).toBeCloseTo(2.5);
    expect(late.svT).toBeCloseTo(-1.5);
    expect(late.spiT).toBeCloseTo(0.625);
    expect(earnedSchedule({ ...plan, asOf: 103, earnedPct: 60 })!.spiT).toBeCloseTo(1.5);
  });

  it("keeps a late finish below 1.00, and stops the clock at the finish", () => {
    const late = { ...plan, earnedPct: 100, finishedOn: 119 };
    expect(earnedSchedule({ ...late, asOf: 119 })).toMatchObject({ es: 10, at: 20, spiT: 0.5 });
    expect(earnedSchedule({ ...late, asOf: 400 })).toMatchObject({ es: 10, at: 20, spiT: 0.5 });
    // Finished early.
    expect(earnedSchedule({ ...plan, earnedPct: 100, finishedOn: 104, asOf: 400 })!.spiT).toBe(2);
  });

  it("does not call work late over days with nothing planned", () => {
    // 50% by day 101, nothing on 102 and 103, the rest on 104 and 105.
    const p = [25, 50, 50, 50, 75, 100];
    const gap = { plannedAt: (d: number) => p[d - 100]!, lo: 100, hi: 105 };
    for (const asOf of [101, 102, 103]) expect(earnedSchedule({ ...gap, asOf, earnedPct: 50 })!.spiT).toBe(1);
    expect(earnedSchedule({ ...gap, asOf: 104, earnedPct: 50 })!.svT).toBe(-1);
    // Still ahead when the work was earned early.
    expect(earnedSchedule({ ...gap, asOf: 100, earnedPct: 50 })!.svT).toBe(1);
  });

  it("counts from the first planned day, whatever the bounds", () => {
    expect(earnedSchedule({ ...plan, lo: 90, hi: 150, asOf: 103, earnedPct: 40 })).toMatchObject({ es: 4, at: 4, plannedDays: 10 });
  });

  it("has nothing to say before the plan starts or without a plan; nothing earned is 0", () => {
    expect(earnedSchedule({ ...plan, asOf: 99, earnedPct: 0 })).toBeNull();
    expect(earnedSchedule({ plannedAt: () => 0, lo: 100, hi: 109, asOf: 103, earnedPct: 0 })).toBeNull();
    expect(earnedSchedule({ ...plan, asOf: 103, earnedPct: 0 })).toMatchObject({ es: 0, spiT: 0 });
  });

  it("words the variance", () => {
    expect([-1.5, 2, 0.01].map(formatDaysVariance)).toEqual(["1.5 days behind", "2.0 days ahead", "On plan"]);
  });
});
