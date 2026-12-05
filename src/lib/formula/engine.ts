/**
 * Custom field values for many rows at once: entered values, formulas and
 * summary roll-ups. Computed when a page loads, never stored.
 *
 * Each formula compiles once; each (field, row) is worked out at most once
 * (a field that reads another reuses its value). Fields that refer to each
 * other in a loop are refused when saved ({@link findCycle}); here a loop
 * still only gives an error on those fields, never a hang.
 */
import { workAxis, workingTest } from "@/lib/formula/calendar";
import { compileNode, MAX_STEPS, type FieldAccessor } from "@/lib/formula/evaluate";
import {
  builtinFields,
  closestName,
  customIndex,
  fieldTypeOf,
  findBuiltin,
  isFormula,
  normName,
  rollupOf,
  scopeOf,
  staticTypeOf,
  type CustomFieldDef,
  type FieldScope,
  type FieldType,
} from "@/lib/formula/fields";
import type { EvalEnv, EvalState, Thunk } from "@/lib/formula/functions";
import type { WireValue } from "@/lib/formula/indicators";
import { fieldRefs, parseFormula } from "@/lib/formula/parser";
import {
  FDate,
  FormulaError,
  jsonValue,
  numberFromText,
  parseDateText,
  toBool,
  toDate,
  toNumber,
  toText,
  type FValue,
} from "@/lib/formula/values";
import type { WorkCalendar } from "@/lib/working-days";

/** A cell that could not be worked out, with the reason shown on hover. */
export class FieldFailure {
  constructor(readonly reason: string) {}
}

export type Cell = FValue | FieldFailure;

export type RowSource = {
  count: number;
  /** Getter for a built-in field (see fields.ts ids), made on first use; undefined = not available here. */
  builtin: (id: string) => ((row: number) => FValue) | undefined;
  /** The entered (stored) text of a custom field on a row. */
  entered: (row: number, key: string) => string | null | undefined;
  /** Direct subtasks of a row (tasks only); empty or null for a normal task. */
  children?: (row: number) => readonly number[] | null | undefined;
  env: EvalEnv;
  /** A row's own calendar (projects in a portfolio each have one); default `env`. */
  envOf?: (row: number) => EvalEnv;
};

export function makeEnv(opts: { today: string; calendar?: WorkCalendar | null }): EvalEnv {
  const t = Date.parse(`${opts.today.slice(0, 10)}T00:00:00Z`);
  const today = Number.isFinite(t) ? Math.round(t / 86_400_000) : 0;
  return { today, work: workAxis(workingTest(opts.calendar), today) };
}

/**
 * Formula fields that read each other in a loop, as labels around the loop
 * ("Risk → Score → Risk"), or null. Formulas that do not parse are skipped.
 */
export function findCycle(defs: readonly CustomFieldDef[], scope: FieldScope): string[] | null {
  const index = customIndex(defs, scope);
  const formulas = defs.filter((d) => scopeOf(d) === scope && isFormula(d));
  const deps = new Map<string, CustomFieldDef[]>();
  for (const d of formulas) {
    let refs: string[] = [];
    try {
      refs = fieldRefs(parseFormula(d.formula!));
    } catch {
      refs = [];
    }
    deps.set(
      d.key,
      refs
        .filter((r) => !findBuiltin(scope, r))
        .map((r) => index.get(normName(r)))
        // Reading itself is refused when the formula compiles; it is not a loop between fields.
        .filter((x): x is CustomFieldDef => Boolean(x && isFormula(x) && x.key !== d.key))
    );
  }
  const state = new Map<string, 1 | 2>();
  const stack: CustomFieldDef[] = [];
  const visit = (d: CustomFieldDef): string[] | null => {
    state.set(d.key, 1);
    stack.push(d);
    for (const next of deps.get(d.key) ?? []) {
      const s = state.get(next.key);
      if (s === 1) {
        const from = stack.findIndex((x) => x.key === next.key);
        return [...stack.slice(from).map((x) => x.label), next.label];
      }
      if (!s) {
        const found = visit(next);
        if (found) return found;
      }
    }
    stack.pop();
    state.set(d.key, 2);
    return null;
  };
  for (const d of formulas) {
    if (state.get(d.key)) continue;
    const found = visit(d);
    if (found) return found;
  }
  return null;
}

