/**
 * Formula custom fields (1.22): Microsoft Project's formula syntax, read by
 * a tokenizer and Pratt parser written for this app and run as closures.
 * Nothing is passed to eval or Function; formulas are capped at
 * {@link MAX_FORMULA_LENGTH} characters and {@link MAX_STEPS} steps a row.
 */
import { makeEnv } from "@/lib/formula/engine";
import { compileNode, MAX_STEPS } from "@/lib/formula/evaluate";
import { normName } from "@/lib/formula/fields";
import { parseFormula } from "@/lib/formula/parser";
import { MAX_FORMULA_LENGTH } from "@/lib/formula/tokenizer";
import { FormulaError, type FValue } from "@/lib/formula/values";
import type { WorkCalendar } from "@/lib/working-days";

export { MAX_FORMULA_LENGTH, MAX_STEPS };

/**
 * Run one formula against named values (`{ "Total Slack": -2 }`). Throws
 * FormulaError with a plain reason. For tests and one-off checks; pages use
 * computeFields, which compiles once for many rows.
 */
export function evaluateFormula(
  formula: string,
  fields: Record<string, FValue> = {},
  opts?: { today?: string; calendar?: WorkCalendar | null; maxSteps?: number }
): FValue {
  const values = new Map(Object.entries(fields).map(([k, v]) => [normName(k), v]));
  const thunk = compileNode(parseFormula(formula), (name, pos) => {
    if (!values.has(normName(name))) throw new FormulaError(`There is no field [${name}].`, pos);
    const v = values.get(normName(name))!;
    return { type: "any", get: () => v };
  });
  const env = makeEnv({ today: opts?.today ?? "2026-01-15", calendar: opts?.calendar ?? null });
  return thunk(0, { steps: 0, max: opts?.maxSteps ?? MAX_STEPS, env });
}
