/**
 * Tokens → syntax tree, with a Pratt (precedence-climbing) parser.
 *
 * Precedence follows VBA, which Microsoft Project formulas use, from lowest:
 * Xor, Or, And, Not, comparisons (= <> < > <= >=), &, + -, Mod, \, * /,
 * unary minus, ^. So `-2^2` is -4 and `Not [A] = 1` is `Not ([A] = 1)`.
 */
import { tokenize, type Token } from "@/lib/formula/tokenizer";
import { FormulaError, parseDateText } from "@/lib/formula/values";

export type BinaryOp =
  | "&"
  | "+"
  | "-"
  | "*"
  | "/"
  | "\\"
  | "^"
  | "mod"
  | "="
  | "<>"
  | "<"
  | ">"
  | "<="
  | ">="
  | "and"
  | "or"
  | "xor";

export type Node =
  | { k: "num"; v: number; pos: number }
  | { k: "str"; v: string; pos: number }
  | { k: "date"; day: number; pos: number }
  | { k: "bool"; v: boolean; pos: number }
  | { k: "null"; pos: number }
  | { k: "field"; name: string; pos: number }
  | { k: "call"; name: string; args: Node[]; pos: number }
  | { k: "neg"; a: Node; pos: number }
  | { k: "not"; a: Node; pos: number }
  | { k: "bin"; op: BinaryOp; a: Node; b: Node; pos: number };

/** Left binding power of each infix operator. */
const INFIX: Record<string, number> = {
  xor: 10,
  or: 20,
  and: 30,
  "=": 50,
  "<>": 50,
  "<": 50,
  ">": 50,
  "<=": 50,
  ">=": 50,
  "&": 60,
  "+": 70,
  "-": 70,
  mod: 80,
  "\\": 90,
  "*": 100,
  "/": 100,
  "^": 120,
};
const NOT_BP = 40;
const NEG_BP = 110;

/** Named constants: True/False/Yes/No and Null (Project's NA). */
const CONSTANTS: Record<string, Node["k"]> = {
  true: "bool",
  false: "bool",
  yes: "bool",
  no: "bool",
  null: "null",
};

/** Deepest nesting accepted, so a pathological formula cannot exhaust the stack. */
const MAX_DEPTH = 200;

class Parser {
  private i = 0;
  private depth = 0;
  constructor(private readonly toks: Token[]) {}

  private peek() {
    return this.toks[this.i]!;
  }
  private next() {
    return this.toks[this.i++]!;
  }

  parseAll(): Node {
    if (this.peek().kind === "eof") throw new FormulaError("The formula is empty.", 0);
    const node = this.expr(0);
    const t = this.peek();
    if (t.kind !== "eof") {
      if (t.kind === "rparen") throw new FormulaError("There is a ) with no ( before it.", t.pos);
      throw new FormulaError(`Expected an operator before ${describe(t)}.`, t.pos);
    }
    return node;
  }

  private expr(minBp: number): Node {
    if (++this.depth > MAX_DEPTH) throw new FormulaError("The formula is nested too deeply.", this.peek().pos);
    let left = this.prefix();
    for (;;) {
      const t = this.peek();
      if (t.kind !== "op") break;
      const bp = INFIX[t.text];
      if (bp === undefined) {
        if (t.text === "not") throw new FormulaError("Not goes before a value, as in Not [Critical].", t.pos);
        break;
      }
      if (bp <= minBp) break;
      this.next();
      // All binary operators are left-associative (VBA evaluates 2^3^2 as (2^3)^2).
      const right = this.expr(bp);
      left = { k: "bin", op: t.text as BinaryOp, a: left, b: right, pos: t.pos };
    }
    this.depth -= 1;
    return left;
  }

