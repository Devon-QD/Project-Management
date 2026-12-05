import fs from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { evaluateFormula } from "@/lib/formula";
import { FUNCTION_NAMES } from "@/lib/formula/functions";
import { FDate, FormulaError, dayFromIso, isoFromDay, type FValue } from "@/lib/formula/values";

const MON_FRI = {
  weekdays: [false, true, true, true, true, true, false],
  exceptions: [{ date: "2026-01-19", working: false }],
};

function run(f: string, fields: Record<string, FValue> = {}) {
  return evaluateFormula(f, fields, { today: "2026-01-15", calendar: MON_FRI });
}

function date(iso: string, end = false) {
  return new FDate(dayFromIso(iso)!, end);
}

function iso(v: FValue) {
  expect(v).toBeInstanceOf(FDate);
  return isoFromDay((v as FDate).day);
}

function fails(f: string, fields: Record<string, FValue> = {}): string {
  try {
    run(f, fields);
  } catch (e) {
    expect(e).toBeInstanceOf(FormulaError);
    return (e as Error).message;
  }
  throw new Error(`expected ${f} to fail`);
}

describe("operators", () => {
  it("arithmetic with VBA precedence", () => {
    expect(run("1 + 2 * 3")).toBe(7);
    expect(run("(1 + 2) * 3")).toBe(9);
    expect(run("10 - 4 - 3")).toBe(3);
    expect(run("12 / 4 / 3")).toBe(1);
    expect(run("2 ^ 3")).toBe(8);
    expect(run("-2 ^ 2")).toBe(-4);
    expect(run("2 ^ 3 ^ 2")).toBe(64);
    expect(run("7 \\ 2")).toBe(3);
    expect(run("-7 \\ 2")).toBe(-3);
    expect(run("7 Mod 3")).toBe(1);
    expect(run("-7 mod 3")).toBe(-1);
    expect(run("2 + 7 Mod 3")).toBe(3);
    expect(run("--3")).toBe(3);
    expect(run("+3")).toBe(3);
    expect(run(".5 * 4")).toBe(2);
    expect(run("1e3 + 1")).toBe(1001);
  });

  it("& joins text; + joins two texts and adds numbers in text", () => {
    expect(run('"Phase " & 2 & ": " & [Name]', { Name: "Slab" })).toBe("Phase 2: Slab");
    expect(run('"a" + "b"')).toBe("ab");
    expect(run('"2" + 3')).toBe(5);
    expect(run('[Note] & "!"', { Note: null })).toBe("!");
    expect(run('"x" & True')).toBe("xYes");
    expect(run('"Due " & #2026-01-31#')).toBe("Due 31 Jan 2026");
  });

  it("comparisons: numbers, text (ignoring capitals), dates, Yes/No", () => {
    expect(run("1 < 2")).toBe(true);
    expect(run("2 <= 2")).toBe(true);
    expect(run("3 > 2")).toBe(true);
    expect(run("2 >= 3")).toBe(false);
    expect(run("2 = 2")).toBe(true);
    expect(run("2 <> 2")).toBe(false);
    expect(run('"abc" = "ABC"')).toBe(true);
    expect(run('"apple" < "banana"')).toBe(true);
    expect(run('"10" = 10')).toBe(true);
    expect(run("[Finish] > [Deadline]", { Finish: date("2026-02-02"), Deadline: date("2026-01-30") })).toBe(true);
    expect(run('[Finish] = "2026-02-02"', { Finish: date("2026-02-02", true) })).toBe(true);
    expect(run("[Flag] = Yes", { Flag: true })).toBe(true);
    expect(run("[Flag] = No", { Flag: true })).toBe(false);
    expect(run("[Flag] = True", { Flag: true })).toBe(true);
  });

  it("nothing (NA) equals nothing; order tests with nothing are not true", () => {
    expect(run('[Deadline] = ProjDateValue("NA")', { Deadline: null })).toBe(true);
    expect(run('[Deadline] <> ProjDateValue("NA")', { Deadline: date("2026-01-30") })).toBe(true);
    expect(run('[Text] = ""', { Text: null })).toBe(true);
    expect(run("[Deadline] < [Finish]", { Deadline: null, Finish: date("2026-01-30") })).toBe(null);
    expect(run('IIf([Deadline] < [Finish], "late", "ok")', { Deadline: null, Finish: date("2026-01-30") })).toBe("ok");
    expect(run("Null = Null")).toBe(true);
    expect(run("#NA# = Null")).toBe(true);
  });

  it("And, Or, Xor, Not", () => {
    expect(run("1 < 2 And 2 < 3")).toBe(true);
    expect(run("1 > 2 And 2 < 3")).toBe(false);
    expect(run("1 > 2 Or 2 < 3")).toBe(true);
    expect(run("1 > 2 Or 2 > 3")).toBe(false);
    expect(run("True Xor True")).toBe(false);
    expect(run("True Xor False")).toBe(true);
    expect(run("Not 1 = 2")).toBe(true);
    expect(run("Not [Critical]", { Critical: false })).toBe(true);
    expect(run("Not 1 > 0 Or True")).toBe(true);
  });

  it("dates: + and - days, date - date is calendar days", () => {
    expect(iso(run("[Start] + 3", { Start: date("2026-01-30") }))).toBe("2026-02-02");
    expect(iso(run("3 + [Start]", { Start: date("2026-01-30") }))).toBe("2026-02-02");
    expect(iso(run("[Start] - 1", { Start: date("2026-01-01") }))).toBe("2025-12-31");
    expect(run("[Finish] - [Start]", { Start: date("2026-01-01"), Finish: date("2026-01-31") })).toBe(30);
    expect(fails("[Start] + [Finish]", { Start: date("2026-01-01"), Finish: date("2026-01-31") })).toMatch(/cannot be added/);
    expect(fails("1 - [Start]", { Start: date("2026-01-01") })).toMatch(/cannot be taken away/);
    expect(fails("-[Start]", { Start: date("2026-01-01") })).toMatch(/negative/);
  });

  it("nothing propagates through arithmetic", () => {
    expect(run("[Cost] * 2", { Cost: null })).toBe(null);
    expect(run("[Cost] + 1", { Cost: null })).toBe(null);
    expect(run("-[Cost]", { Cost: null })).toBe(null);
  });

  it("plain errors for bad arithmetic", () => {
    expect(fails("1 / 0")).toBe("Division by zero.");
    expect(fails("1 \\ 0")).toBe("Division by zero.");
    expect(fails("1 Mod 0")).toBe("Mod by zero.");
    expect(fails('"abc" * 2')).toMatch(/needs a number but got the text "abc"/);
    expect(fails("(-8) ^ 0.5")).toMatch(/not a number/);
    expect(fails("[Start] * 2", { Start: date("2026-01-01") })).toMatch(/ProjDateDiff/);
    expect(fails('#2026-01-01# < "soon"')).toMatch(/A date cannot be compared/);
  });
});

