import { describe, expect, it } from "vitest";

import { evaluateFormula, MAX_FORMULA_LENGTH } from "@/lib/formula";
import { fieldRefs, functionNames, parseFormula, type Node } from "@/lib/formula/parser";
import { tokenize } from "@/lib/formula/tokenizer";
import { FormulaError } from "@/lib/formula/values";

/** Tree as a compact string, to check precedence. */
function show(n: Node): string {
  switch (n.k) {
    case "num":
      return String(n.v);
    case "str":
      return JSON.stringify(n.v);
    case "date":
      return `#${n.day}#`;
    case "bool":
      return n.v ? "T" : "F";
    case "null":
      return "null";
    case "field":
      return `[${n.name}]`;
    case "call":
      return `${n.name}(${n.args.map(show).join(",")})`;
    case "neg":
      return `(-${show(n.a)})`;
    case "not":
      return `(not ${show(n.a)})`;
    case "bin":
      return `(${show(n.a)} ${n.op} ${show(n.b)})`;
  }
}

function parseError(src: string): FormulaError {
  try {
    parseFormula(src);
  } catch (e) {
    expect(e).toBeInstanceOf(FormulaError);
    return e as FormulaError;
  }
  throw new Error(`expected ${src} not to parse`);
}

describe("tokenizer", () => {
  it("reads fields, text, numbers, dates, words and operators", () => {
    const toks = tokenize('IIf([% Complete] >= 50, "Half ""done""", #2026-01-31#) & x <> 1.5e2 Mod 2');
    expect(toks.map((t) => `${t.kind}:${t.text}`)).toEqual([
      "ident:IIf",
      "lparen:(",
      "field:% Complete",
      "op:>=",
      "num:50",
      "comma:,",
      'str:Half "done"',
      "comma:,",
      "date:2026-01-31",
      "rparen:)",
      "op:&",
      "ident:x",
      "op:<>",
      "num:1.5e2",
      "op:mod",
      "num:2",
      "eof:",
    ]);
    expect(toks[0]!.pos).toBe(0);
    expect(toks[2]!.pos).toBe(4);
  });

  it("refuses characters that are not formula syntax, with their position", () => {
    try {
      tokenize("1 + @");
      throw new Error("no error");
    } catch (e) {
      expect((e as FormulaError).message).toBe('"@" is not part of a formula.');
      expect((e as FormulaError).pos).toBe(4);
    }
    expect(() => tokenize("[Start")).toThrow(/no closing \]/);
    expect(() => tokenize('"open')).toThrow(/no closing "/);
    expect(() => tokenize("#2026-01-01")).toThrow(/no closing #/);
    expect(() => tokenize("1 ]")).toThrow(/has no \[/);
    expect(() => tokenize("[ ]")).toThrow(/Empty field name/);
  });

  it("caps a formula at 2,000 characters", () => {
    expect(MAX_FORMULA_LENGTH).toBe(2000);
    const ok = Array.from({ length: 1000 }, () => "1").join("+");
    expect(ok.length).toBe(1999);
    expect(evaluateFormula(ok)).toBe(1000);
    const tooLong = `${ok}+1`;
    expect(() => tokenize(tooLong)).toThrow("The formula is 2,001 characters long; the most is 2,000.");
    expect(() => evaluateFormula(tooLong)).toThrow(FormulaError);
  });
});

describe("parser", () => {
  it("follows VBA precedence", () => {
    expect(show(parseFormula("1 + 2 * 3"))).toBe("(1 + (2 * 3))");
    expect(show(parseFormula("1 - 2 - 3"))).toBe("((1 - 2) - 3)");
    expect(show(parseFormula("-2 ^ 2"))).toBe("(-(2 ^ 2))");
    expect(show(parseFormula("2 ^ -1"))).toBe("(2 ^ (-1))");
    expect(show(parseFormula("a & b = c"))).toBe("((a() & b()) = c())");
    expect(show(parseFormula("1 + 2 & 3"))).toBe("((1 + 2) & 3)");
    expect(show(parseFormula("Not [A] = 1 And [B]"))).toBe("((not ([A] = 1)) and [B])");
    expect(show(parseFormula("A Or B And C"))).toBe("(A() or (B() and C()))");
    expect(show(parseFormula("A Xor B Or C"))).toBe("(A() xor (B() or C()))");
    expect(show(parseFormula("7 Mod 3 * 2"))).toBe("(7 mod (3 * 2))");
    expect(show(parseFormula("7 \\ 2 * 2"))).toBe("(7 \\ (2 * 2))");
    expect(show(parseFormula("1 + 7 Mod 3"))).toBe("(1 + (7 mod 3))");
    expect(show(parseFormula("1 < 2 = True"))).toBe("((1 < 2) = T)");
  });

  it("reads calls, constants and dates", () => {
    expect(show(parseFormula('IIf(True, "a", Null)'))).toBe('IIf(T,"a",null)');
    expect(show(parseFormula("Now()"))).toBe("Now()");
    expect(show(parseFormula("Max(1, 2, 3)"))).toBe("Max(1,2,3)");
    expect(show(parseFormula("Yes = No"))).toBe("(T = F)");
    expect(show(parseFormula("#NA#"))).toBe("null");
    expect(show(parseFormula("#1/31/2026# < #2026-02-01#"))).toBe("(#20484# < #20485#)");
    expect(show(parseFormula("((1))"))).toBe("1");
  });

  it("lists the fields and functions a formula uses", () => {
    const ast = parseFormula("IIf([Total Slack] < 0, [Risk], ProjDateDiff([Finish], [deadline]) + [total slack])");
    expect(fieldRefs(ast)).toEqual(["Total Slack", "Risk", "Finish", "deadline"]);
    expect(functionNames(ast)).toEqual(["IIf", "ProjDateDiff"]);
  });

  it("says plainly what is wrong and where", () => {
    expect(parseError("").message).toBe("The formula is empty.");
    expect(parseError("1 +").message).toMatch(/ends too early/);
    expect(parseError("(1 + 2").message).toMatch(/Missing \) to close the \( at position 1/);
    expect(parseError("Round(1, 2").message).toMatch(/Missing \) to close Round\(/);
    expect(parseError("1 + 2)").message).toBe("There is a ) with no ( before it.");
    expect(parseError("1 2").message).toBe("Expected an operator before the number 2.");
    expect(parseError("Max(1 2)").message).toMatch(/Expected a comma or \)/);
    expect(parseError("* 2").message).toBe('"*" needs a value before it.');
    expect(parseError("IIf(, 1, 2)").message).toMatch(/missing before the comma/);
    expect(parseError("1 Not 2").message).toMatch(/Not goes before a value/);
    expect(parseError("#tomorrow#").message).toMatch(/is not a date/);
    expect(parseError("1 + 2)").pos).toBe(5);
  });

  it("refuses absurd nesting instead of overflowing the stack", () => {
    const deep = `${"(".repeat(400)}1${")".repeat(400)}`;
    expect(parseError(deep).message).toBe("The formula is nested too deeply.");
  });
});

describe("renameFieldRefs", () => {
  it("renames a field everywhere it is used and leaves the rest as typed", async () => {
    const { renameFieldRefs } = await import("@/lib/formula/parser");
    expect(renameFieldRefs('IIf([Risk  score] > 2, [risk_score], "[Risk score]")', "Risk score", "Risk")).toBe(
      'IIf([Risk] > 2, [Risk], "[Risk score]")'
    );
    expect(renameFieldRefs("[Other] + 1", "Risk", "X")).toBe("[Other] + 1");
    expect(renameFieldRefs("[Risk", "Risk", "X")).toBe("[Risk");
  });
});