  private prefix(): Node {
    const t = this.next();
    switch (t.kind) {
      case "num":
        return { k: "num", v: t.num!, pos: t.pos };
      case "str":
        return { k: "str", v: t.text, pos: t.pos };
      case "date": {
        if (t.text.toUpperCase() === "NA") return { k: "null", pos: t.pos };
        const d = parseDateText(t.text);
        if (!d) throw new FormulaError(`#${t.text}# is not a date. Write dates as #2026-01-31# or #1/31/2026#.`, t.pos);
        return { k: "date", day: d.day, pos: t.pos };
      }
      case "field":
        return { k: "field", name: t.text, pos: t.pos };
      case "lparen": {
        const inner = this.expr(0);
        const close = this.next();
        if (close.kind !== "rparen") {
          throw new FormulaError(`Missing ) to close the ( at position ${t.pos + 1}.`, close.pos);
        }
        return inner;
      }
      case "op":
        if (t.text === "-") return { k: "neg", a: this.expr(NEG_BP), pos: t.pos };
        if (t.text === "+") return this.expr(NEG_BP);
        if (t.text === "not") return { k: "not", a: this.expr(NOT_BP), pos: t.pos };
        throw new FormulaError(`${describe(t)} needs a value before it.`, t.pos);
      case "ident": {
        const lower = t.text.toLowerCase();
        if (this.peek().kind === "lparen") return this.call(t);
        const kind = CONSTANTS[lower];
        if (kind === "bool") return { k: "bool", v: lower === "true" || lower === "yes", pos: t.pos };
        if (kind === "null") return { k: "null", pos: t.pos };
        // Now, Date and other no-argument functions may skip the brackets.
        return { k: "call", name: t.text, args: [], pos: t.pos };
      }
      case "rparen":
        throw new FormulaError("A value is missing before ).", t.pos);
      case "comma":
        throw new FormulaError("A value is missing before the comma.", t.pos);
      case "eof":
        throw new FormulaError("The formula ends too early: a value is missing at the end.", t.pos);
    }
  }

  private call(name: Token): Node {
    const open = this.next();
    const args: Node[] = [];
    if (this.peek().kind === "rparen") {
      this.next();
      return { k: "call", name: name.text, args, pos: name.pos };
    }
    for (;;) {
      args.push(this.expr(0));
      const t = this.next();
      if (t.kind === "comma") continue;
      if (t.kind === "rparen") break;
      if (t.kind === "eof") {
        throw new FormulaError(`Missing ) to close ${name.text}( at position ${open.pos + 1}.`, t.pos);
      }
      throw new FormulaError(`Expected a comma or ) in ${name.text}(…) before ${describe(t)}.`, t.pos);
    }
    return { k: "call", name: name.text, args, pos: name.pos };
  }
}

function describe(t: Token): string {
  switch (t.kind) {
    case "num":
      return `the number ${t.text}`;
    case "str":
      return `the text "${t.text}"`;
    case "field":
      return `[${t.text}]`;
    case "ident":
      return t.text;
    case "op":
      return t.text.length > 2 ? t.text.charAt(0).toUpperCase() + t.text.slice(1) : `"${t.text}"`;
    case "date":
      return `#${t.text}#`;
    default:
      return `"${t.text}"`;
  }
}

/** Parse a whole formula. Throws {@link FormulaError} with a position on bad syntax. */
export function parseFormula(src: string): Node {
  return new Parser(tokenize(src)).parseAll();
}

/** Every field name the formula reads, as written (no duplicates, case kept from first use). */
export function fieldRefs(node: Node): string[] {
  const seen = new Map<string, string>();
  const walk = (n: Node) => {
    switch (n.k) {
      case "field":
        if (!seen.has(n.name.toLowerCase())) seen.set(n.name.toLowerCase(), n.name);
        return;
      case "call":
        n.args.forEach(walk);
        return;
      case "neg":
      case "not":
        walk(n.a);
        return;
      case "bin":
        walk(n.a);
        walk(n.b);
        return;
      default:
        return;
    }
  };
  walk(node);
  return [...seen.values()];
}

/** Every function the formula calls, as written. */
export function functionNames(node: Node): string[] {
  const seen = new Map<string, string>();
  const walk = (n: Node) => {
    if (n.k === "call") {
      if (!seen.has(n.name.toLowerCase())) seen.set(n.name.toLowerCase(), n.name);
      n.args.forEach(walk);
    } else if (n.k === "neg" || n.k === "not") walk(n.a);
    else if (n.k === "bin") {
      walk(n.a);
      walk(n.b);
    }
  };
  walk(node);
  return [...seen.values()];
}

/**
 * The formula with `[old]` (any case or spacing) written as `[next]`, the
 * rest left exactly as typed. For renaming a field that other formulas
 * use. A formula that does not tokenize is returned unchanged.
 */
export function renameFieldRefs(src: string, old: string, next: string): string {
  let toks;
  try {
    toks = tokenize(src);
  } catch {
    return src;
  }
  const want = old.toLowerCase().replace(/[\s_]+/g, "");
  let out = "";
  let at = 0;
  for (const t of toks) {
    if (t.kind !== "field" || t.text.toLowerCase().replace(/[\s_]+/g, "") !== want) continue;
    const end = src.indexOf("]", t.pos) + 1;
    out += `${src.slice(at, t.pos)}[${next}]`;
    at = end;
  }
  return out + src.slice(at);
}
