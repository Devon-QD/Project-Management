/**
 * Check a formula without any data: the formula box runs this on every
 * keystroke, and the server runs it again before saving. Syntax, unknown
 * fields and functions, how many values each function takes, loops
 * between formula fields, and whether the result fits the field's type.
 */
import { compileNode, inferType } from "@/lib/formula/evaluate";
import { findCycle } from "@/lib/formula/engine";
import {
  builtinFields,
  closestName,
  customIndex,
  fieldTypeOf,
  findBuiltin,
  normName,
  scopeOf,
  staticTypeOf,
  type CustomFieldDef,
  type FieldScope,
  type FieldType,
} from "@/lib/formula/fields";
import type { StaticType } from "@/lib/formula/functions";
import { fieldRefs, parseFormula } from "@/lib/formula/parser";
import { FormulaError } from "@/lib/formula/values";

export type FormulaCheck =
  | { ok: true; resultType: StaticType; refs: string[]; warning: string | null }
  | { ok: false; error: string; pos: number | null };

const TYPE_WORD: Record<StaticType, string> = {
  number: "a number",
  text: "text",
  date: "a date",
  flag: "Yes/No",
  any: "a value",
};

function fits(target: FieldType, got: StaticType): boolean {
  if (got === "any") return true;
  switch (target) {
    case "number":
    case "cost":
      return got === "number" || got === "flag";
    case "date":
      return got === "date";
    case "flag":
      return got === "flag" || got === "number";
    default:
      return true;
  }
}

export function checkFormula(input: {
  formula: string;
  type: FieldType;
  scope: FieldScope;
  defs: readonly CustomFieldDef[];
  /** The field being edited (new fields: its planned key and label). */
  self: { key: string; label: string };
}): FormulaCheck {
  const formula = input.formula.trim();
  if (!formula) return { ok: false, error: "Write a formula, for example IIf([Total Slack] < 0, \"Late\", \"On time\").", pos: null };
  const others = input.defs.filter((d) => d.key !== input.self.key);
  const index = customIndex(others, input.scope);
  const known = [...builtinFields(input.scope).map((f) => f.name), ...others.filter((d) => scopeOf(d) === input.scope).map((d) => d.label)];
  const typeOf = (name: string): StaticType | null => {
    const b = findBuiltin(input.scope, name);
    if (b) return b.type;
    const d = index.get(normName(name));
    return d ? staticTypeOf(fieldTypeOf(d)) : null;
  };
  try {
    const ast = parseFormula(formula);
    compileNode(ast, (name, pos) => {
      if (normName(name) === normName(input.self.label) || normName(name) === normName(input.self.key)) {
        throw new FormulaError(`A field cannot use its own value ([${name}]).`, pos);
      }
      const t = typeOf(name);
      if (t == null) {
        const hint = closestName(name, known);
        throw new FormulaError(`There is no field [${name}].${hint ? ` Did you mean [${hint}]?` : ""}`, pos);
      }
      return { type: t, get: () => null };
    });
    const selfDef: CustomFieldDef = {
      id: "self",
      key: input.self.key,
      label: input.self.label,
      field_type: input.type,
      scope: input.scope,
      formula,
    };
    const loop = findCycle([...others, selfDef], input.scope);
    if (loop) return { ok: false, error: `Formula fields would use each other in a loop: ${loop.join(" → ")}.`, pos: null };
    const resultType = inferType(ast, typeOf);
    const warning = fits(input.type, resultType)
      ? null
      : `The formula gives ${TYPE_WORD[resultType]}, but this field holds ${TYPE_WORD[staticTypeOf(input.type)]}: tasks will show #ERROR. Change the field's type or the formula.`;
    return { ok: true, resultType, refs: fieldRefs(ast), warning };
  } catch (e) {
    if (e instanceof FormulaError) return { ok: false, error: e.message, pos: e.pos };
    throw e;
  }
}
