/**
 * Syntax tree → a tree of plain closures, then run per row.
 *
 * Compiling once per field and calling closures per row keeps 10 formula
 * fields on 8,000 tasks well inside 50 ms. Every node counts a step; past
 * {@link MAX_STEPS} the formula stops with an error rather than tie up the
 * server. Nothing is ever handed to eval or Function.
 */
import { FUNCTIONS, type EvalState, type StaticType, type Thunk } from "@/lib/formula/functions";
import type { Node } from "@/lib/formula/parser";
import { roundHalfEven } from "@/lib/formula/format";
import {
  checkText,
  FDate,
  FormulaError,
  numberFromText,
  parseDateText,
  toBool,
  toNumber,
  toText,
  typeName,
  type FValue,
} from "@/lib/formula/values";

/** Most steps one formula may take for one row. */
export const MAX_STEPS = 10_000;

export type FieldAccessor = { type: StaticType; get: Thunk };

/** Field name as written → how to read it. Throws FormulaError for an unknown field. */
export type Resolver = (name: string, pos: number) => FieldAccessor;

function stepLimit(st: EvalState): never {
  throw new FormulaError(
    `The formula took more than ${st.max.toLocaleString("en")} steps for one row and was stopped. Make it shorter.`
  );
}

function arith(op: string, a: FValue, b: FValue): FValue {
  if (a === null || b === null) return null;
  const x = toNumber(a, `"${op}"`)!;
  const y = toNumber(b, `"${op}"`)!;
  let r: number;
  switch (op) {
    case "*":
      r = x * y;
      break;
    case "/":
      if (y === 0) throw new FormulaError("Division by zero.");
      r = x / y;
      break;
    case "\\": {
      const xi = roundHalfEven(x);
      const yi = roundHalfEven(y);
      if (yi === 0) throw new FormulaError("Division by zero.");
      r = Math.trunc(xi / yi);
      break;
    }
    case "mod": {
      const xi = roundHalfEven(x);
      const yi = roundHalfEven(y);
      if (yi === 0) throw new FormulaError("Mod by zero.");
      r = xi % yi;
      if (Object.is(r, -0)) r = 0;
      break;
    }
    default:
      r = x ** y;
  }
  if (!Number.isFinite(r)) throw new FormulaError(`The result of "${op}" is not a number.`);
  return r;
}

function plus(a: FValue, b: FValue): FValue {
  if (a === null || b === null) return null;
  if (a instanceof FDate) {
    if (b instanceof FDate) throw new FormulaError("Two dates cannot be added. Subtract them to get the days between.");
    return new FDate(a.day + Math.round(toNumber(b, '"+"')!), a.end);
  }
  if (b instanceof FDate) return new FDate(b.day + Math.round(toNumber(a, '"+"')!), b.end);
  if (typeof a === "string" && typeof b === "string") return checkText(a + b);
  const r = toNumber(a, '"+"')! + toNumber(b, '"+"')!;
  if (!Number.isFinite(r)) throw new FormulaError('The result of "+" is not a number.');
  return r;
}

function minus(a: FValue, b: FValue): FValue {
  if (a === null || b === null) return null;
  if (a instanceof FDate) {
    if (b instanceof FDate) return a.day - b.day;
    return new FDate(a.day - Math.round(toNumber(b, '"-"')!), a.end);
  }
  if (b instanceof FDate) throw new FormulaError("A date cannot be taken away from a number.");
  const r = toNumber(a, '"-"')! - toNumber(b, '"-"')!;
  if (!Number.isFinite(r)) throw new FormulaError('The result of "-" is not a number.');
  return r;
}