describe("functions", () => {
  it("IIf picks a branch and never evaluates the other", () => {
    expect(run('IIf([Total Slack] < 0, "Late", "On time")', { "Total Slack": -2 })).toBe("Late");
    expect(run('IIf([Total Slack] < 0, "Late", "On time")', { "Total Slack": 3 })).toBe("On time");
    expect(run("IIf([Duration] = 0, 0, [Work] / [Duration])", { Duration: 0, Work: 10 })).toBe(0);
  });

  it("Switch gives the first true pair, else nothing", () => {
    const f = 'Switch([% Complete] = 100, "Done", [% Complete] > 0, "Started", True, "Not started")';
    expect(run(f, { "% Complete": 100 })).toBe("Done");
    expect(run(f, { "% Complete": 40 })).toBe("Started");
    expect(run(f, { "% Complete": 0 })).toBe("Not started");
    expect(run('Switch(1 > 2, "x")')).toBe(null);
    expect(fails('Switch(True, "a", False)')).toMatch(/pairs/);
  });

  it("Choose picks by number", () => {
    expect(run('Choose(2, "a", "b", "c")')).toBe("b");
    expect(run('Choose(4, "a", "b", "c")')).toBe(null);
    expect(run('Choose(0, "a")')).toBe(null);
    expect(run('Choose(2.9, "a", "b")')).toBe("b");
  });

  it("numbers: Abs, Round (to even, as Project), Int, Fix, Sgn, Sqr", () => {
    expect(run("Abs(-3.5)")).toBe(3.5);
    expect(run("Round(2.5)")).toBe(2);
    expect(run("Round(3.5)")).toBe(4);
    expect(run("Round(-2.5)")).toBe(-2);
    expect(run("Round(2.567, 2)")).toBe(2.57);
    expect(run("Round(1.005, 2)")).toBe(1);
    expect(fails("Round(1, 11)")).toMatch(/0 to 10/);
    expect(run("Int(-2.5)")).toBe(-3);
    expect(run("Int(2.9)")).toBe(2);
    expect(run("Fix(-2.5)")).toBe(-2);
    expect(run("Sgn(-4)")).toBe(-1);
    expect(run("Sgn(0)")).toBe(0);
    expect(run("Sqr(9)")).toBe(3);
    expect(fails("Sqr(-1)")).toMatch(/negative/);
    expect(run("Abs([X])", { X: null })).toBe(null);
  });

  it("Min and Max of numbers or dates, skipping blanks", () => {
    expect(run("Min(3, 1, 2)")).toBe(1);
    expect(run("Max(3, 1, 2)")).toBe(3);
    expect(run("Max([A], 2)", { A: null })).toBe(2);
    expect(iso(run("Max([Finish], [Deadline])", { Finish: date("2026-02-02"), Deadline: date("2026-03-01") }))).toBe("2026-03-01");
    expect(iso(run("Min([Finish], [Deadline])", { Finish: date("2026-02-02"), Deadline: date("2026-03-01") }))).toBe("2026-02-02");
    expect(run("Min([A], [B])", { A: null, B: null })).toBe(null);
    expect(fails("Max(1, #2026-01-01#)")).toMatch(/cannot compare dates with numbers/);
  });

  it("text: Len, Left, Right, Mid, InStr, Trim, LTrim, RTrim, UCase, LCase, Replace", () => {
    expect(run('Len("Slab")')).toBe(4);
    expect(run("Len([X])", { X: null })).toBe(null);
    expect(run('Left("Level 2 slab", 7)')).toBe("Level 2");
    expect(run('Right("Level 2 slab", 4)')).toBe("slab");
    expect(run('Right("ab", 0)')).toBe("");
    expect(run('Mid("Level 2 slab", 7, 1)')).toBe("2");
    expect(run('Mid("Level 2 slab", 9)')).toBe("slab");
    expect(run('InStr("Pour slab", "SLAB")')).toBe(6);
    expect(run('InStr("Pour slab", "beam")')).toBe(0);
    expect(run('InStr(7, "slab slab", "slab")')).toBe(0);
    expect(run('InStr(2, "slab slab", "slab")')).toBe(6);
    expect(run('Trim("  x  ")')).toBe("x");
    expect(run('LTrim("  x  ")')).toBe("x  ");
    expect(run('RTrim("  x  ")')).toBe("  x");
    expect(run('UCase("Slab")')).toBe("SLAB");
    expect(run('LCase("Slab")')).toBe("slab");
    expect(run('Replace("L1-L2", "-", " to ")')).toBe("L1 to L2");
    expect(fails('Left("x", -1)')).toMatch(/0 or more/);
    expect(fails('Mid("x", 0)')).toMatch(/position 1/);
  });

  it("conversions: CStr, Val, CDbl, CInt, CBool, IsNumeric, IsDate, IsNull", () => {
    expect(run("CStr(2.5)")).toBe("2.5");
    expect(run('Val("12 days")')).toBe(12);
    expect(run('Val("days")')).toBe(0);
    expect(run('CDbl("1,250.5")')).toBe(1250.5);
    expect(run("CInt(2.5)")).toBe(2);
    expect(run('CBool("Yes")')).toBe(true);
    expect(run("CBool(0)")).toBe(false);
    expect(run('IsNumeric("12")')).toBe(true);
    expect(run('IsNumeric("x")')).toBe(false);
    expect(run('IsDate("31 Jan 2026")')).toBe(true);
    expect(run('IsDate("soon")')).toBe(false);
    expect(run("IsNull([Deadline])", { Deadline: null })).toBe(true);
    expect(run("IsNull([Deadline])", { Deadline: date("2026-01-01") })).toBe(false);
  });

  it("Format: number, percent, currency, date patterns and named formats", () => {
    expect(run('Format(1234.5, "#,##0.00")')).toBe("1,234.50");
    expect(run('Format(0.256, "0%")')).toBe("26%");
    expect(run('Format(3.14159, "0.0")')).toBe("3.1");
    expect(run('Format(3, "0.0 ""days""")')).toBe("3.0 days");
    expect(run('Format(-1234.5, "Currency")')).toBe("-$1,234.50");
    expect(run('Format(#2026-01-31#, "dd/mm/yyyy")')).toBe("31/01/2026");
    expect(run('Format(#2026-01-31#, "d mmm")')).toBe("31 Jan");
    expect(run('Format(#2026-01-31#, "dddd")')).toBe("Saturday");
    expect(run('Format(#2026-01-31#, "Short Date")')).toBe("31/01/2026");
    expect(run('Format(True, "Yes/No")')).toBe("Yes");
    expect(run("Format(42)")).toBe("42");
  });

  it("dates: Now, Date, Year, Month, Day, Weekday, ProjDateValue, DateValue, CDate", () => {
    expect(iso(run("Now()"))).toBe("2026-01-15");
    expect(iso(run("Now"))).toBe("2026-01-15");
    expect(iso(run("Date()"))).toBe("2026-01-15");
    expect(run("Year(#2026-01-31#)")).toBe(2026);
    expect(run("Month(#2026-01-31#)")).toBe(1);
    expect(run("Day(#2026-01-31#)")).toBe(31);
    expect(run("Weekday(#2026-01-31#)")).toBe(7);
    expect(run("Year([D])", { D: null })).toBe(null);
    expect(iso(run('ProjDateValue("1/31/2026")'))).toBe("2026-01-31");
    expect(run('ProjDateValue("NA")')).toBe(null);
    expect(iso(run('DateValue("2026-01-31")'))).toBe("2026-01-31");
    expect(iso(run('CDate("31 Jan 2026")'))).toBe("2026-01-31");
    expect(fails('DateValue("soon")')).toMatch(/needs a date/);
  });

  it("ProjDateDiff counts working days on the project calendar, as Project does with start and finish", () => {
    // Mon 12 Jan start → Fri 16 Jan finish: 5 working days.
    expect(run("ProjDateDiff([Start], [Finish])", { Start: date("2026-01-12"), Finish: date("2026-01-16", true) })).toBe(5);
    // Mon 19 Jan is a holiday on this calendar.
    expect(run("ProjDateDiff([Start], [Finish])", { Start: date("2026-01-16"), Finish: date("2026-01-20", true) })).toBe(2);
    // Finish to deadline on the same day: 0; deadline before finish: negative.
    expect(run("ProjDateDiff([Finish], [Deadline])", { Finish: date("2026-01-16", true), Deadline: date("2026-01-16", true) })).toBe(0);
    expect(run("ProjDateDiff([Finish], [Deadline])", { Finish: date("2026-01-16", true), Deadline: date("2026-01-14", true) })).toBe(-2);
    expect(run("ProjDateDiff(#2026-01-12#, #2026-01-12#)")).toBe(0);
    expect(run("ProjDateDiff([A], #2026-01-12#)", { A: null })).toBe(null);
  });

  it("ProjDateAdd and ProjDateSub move by working days", () => {
    expect(iso(run("ProjDateAdd([Start], 5)", { Start: date("2026-01-12") }))).toBe("2026-01-16");
    // Over the weekend and the Monday holiday.
    expect(iso(run("ProjDateAdd([Finish], 1)", { Finish: date("2026-01-16", true) }))).toBe("2026-01-20");
    expect(iso(run("ProjDateSub([Finish], 5)", { Finish: date("2026-01-16", true) }))).toBe("2026-01-12");
    expect(iso(run("ProjDateAdd(#2026-01-17#, 0)"))).toBe("2026-01-20");
    expect(iso(run("ProjDateAdd([Finish], 0)", { Finish: date("2026-01-16", true) }))).toBe("2026-01-16");
    expect(iso(run("ProjDateSub(#2026-01-13#, 1)"))).toBe("2026-01-12");
  });

  it("DateDiff and DateAdd count calendar time", () => {
    expect(run('DateDiff("d", #2026-01-01#, #2026-01-31#)')).toBe(30);
    expect(run('DateDiff("y", #2026-01-01#, #2026-01-31#)')).toBe(30);
    expect(run('DateDiff("w", #2026-01-01#, #2026-01-31#)')).toBe(4);
    expect(run('DateDiff("ww", #2026-01-01#, #2026-01-31#)')).toBe(4);
    expect(run('DateDiff("m", #2026-01-31#, #2026-03-01#)')).toBe(2);
    expect(run('DateDiff("q", #2026-01-31#, #2026-07-01#)')).toBe(2);
    expect(run('DateDiff("yyyy", #2025-12-31#, #2026-01-01#)')).toBe(1);
    expect(run('DateDiff("h", #2026-01-01#, #2026-01-02#)')).toBe(24);
    expect(run('DateDiff("n", #2026-01-01#, #2026-01-02#)')).toBe(1440);
    expect(iso(run('DateAdd("d", 3, #2026-01-30#)'))).toBe("2026-02-02");
    expect(iso(run('DateAdd("ww", 1, #2026-01-30#)'))).toBe("2026-02-06");
    expect(iso(run('DateAdd("m", 1, #2026-01-31#)'))).toBe("2026-02-28");
    expect(iso(run('DateAdd("q", 1, #2026-01-31#)'))).toBe("2026-04-30");
    expect(iso(run('DateAdd("yyyy", 1, #2024-02-29#)'))).toBe("2025-02-28");
    expect(fails('DateAdd("h", 1, #2026-01-01#)')).toMatch(/no time of day/);
    expect(fails('DateDiff("fortnight", #2026-01-01#, #2026-01-02#)')).toMatch(/needs an interval/);
  });

  it("every listed function has a test in this file", () => {
    const src = fs.readFileSync(fileURLToPath(import.meta.url), "utf8");
    const missing = FUNCTION_NAMES.filter((name) => !new RegExp(`\\b${name}\\(`).test(src));
    expect(missing).toEqual([]);
  });
});

