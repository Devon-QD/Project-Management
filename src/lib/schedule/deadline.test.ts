import { describe, expect, it } from "vitest";

import {
  deadlineDate,
  deadlineOf,
  deadlineStatus,
  finishesAfterDeadline,
} from "@/lib/schedule/deadline";

// February 2027: Monday the 1st, 8th, 15th, 22nd. No T&T holidays.
const MON_FRI = {
  weekdays: [false, true, true, true, true, true, false],
  exceptions: [],
};

describe("deadlineOf", () => {
  it("uses the task's own deadline", () => {
    expect(deadlineOf({ id: "a", deadline: "2027-02-12" })).toEqual({ date: "2027-02-12", source: "task" });
    expect(deadlineOf({ id: "a", deadline: null })).toBeNull();
    expect(deadlineOf({ id: "a" })).toBeNull();
    // Timestamps from the database read as their date.
    expect(deadlineDate({ id: "a", deadline: "2027-02-12T00:00:00.000Z" })).toBe("2027-02-12");
    expect(deadlineDate({ id: "a", deadline: "soon" })).toBeNull();
  });

  it("a contract deadline wins, labelled from contract", () => {
    const contract = { a: "2027-02-10" };
    expect(deadlineOf({ id: "a", deadline: "2027-02-20", contract_deadline_id: "cd-1" }, contract)).toEqual({
      date: "2027-02-10",
      source: "contract",
    });
    // No contract date known (waived, or not loaded): the task's own applies.
    expect(deadlineOf({ id: "a", deadline: "2027-02-20", contract_deadline_id: "cd-1" }, {})).toEqual({
      date: "2027-02-20",
      source: "task",
    });
    // A map entry without a contract link is ignored.
    expect(deadlineOf({ id: "a", deadline: null }, contract)).toBeNull();
  });
});

describe("finishesAfterDeadline", () => {
  it("compares calendar dates, inclusive finish", () => {
    expect(finishesAfterDeadline("2027-02-12", "2027-02-12")).toBe(false);
    expect(finishesAfterDeadline("2027-02-15", "2027-02-12")).toBe(true);
    expect(finishesAfterDeadline("2027-02-11", "2027-02-12")).toBe(false);
    expect(finishesAfterDeadline(null, "2027-02-12")).toBe(false);
    expect(finishesAfterDeadline("2027-02-15", null)).toBe(false);
  });
});

describe("deadlineStatus: plain words", () => {
  it("late by working days, skipping the weekend", () => {
    // Deadline Friday 12th, finish Wednesday 17th: Mon, Tue, Wed = 3.
    expect(
      deadlineStatus({ deadline: "2027-02-12", finish: "2027-02-17", calendar: MON_FRI })
    ).toEqual({ state: "late", days: 3, text: "Finishes 3 working days after its deadline" });
    expect(deadlineStatus({ deadline: "2027-02-12", finish: "2027-02-15", calendar: MON_FRI })?.text).toBe(
      "Finishes 1 working day after its deadline"
    );
  });

  it("a finish on a non-working day after the deadline still reads late", () => {
    expect(deadlineStatus({ deadline: "2027-02-12", finish: "2027-02-13", calendar: MON_FRI })).toMatchObject({
      state: "late",
      days: 1,
    });
  });

  it("on time and early", () => {
    expect(deadlineStatus({ deadline: "2027-02-12", finish: "2027-02-12", calendar: MON_FRI })).toEqual({
      state: "on",
      days: 0,
      text: "Finishes on its deadline",
    });
    // Finish Monday 8th, deadline Friday 12th: Tue–Fri = 4.
    expect(deadlineStatus({ deadline: "2027-02-12", finish: "2027-02-08", calendar: MON_FRI })).toEqual({
      state: "early",
      days: 4,
      text: "Finishes 4 working days before its deadline",
    });
  });

  it("done tasks use the actual finish and past tense", () => {
    expect(
      deadlineStatus({
        deadline: "2027-02-12",
        finish: "2027-02-10",
        actualFinish: "2027-02-16",
        done: true,
        calendar: MON_FRI,
      })
    ).toEqual({ state: "missed", days: 2, text: "Finished 2 working days after its deadline" });
    expect(
      deadlineStatus({ deadline: "2027-02-12", finish: "2027-02-12", done: true, calendar: MON_FRI })
    ).toEqual({ state: "met", days: 0, text: "Finished on its deadline" });
    expect(
      deadlineStatus({ deadline: "2027-02-12", finish: "2027-02-11", done: true, calendar: MON_FRI })?.text
    ).toBe("Finished 1 working day before its deadline");
  });

  it("uses the T&T default calendar when none is given, and needs a finish", () => {
    // 2027-08-31 (Independence Day) is a holiday: Mon 30 Aug → Wed 1 Sep is 1 working day late.
    expect(deadlineStatus({ deadline: "2027-08-30", finish: "2027-09-01" })?.days).toBe(1);
    expect(deadlineStatus({ deadline: "2027-02-12", finish: null })).toBeNull();
  });
});
