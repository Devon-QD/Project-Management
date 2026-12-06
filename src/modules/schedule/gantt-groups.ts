/**
 * Group by (1.37), as in Microsoft Project: tasks gathered under one header
 * per value of a field (Status, Resource Names, Critical, a custom field…),
 * each header with its tasks' span, % complete and totals.
 *
 * Summary tasks are left out while grouped: a group lists the work itself.
 * Dates group by month; empty values gather in "No <field>", always last.
 *
 * Pure (no React): the Gantt and print share it.
 */
import { fieldTypeOf, rollupOf, type CustomFieldDef } from "@/lib/formula/fields";
import { isWireError, type WireValue } from "@/lib/formula/indicators";
import { compareSortValues, formatFieldValue } from "@/modules/custom-fields/display";
import type { GanttRow, Span } from "@/modules/schedule/gantt-model";

const NONE = "\u0000none";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export type GroupBucket = { key: string; label: string; order: number | string | null };

/** Which group a value falls in. */
export function groupBucket(def: CustomFieldDef, v: WireValue | undefined): GroupBucket {
  if (v === undefined || v === null || v === "" || isWireError(v)) {
    return { key: NONE, label: `No ${def.label.replace(/ \(h\)$/, "")}`, order: null };
  }
  switch (fieldTypeOf(def)) {
    case "date": {
      const iso = String(v).slice(0, 10);
      const m = /^(\d{4})-(\d{2})/.exec(iso);
      if (!m) return { key: iso, label: iso, order: iso };
      return { key: `${m[1]}-${m[2]}`, label: `${MONTHS[Number(m[2]) - 1] ?? m[2]} ${m[1]}`, order: `${m[1]}-${m[2]}` };
    }
    case "flag": {
      const yes = v === true || v === "1" || v === "Yes";
      return { key: yes ? "yes" : "no", label: yes ? "Yes" : "No", order: yes ? 1 : 0 };
    }
    case "number":
    case "cost": {
      const n = typeof v === "number" ? v : Number(v);
      if (!Number.isFinite(n)) return { key: String(v), label: String(v), order: String(v).toLowerCase() };
      return { key: String(n), label: formatFieldValue(def, n), order: n };
    }
    default: {
      const s = String(v).trim();
      return { key: s.toLowerCase(), label: s, order: s.toLowerCase() };
    }
  }
}

export type FieldGroup = {
  /** Stable while the field and value stay the same (collapse state keys on it). */
  id: string;
  label: string;
  rows: GanttRow[];
  /** From the earliest start to the latest finish of its tasks. */
  span: Span | null;
  /** Duration-weighted % complete of its tasks. */
  progress: number;
};

export function groupId(def: Pick<CustomFieldDef, "key">, bucketKey: string): string {
  return `group:${def.key}:${bucketKey}`;
}

/** Tasks (not summaries) in groups, in outline order inside each, groups in value order. */
export function groupRows(
  rows: readonly GanttRow[],
  def: CustomFieldDef,
  valueOf: (taskId: string) => WireValue | undefined,
  dir: "asc" | "desc"
): FieldGroup[] {
  const byKey = new Map<string, { bucket: GroupBucket; rows: GanttRow[] }>();
  for (const r of rows) {
    if (r.hasChildren) continue;
    const b = groupBucket(def, valueOf(r.task.id));
    const g = byKey.get(b.key);
    if (g) g.rows.push(r);
    else byKey.set(b.key, { bucket: b, rows: [r] });
  }
  const list = [...byKey.values()].sort((a, b) => compareSortValues(a.bucket.order, b.bucket.order, dir));
  return list.map(({ bucket, rows: rs }) => {
    let start = Infinity;
    let end = -Infinity;
    let weight = 0;
    let done = 0;
    for (const r of rs) {
      if (!r.span) continue;
      start = Math.min(start, r.span.start);
      end = Math.max(end, r.span.end);
      const len = r.span.end - r.span.start + 1;
      weight += len;
      done += len * r.progress;
    }
    return {
      id: groupId(def, bucket.key),
      label: bucket.label,
      rows: rs,
      span: Number.isFinite(start) ? { start, end } : null,
      progress: weight ? Math.round(done / weight) : 0,
    };
  });
}

/**
 * A group's total for a field: added up, the smallest or earliest, the
 * largest or latest, or the average, as the field rolls up; null when the
 * field has no total (text) or no task has a value.
 */
export function groupTotal(def: CustomFieldDef, values: readonly (WireValue | undefined)[]): WireValue {
  const rollup = rollupOf(def);
  if (rollup === "none") return null;
  const type = fieldTypeOf(def);
  if (type === "number" || type === "cost") {
    const nums: number[] = [];
    for (const v of values) {
      if (v === undefined || v === null || v === "" || isWireError(v)) continue;
      const n = typeof v === "number" ? v : Number(v);
      if (Number.isFinite(n)) nums.push(n);
    }
    if (!nums.length) return null;
    if (rollup === "sum") return Math.round(nums.reduce((a, n) => a + n, 0) * 100) / 100;
    if (rollup === "min") return Math.min(...nums);
    if (rollup === "max") return Math.max(...nums);
    return Math.round((nums.reduce((a, n) => a + n, 0) / nums.length) * 100) / 100;
  }
  if (type === "date") {
    const days = values.filter((v): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v)).sort();
    if (!days.length) return null;
    return rollup === "min" ? days[0]! : rollup === "max" ? days[days.length - 1]! : null;
  }
  if (type === "flag") {
    const flags = values.filter((v) => v !== undefined && v !== null && v !== "" && !isWireError(v));
    if (!flags.length) return null;
    const yes = flags.map((v) => v === true || v === "1" || v === "Yes");
    return rollup === "min" ? yes.every(Boolean) : rollup === "max" ? yes.some(Boolean) : null;
  }
  return null;
}