describe("Project syntax samples", () => {
  const today = { today: "2026-01-15", calendar: MON_FRI };

  it("schedule RAG from slack", () => {
    const f = 'IIf([Total Slack] < 0, "Red", IIf([Total Slack] < 5, "Amber", "Green"))';
    expect(evaluateFormula(f, { "Total Slack": -1 }, today)).toBe("Red");
    expect(evaluateFormula(f, { "Total Slack": 3 }, today)).toBe("Amber");
    expect(evaluateFormula(f, { "Total Slack": 9 }, today)).toBe("Green");
  });

  it("days to deadline, with no deadline set", () => {
    const f = 'IIf([Deadline] = ProjDateValue("NA"), 0, ProjDateDiff([Finish], [Deadline]))';
    expect(evaluateFormula(f, { Deadline: null, Finish: date("2026-01-16", true) }, today)).toBe(0);
    expect(evaluateFormula(f, { Deadline: date("2026-01-22", true), Finish: date("2026-01-16", true) }, today)).toBe(3);
  });

  it("status words from percent complete and dates", () => {
    const f = 'Switch([% Complete] = 100, "Complete", [Finish] < Now(), "Late", [Start] <= Now(), "In progress", True, "Future")';
    expect(evaluateFormula(f, { "% Complete": 20, Start: date("2026-01-12"), Finish: date("2026-01-14", true) }, today)).toBe("Late");
    expect(evaluateFormula(f, { "% Complete": 20, Start: date("2026-01-12"), Finish: date("2026-01-20", true) }, today)).toBe("In progress");
  });

  it("cost per working day and a label", () => {
    expect(
      evaluateFormula(
        'Format([Cost] / ProjDateDiff([Start], [Finish]), "#,##0") & " a day"',
        { Cost: 12500, Start: date("2026-01-12"), Finish: date("2026-01-16", true) },
        today
      )
    ).toBe("2,500 a day");
  });

  it("smart quotes from a pasted formula", () => {
    expect(evaluateFormula("IIf(1 > 0, “yes”, “no”)", {}, today)).toBe("yes");
  });
});