/** An entered (stored) value as its field's type. Unreadable text counts as empty. */
export function enteredValue(type: FieldType, raw: string | null | undefined): FValue {
  if (raw == null) return type === "flag" ? false : null;
  const s = String(raw);
  switch (type) {
    case "number":
    case "cost":
      return numberFromText(s);
    case "date":
      return parseDateText(s);
    case "flag":
      return /^(1|yes|true|y|on)$/i.test(s.trim());
    default:
      return s === "" ? null : s;
  }
}

/** A formula's result as its field's type, or an error saying why it does not fit. */
export function coerceResult(type: FieldType, v: FValue, label: string): FValue {
  switch (type) {
    case "number":
    case "cost": {
      if (v instanceof FDate) {
        throw new FormulaError(`The formula gives a date, but ${label} is a number field. Use ProjDateDiff to count the days.`);
      }
      const n = toNumber(v, label);
      if (n != null && !Number.isFinite(n)) throw new FormulaError("The result is not a number.");
      return n;
    }
    case "date":
      if (typeof v === "number") throw new FormulaError(`The formula gives a number, but ${label} is a date field.`);
      if (typeof v === "boolean") throw new FormulaError(`The formula gives Yes/No, but ${label} is a date field.`);
      return toDate(v, label);
    case "flag":
      if (v instanceof FDate) throw new FormulaError(`The formula gives a date, but ${label} is a Yes/No field.`);
      return toBool(v);
    default:
      return v === null ? null : toText(v);
  }
}

const UNSET = Symbol("unset");
const BUSY = Symbol("busy");
type Memo = Array<Cell | typeof UNSET | typeof BUSY>;

/** What computeFields needs to know about a field, worked out once. */
type FieldInfo = {
  def: CustomFieldDef;
  type: FieldType;
  formula: boolean;
  rollup: ReturnType<typeof rollupOf>;
  memo: Memo;
  thunk: Thunk | FieldFailure | null;
};

/**
 * Work out custom fields for every row. Returns one array per field key
 * (only `keys` when given), each `count` long.
 */
