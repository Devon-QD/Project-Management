/**
 * Formula text → tokens, in Microsoft Project's formula syntax:
 * `[Field Name]`, `"text"` (with `""` for a quote), numbers, `#date#`,
 * function names, and the operators `& + - * / \ ^ = <> < > <= >=` plus the
 * words `And Or Not Xor Mod`. Nothing here runs code.
 */
import { FormulaError } from "@/lib/formula/values";

/** Longest formula accepted (characters). */
export const MAX_FORMULA_LENGTH = 2000;

export type TokenKind =
  | "num"
  | "str"
  | "date"
  | "field"
  | "ident"
  | "op"
  | "lparen"
  | "rparen"
  | "comma"
  | "eof";

export type Token = {
  kind: TokenKind;
  /** Number value, string contents, field name, identifier, or operator. */
  text: string;
  num?: number;
  pos: number;
};

/** Words that are operators, not names. */
export const WORD_OPERATORS = new Set(["and", "or", "not", "xor", "mod"]);

const SINGLE_OPS = new Set(["&", "+", "-", "*", "/", "\\", "^", "=", "<", ">"]);
const QUOTES = new Set(['"', "“", "”"]);

export function tokenize(src: string): Token[] {
  if (src.length > MAX_FORMULA_LENGTH) {
    throw new FormulaError(
      `The formula is ${src.length.toLocaleString("en")} characters long; the most is ${MAX_FORMULA_LENGTH.toLocaleString("en")}.`
    );
  }
  const out: Token[] = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i]!;
    if (c === " " || c === "\t" || c === "\n" || c === "\r" || c === " ") {
      i += 1;
      continue;
    }
    const start = i;
    if (c === "[") {
      const end = src.indexOf("]", i + 1);
      if (end < 0) throw new FormulaError("A field name has [ but no closing ].", start);
      const name = src.slice(i + 1, end).trim();
      if (!name) throw new FormulaError("Empty field name [ ].", start);
      out.push({ kind: "field", text: name, pos: start });
      i = end + 1;
      continue;
    }
    if (QUOTES.has(c)) {
      let s = "";
      i += 1;
      let closed = false;
      while (i < n) {
        const ch = src[i]!;
        if (QUOTES.has(ch)) {
          if (ch === '"' && src[i + 1] === '"') {
            s += '"';
            i += 2;
            continue;
          }
          i += 1;
          closed = true;
          break;
        }
        s += ch;
        i += 1;
      }
      if (!closed) throw new FormulaError("Text starts with \" but has no closing \".", start);
      out.push({ kind: "str", text: s, pos: start });
      continue;
    }
    if (c === "#") {
      const end = src.indexOf("#", i + 1);
      if (end < 0) throw new FormulaError("A date starts with # but has no closing #.", start);
      out.push({ kind: "date", text: src.slice(i + 1, end).trim(), pos: start });
      i = end + 1;
      continue;
    }
    if ((c >= "0" && c <= "9") || (c === "." && src[i + 1] !== undefined && src[i + 1]! >= "0" && src[i + 1]! <= "9")) {
      const m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i));
      const text = m![0];
      out.push({ kind: "num", text, num: Number(text), pos: start });
      i += text.length;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_]/.test(src[j]!)) j += 1;
      const word = src.slice(i, j);
      const lower = word.toLowerCase();
      if (WORD_OPERATORS.has(lower)) out.push({ kind: "op", text: lower, pos: start });
      else out.push({ kind: "ident", text: word, pos: start });
      i = j;
      continue;
    }
    if (c === "(") {
      out.push({ kind: "lparen", text: "(", pos: start });
      i += 1;
      continue;
    }
    if (c === ")") {
      out.push({ kind: "rparen", text: ")", pos: start });
      i += 1;
      continue;
    }
    if (c === ",") {
      out.push({ kind: "comma", text: ",", pos: start });
      i += 1;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (two === "<=" || two === ">=" || two === "<>") {
      out.push({ kind: "op", text: two, pos: start });
      i += 2;
      continue;
    }
    if (SINGLE_OPS.has(c)) {
      out.push({ kind: "op", text: c, pos: start });
      i += 1;
      continue;
    }
    if (c === "]") throw new FormulaError("A ] has no [ before it.", start);
    throw new FormulaError(`"${c}" is not part of a formula.`, start);
  }
  out.push({ kind: "eof", text: "", pos: n });
  return out;
}