/** -1, 0 or 1; null when either side is empty (then the comparison is not true). */
export function compareValues(a: FValue, b: FValue): number | null {
  if (a === null || b === null) return null;
  if (a instanceof FDate || b instanceof FDate) {
    const da = a instanceof FDate ? a : typeof a === "string" ? parseDateText(a) : null;
    const db = b instanceof FDate ? b : typeof b === "string" ? parseDateText(b) : null;
    if (!da || !db) {
      const other = a instanceof FDate ? b : a;
      throw new FormulaError(`A date cannot be compared with ${typeName(other)}${typeof other === "string" ? ` "${other}"` : ""}.`);
    }
    return Math.sign(da.day - db.day);
  }
  if (typeof a === "boolean" || typeof b === "boolean") {
    const x = typeof a === "boolean" ? a : toBool(a);
    const y = typeof b === "boolean" ? b : toBool(b);
    return x === y ? 0 : x ? 1 : -1;
  }
  if (typeof a === "number" && typeof b === "number") return Math.sign(a - b);
  if (typeof a === "number" || typeof b === "number") {
    const x = typeof a === "number" ? a : numberFromText(a);
    const y = typeof b === "number" ? b : numberFromText(b);
    if (x != null && y != null) return Math.sign(x - y);
  }
  const s = toText(a).toLowerCase();
  const t = toText(b).toLowerCase();
  return s < t ? -1 : s > t ? 1 : 0;
}

function compareOp(op: string, a: FValue, b: FValue): FValue {
  if (a === null || b === null) {
    // Equality with nothing: NA = NA and an empty field = "" (Project's
    // `[Deadline] = ProjDateValue("NA")` idiom). Order tests with nothing
    // are not true.
    const other = a === null ? b : a;
    const same = other === null || other === "";
    if (op === "=") return same;
    if (op === "<>") return !same;
    return null;
  }
  const c = compareValues(a, b);
  if (c === null) return null;
  switch (op) {
    case "=":
      return c === 0;
    case "<>":
      return c !== 0;
    case "<":
      return c < 0;
    case ">":
      return c > 0;
    case "<=":
      return c <= 0;
    default:
      return c >= 0;
  }
}

function lookupFunction(name: string, argc: number, pos: number) {
  const fn = FUNCTIONS.get(name.toLowerCase());
  if (!fn) throw new FormulaError(`${name} is not a function here.`, pos);
  if (argc < fn.min || argc > fn.max) {
    const want =
      fn.min === fn.max
        ? `${fn.min} value${fn.min === 1 ? "" : "s"}`
        : fn.max >= 64
          ? `at least ${fn.min} values`
          : `${fn.min} to ${fn.max} values`;
    throw new FormulaError(`${fn.name} needs ${want}; it has ${argc}. Use it as ${fn.help.split(":")[0]}.`, pos);
  }
  return fn;
}