export function computeFields(
  allDefs: readonly CustomFieldDef[],
  scope: FieldScope,
  src: RowSource,
  opts?: { keys?: readonly string[]; maxSteps?: number }
): Map<string, Cell[]> {
  const defs = allDefs.filter((d) => scopeOf(d) === scope);
  const maxSteps = opts?.maxSteps ?? MAX_STEPS;
  const index = customIndex(defs, scope);
  const n = src.count;
  const builtinGetters = new Map<string, ((row: number) => FValue) | undefined>();
  const cycle = findCycle(defs, scope);
  const inCycle = new Set(cycle ? cycle.map((l) => normName(l)) : []);
  const knownNames = [...builtinFields(scope).map((f) => f.name), ...defs.map((d) => d.label)];
  const infos = new Map<string, FieldInfo>();
  const infoOf = (d: CustomFieldDef): FieldInfo => {
    let info = infos.get(d.key);
    if (!info) {
      info = {
        def: d,
        type: fieldTypeOf(d),
        formula: isFormula(d),
        rollup: rollupOf(d),
        memo: new Array(n).fill(UNSET),
        thunk: null,
      };
      infos.set(d.key, info);
    }
    return info;
  };
  const children = src.children;

  const builtinGetter = (id: string) => {
    if (!builtinGetters.has(id)) builtinGetters.set(id, src.builtin(id));
    return builtinGetters.get(id);
  };

  const resolve = (self: CustomFieldDef) => (name: string, pos: number): FieldAccessor => {
    const b = findBuiltin(scope, name);
    if (b) {
      const get = builtinGetter(b.id);
      if (!get) throw new FormulaError(`[${b.name}] is not available for ${scope === "task" ? "tasks" : "projects"}.`, pos);
      return { type: b.type, get: (row) => get(row) };
    }
    const target = index.get(normName(name));
    if (!target) {
      const hint = closestName(name, knownNames);
      throw new FormulaError(`There is no field [${name}].${hint ? ` Did you mean [${hint}]?` : ""}`, pos);
    }
    if (target.key === self.key) {
      throw new FormulaError(`[${target.label}] cannot use its own value.`, pos);
    }
    const info = infoOf(target);
    const label = target.label;
    return {
      type: staticTypeOf(info.type),
      get: (row) => {
        const c = valueOf(info, row);
        if (c instanceof FieldFailure) throw new FormulaError(`[${label}] has an error: ${c.reason}`);
        return c;
      },
    };
  };

  const thunkOf = (info: FieldInfo): Thunk | FieldFailure => {
    if (info.thunk) return info.thunk;
    const d = info.def;
    if (inCycle.has(normName(d.label))) {
      info.thunk = new FieldFailure(`Formula fields use each other in a loop: ${cycle!.join(" → ")}.`);
    } else {
      try {
        info.thunk = compileNode(parseFormula(d.formula!), resolve(d));
      } catch (e) {
        info.thunk = new FieldFailure(
          e instanceof FormulaError ? `The formula has a mistake: ${e.message}` : "The formula could not be read."
        );
      }
    }
    return info.thunk;
  };

  const ownValue = (info: FieldInfo, row: number): Cell => {
    if (!info.formula) return enteredValue(info.type, src.entered(row, info.def.key));
    const t = thunkOf(info);
    if (t instanceof FieldFailure) return t;
    const st: EvalState = { steps: 0, max: maxSteps, env: src.envOf ? src.envOf(row) : src.env };
    try {
      return coerceResult(info.type, t(row, st), `[${info.def.label}]`);
    } catch (e) {
      if (e instanceof FormulaError) return new FieldFailure(e.message);
      if (e instanceof RangeError) return new FieldFailure("The formula is too deeply nested.");
      throw e;
    }
  };

  const leafValues = (info: FieldInfo, row: number, out: Cell[]) => {
    for (const c of children?.(row) ?? []) {
      const kids = children?.(c);
      if (kids && kids.length) leafValues(info, c, out);
      else out.push(valueOf(info, c));
    }
  };

  const rolledUp = (info: FieldInfo, row: number): Cell => {
    const { rollup, type, def: d } = info;
    const cells: Cell[] = [];
    leafValues(info, row, cells);
    const failed = cells.filter((c) => c instanceof FieldFailure).length;
    if (failed) return new FieldFailure(`${failed} subtask${failed === 1 ? " has" : "s have"} an error in [${d.label}].`);
    const vals = cells.filter((c): c is Exclude<FValue, null> => c !== null);
    if (!vals.length) return type === "flag" ? false : null;
    if (type === "date") {
      const days = vals.map((v) => (v as FDate).day);
      return new FDate(rollup === "min" ? Math.min(...days) : Math.max(...days));
    }
    if (type === "flag") {
      const b = vals.map((v) => v === true);
      return rollup === "min" ? b.every(Boolean) : b.some(Boolean);
    }
    const nums = vals.map((v) => v as number);
    switch (rollup) {
      case "sum":
        return nums.reduce((a, x) => a + x, 0);
      case "max":
        return Math.max(...nums);
      case "min":
        return Math.min(...nums);
      default:
        return nums.reduce((a, x) => a + x, 0) / nums.length;
    }
  };

  const valueOf = (info: FieldInfo, row: number): Cell => {
    const m = info.memo;
    const hit = m[row];
    if (hit === BUSY) return new FieldFailure(`[${info.def.label}] depends on itself.`);
    if (hit !== UNSET) return hit as Cell;
    m[row] = BUSY;
    let value: Cell;
    if (info.rollup !== "none" && children) {
      const kids = children(row);
      value = kids && kids.length ? rolledUp(info, row) : ownValue(info, row);
    } else {
      value = ownValue(info, row);
    }
    m[row] = value;
    return value;
  };

  const wanted = opts?.keys ? defs.filter((d) => opts.keys!.includes(d.key)) : defs;
  const out = new Map<string, Cell[]>();
  for (const d of wanted) {
    const info = infoOf(d);
    const col = new Array<Cell>(n);
    for (let r = 0; r < n; r++) col[r] = valueOf(info, r);
    out.set(d.key, col);
  }
  return out;
}

/** A cell as it travels to the browser: dates as YYYY-MM-DD, errors as { e }. */
export function wireCell(c: Cell): WireValue {
  if (c instanceof FieldFailure) return { e: c.reason };
  return jsonValue(c);
}

export function wireColumns(cols: Map<string, Cell[]>): Record<string, WireValue[]> {
  const out: Record<string, WireValue[]> = {};
  for (const [k, col] of cols) out[k] = col.map(wireCell);
  return out;
}