/** Turn a syntax tree into a closure. Unknown fields and functions are errors now, not per row. */
export function compileNode(node: Node, resolve: Resolver): Thunk {
  switch (node.k) {
    case "num": {
      const v = node.v;
      return (_r, st) => {
        if (++st.steps > st.max) stepLimit(st);
        return v;
      };
    }
    case "str": {
      const v = node.v;
      return (_r, st) => {
        if (++st.steps > st.max) stepLimit(st);
        return v;
      };
    }
    case "bool": {
      const v = node.v;
      return (_r, st) => {
        if (++st.steps > st.max) stepLimit(st);
        return v;
      };
    }
    case "null":
      return (_r, st) => {
        if (++st.steps > st.max) stepLimit(st);
        return null;
      };
    case "date": {
      const v = new FDate(node.day);
      return (_r, st) => {
        if (++st.steps > st.max) stepLimit(st);
        return v;
      };
    }
    case "field": {
      const get = resolve(node.name, node.pos).get;
      return (r, st) => {
        if (++st.steps > st.max) stepLimit(st);
        return get(r, st);
      };
    }
    case "neg": {
      const a = compileNode(node.a, resolve);
      return (r, st) => {
        if (++st.steps > st.max) stepLimit(st);
        const v = a(r, st);
        if (v === null) return null;
        if (v instanceof FDate) throw new FormulaError("A date cannot be made negative.");
        return -toNumber(v, '"-"')!;
      };
    }
    case "not": {
      const a = compileNode(node.a, resolve);
      return (r, st) => {
        if (++st.steps > st.max) stepLimit(st);
        return !toBool(a(r, st));
      };
    }
    case "call": {
      const fn = lookupFunction(node.name, node.args.length, node.pos);
      const args = node.args.map((n) => compileNode(n, resolve));
      if (fn.lazy) {
        const lazy = fn.lazy;
        return (r, st) => {
          if (++st.steps > st.max) stepLimit(st);
          return lazy(args, r, st);
        };
      }
      const eager = fn.eager!;
      return (r, st) => {
        if (++st.steps > st.max) stepLimit(st);
        const vals = new Array<FValue>(args.length);
        for (let i = 0; i < args.length; i++) vals[i] = args[i]!(r, st);
        return eager(vals, st);
      };
    }
    case "bin": {
      const a = compileNode(node.a, resolve);
      const b = compileNode(node.b, resolve);
      const op = node.op;
      switch (op) {
        case "and":
          return (r, st) => {
            if (++st.steps > st.max) stepLimit(st);
            return toBool(a(r, st)) && toBool(b(r, st));
          };
        case "or":
          return (r, st) => {
            if (++st.steps > st.max) stepLimit(st);
            return toBool(a(r, st)) || toBool(b(r, st));
          };
        case "xor":
          return (r, st) => {
            if (++st.steps > st.max) stepLimit(st);
            return toBool(a(r, st)) !== toBool(b(r, st));
          };
        case "&":
          return (r, st) => {
            if (++st.steps > st.max) stepLimit(st);
            return checkText(toText(a(r, st)) + toText(b(r, st)));
          };
        case "+":
          return (r, st) => {
            if (++st.steps > st.max) stepLimit(st);
            return plus(a(r, st), b(r, st));
          };
        case "-":
          return (r, st) => {
            if (++st.steps > st.max) stepLimit(st);
            return minus(a(r, st), b(r, st));
          };
        case "=":
        case "<>":
        case "<":
        case ">":
        case "<=":
        case ">=":
          return (r, st) => {
            if (++st.steps > st.max) stepLimit(st);
            return compareOp(op, a(r, st), b(r, st));
          };
        default:
          return (r, st) => {
            if (++st.steps > st.max) stepLimit(st);
            return arith(op, a(r, st), b(r, st));
          };
      }
    }
  }
}

/**
 * What a formula gives, as far as can be told without running it. "any"
 * when it depends on the row (IIf with mixed branches, Min/Max).
 */
export function inferType(node: Node, resolve: (name: string) => StaticType | null): StaticType {
  switch (node.k) {
    case "num":
      return "number";
    case "str":
      return "text";
    case "date":
      return "date";
    case "bool":
      return "flag";
    case "null":
      return "any";
    case "field":
      return resolve(node.name) ?? "any";
    case "neg":
      return "number";
    case "not":
      return "flag";
    case "call": {
      const fn = FUNCTIONS.get(node.name.toLowerCase());
      if (!fn) return "any";
      if (fn.returns !== "any") return fn.returns;
      const lower = fn.name.toLowerCase();
      const branches =
        lower === "iif"
          ? node.args.slice(1)
          : lower === "switch"
            ? node.args.filter((_, i) => i % 2 === 1)
            : lower === "choose"
              ? node.args.slice(1)
              : node.args;
      const types = new Set(branches.map((b) => inferType(b, resolve)).filter((t) => t !== "any"));
      return types.size === 1 ? [...types][0]! : "any";
    }
    case "bin": {
      switch (node.op) {
        case "&":
          return "text";
        case "and":
        case "or":
        case "xor":
        case "=":
        case "<>":
        case "<":
        case ">":
        case "<=":
        case ">=":
          return "flag";
        case "+": {
          const x = inferType(node.a, resolve);
          const y = inferType(node.b, resolve);
          if (x === "date" || y === "date") return "date";
          if (x === "text" && y === "text") return "text";
          return x === "any" || y === "any" ? "any" : "number";
        }
        case "-": {
          const x = inferType(node.a, resolve);
          const y = inferType(node.b, resolve);
          if (x === "date" && y === "date") return "number";
          if (x === "date") return "date";
          return "number";
        }
        default:
          return "number";
      }
    }
  }
}
