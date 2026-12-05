/**
 * Microsoft Project custom fields (`<ExtendedAttributes>`) ⇄ pm-tu custom
 * task fields (1.22). Pure: the XML reader hands over each definition's
 * tags, and the writer gets back XML fragments.
 *
 * Import keeps a formula when pm-tu can work it out. One that uses a
 * function or field pm-tu does not have comes in as a typed-in field with
 * the file's values, and the import report says what to change.
 * Microsoft Project counts durations and ProjDateDiff in minutes; pm-tu
 * counts working days, so `/480` after them is dropped (and said so).
 */
import { checkFormula } from "@/lib/formula/check";
import type { CustomFieldDef, FieldType, Rollup } from "@/lib/formula/fields";
import { findBuiltin, normName, rollupsFor } from "@/lib/formula/fields";
import { FUNCTIONS, unsupportedAdvice } from "@/lib/formula/functions";
import type { WireValue } from "@/lib/formula/indicators";
import { functionNames, parseFormula, renameFieldRefs } from "@/lib/formula/parser";
import type { CanonicalFieldDef } from "@/modules/schedule/import/types";

/** Task custom field ids (Project's own numbering) for the fields pm-tu writes. */
const SLOTS: Record<string, number[]> = {
  Text: [188743731, 188743734, 188743737, 188743740, 188743743, 188743746, 188743747, 188743748, 188743749, 188743750],
  Number: [188743767, 188743768, 188743769, 188743770, 188743771],
  Cost: [188743786, 188743787, 188743788],
  Date: [188743945, 188743946, 188743947, 188743948, 188743949, 188743950, 188743951, 188743952, 188743953, 188743954],
  Flag: [188743752, 188743753, 188743754, 188743755, 188743756, 188743757, 188743758, 188743759, 188743760, 188743761],
};
/** Other well-known task field ids, so a file without <FieldName> still reads. */
const OTHER_IDS: Record<number, string> = {
  188743732: "Start1",
  188743733: "Finish1",
  188743735: "Start2",
  188743736: "Finish2",
  188743738: "Start3",
  188743739: "Finish3",
  188743783: "Duration1",
  188743784: "Duration2",
  188743785: "Duration3",
};

const NAME_BY_ID = new Map<number, string>();
for (const [kind, ids] of Object.entries(SLOTS)) ids.forEach((id, i) => NAME_BY_ID.set(id, `${kind}${i + 1}`));
for (const [id, name] of Object.entries(OTHER_IDS)) NAME_BY_ID.set(Number(id), name);

/** Which pm-tu type a Project field name maps to. */
function typeFromFieldName(fieldName: string): { type: FieldType; duration?: boolean } | null {
  const m = /^(Text|Number|Cost|Date|Start|Finish|Flag|Duration|OutlineCode)\d+$/i.exec(fieldName.trim());
  if (!m) return null;
  switch (m[1]!.toLowerCase()) {
    case "text":
    case "outlinecode":
      return { type: "text" };
    case "number":
      return { type: "number" };
    case "cost":
      return { type: "cost" };
    case "date":
    case "start":
    case "finish":
      return { type: "date" };
    case "flag":
      return { type: "flag" };
    case "duration":
      return { type: "number", duration: true };
    default:
      return null;
  }
}

/** MSPDI RollupType → pm-tu rollup (count rollups have no match). */
function rollupFromMsp(calculationType: string | null, rollupType: string | null, type: FieldType): Rollup {
  if (calculationType !== "1") return "none";
  const r = ({ "0": "max", "1": "min", "3": "sum", "4": "average", "5": "average" } as Record<string, Rollup>)[
    (rollupType ?? "").trim()
  ];
  return r && rollupsFor(type).includes(r) ? r : "none";
}

function rollupToMsp(r: Rollup | null | undefined): { calc: number; type: number | null } {
  switch (r) {
    case "max":
      return { calc: 1, type: 0 };
    case "min":
      return { calc: 1, type: 1 };
    case "sum":
      return { calc: 1, type: 3 };
    case "average":
      return { calc: 1, type: 4 };
    default:
      return { calc: 0, type: null };
  }
}

/** One `<ExtendedAttribute>` definition as the XML reader found it. */
export type MspFieldDefTags = {
  fieldId: string | null;
  fieldName: string | null;
  alias: string | null;
  formula: string | null;
  rollupType: string | null;
  calculationType: string | null;
};

const MINUTES_HINT = /\b(projdatediff|projdateadd|projdatesub)\s*\(|\[\s*(duration|work)\s*\]/i;

/**
 * Read the file's custom field definitions. Returns pm-tu definitions
 * (formula kept when it works here), with plain notes for the import
 * report, and the key each Project field id's values go under.
 */
export function canonicalFieldDefs(
  raw: readonly MspFieldDefTags[],
  minutesPerDay: number
): { defs: CanonicalFieldDef[]; notes: string[]; keyById: Map<string, string>; skipped: number } {
  const notes: string[] = [];
  const defs: CanonicalFieldDef[] = [];
  const keyById = new Map<string, string>();
  let skipped = 0;
  const usedLabels = new Set<string>();
  for (const r of raw) {
    const id = (r.fieldId ?? "").trim();
    // Resource (205…) and assignment fields are not task fields.
    if (id && !id.startsWith("1887")) {
      skipped++;
      continue;
    }
    const fieldName = (r.fieldName?.trim() || (id ? NAME_BY_ID.get(Number(id)) : null) || "").trim();
    const kind = typeFromFieldName(fieldName);
    if (!kind) {
      skipped++;
      continue;
    }
    let label = (r.alias?.trim() || fieldName).replace(/[[\]]/g, "").slice(0, 60).trim();
    if (!label) continue;
    if (findBuiltin("task", label)) label = `${label} (file)`.slice(0, 60);
    while (usedLabels.has(normName(label))) label = `${label} 2`.slice(0, 60);
    usedLabels.add(normName(label));
    // Values go under the label (the alias, else Text1…), as people read it.
    const key = label;
    if (id) keyById.set(id, key);
    defs.push({
      key,
      label,
      fieldName,
      fieldType: kind.type,
      formula: r.formula?.trim() ? r.formula.trim() : null,
      rollup: rollupFromMsp(r.calculationType, r.rollupType, kind.type),
      fieldId: id || null,
      duration: kind.duration ?? false,
      formulaNote: null,
    });
  }

  // Formulas name other fields by Project name ([Text1]) or alias: use labels.
  const asDefs: CustomFieldDef[] = defs.map((d) => ({
    id: d.key,
    key: d.key,
    label: d.label,
    field_type: d.fieldType,
    scope: "task",
  }));
  for (const d of defs) {
    if (!d.formula) continue;
    let f = d.formula;
    for (const o of defs) if (o.fieldName && o.fieldName !== o.label) f = renameFieldRefs(f, o.fieldName, o.label);
    let minutesNote = "";
    if (MINUTES_HINT.test(f)) {
      const perDay = String(minutesPerDay || 480);
      const dropped = f
        .replace(new RegExp(`\\s*/\\s*${perDay}\\b(?!\\.)`, "g"), "")
        .replace(new RegExp(`\\s*\\*\\s*${perDay}\\b(?!\\.)`, "g"), "");
      minutesNote =
        dropped !== f
          ? ` Microsoft Project counts durations in minutes; pm-tu counts working days, so “/${perDay}” was taken out.`
          : ` Microsoft Project counts durations in minutes; pm-tu counts working days: check any numbers of minutes in it.`;
      f = dropped;
    }
    let names: string[] = [];
    try {
      names = functionNames(parseFormula(f));
    } catch {
      names = [];
    }
    const missing = [...new Set(names.filter((n) => !FUNCTIONS.has(n.toLowerCase())))];
    if (missing.length) {
      d.formulaNote = `Custom field “${d.label}” (${d.fieldName}): its formula uses ${missing.join(", ")}, which pm-tu does not have. ${missing
        .map((n) => unsupportedAdvice(n))
        .join(" ")} It came in as a typed-in field with the values from the file; change the formula in Settings → Custom fields.`;
      d.formula = null;
      notes.push(d.formulaNote);
      continue;
    }
    const check = checkFormula({
      formula: f,
      type: d.fieldType,
      scope: "task",
      defs: asDefs,
      self: { key: d.key, label: d.label },
    });
    if (!check.ok) {
      d.formulaNote = `Custom field “${d.label}” (${d.fieldName}): its formula did not come across: ${check.error} It came in as a typed-in field with the values from the file.`;
      d.formula = null;
      notes.push(d.formulaNote);
      continue;
    }
    d.formula = f;
    if (minutesNote) notes.push(`Custom field “${d.label}”:${minutesNote}`);
  }
  if (skipped) notes.push(`${skipped} resource or outline-code custom field(s) were not imported; pm-tu custom fields are for tasks and projects.`);
  return { defs, notes, keyById, skipped };
}

/** A task's `<ExtendedAttribute><Value>` as pm-tu stores a typed-in value. */
export function storedFromMsp(def: CanonicalFieldDef, raw: string, minutesPerDay: number): string {
  const v = raw.trim();
  if (!v) return "";
  switch (def.fieldType) {
    case "cost": {
      // Money in hundredths, like <Cost>.
      const n = Number(v);
      return Number.isFinite(n) ? String(Math.round(n) / 100) : v;
    }
    case "date":
      return /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : v;
    case "flag":
      return v === "1" || /^(yes|true)$/i.test(v) ? "1" : "0";
    case "number": {
      if (def.duration) {
        const pt = /^PT(\d+(?:\.\d+)?)H(\d+(?:\.\d+)?)M/i.exec(v);
        const hoursPerDay = (minutesPerDay || 480) / 60;
        if (pt) return String(Math.round(((Number(pt[1]) + Number(pt[2]) / 60) / hoursPerDay) * 100) / 100);
        const n = Number(v);
        // Plain numbers are tenths of a minute.
        return Number.isFinite(n) ? String(Math.round((n / 10 / (minutesPerDay || 480)) * 100) / 100) : v;
      }
      const n = Number(v);
      return Number.isFinite(n) ? String(n) : v;
    }
    default:
      return v;
  }
}

/** A pm-tu field definition as the exporter needs it. */
export type ExportFieldDef = Pick<CustomFieldDef, "key" | "label" | "field_type" | "formula" | "rollup">;

export type MspFieldSlot = { def: ExportFieldDef; fieldId: number; fieldName: string };

/**
 * Give each task field a Project field: Text1–10, Number1–5, Cost1–3,
 * Date1–10, Flag1–10 in order. Fields beyond those are left out.
 */
export function allocateMspFields(defs: readonly ExportFieldDef[]): { slots: MspFieldSlot[]; left: string[] } {
  const used: Record<string, number> = {};
  const slots: MspFieldSlot[] = [];
  const left: string[] = [];
  for (const def of defs) {
    const t = def.field_type;
    const kind = t === "number" ? "Number" : t === "cost" ? "Cost" : t === "date" ? "Date" : t === "flag" ? "Flag" : "Text";
    const i = used[kind] ?? 0;
    const id = SLOTS[kind]![i];
    if (id == null) {
      left.push(def.label);
      continue;
    }
    used[kind] = i + 1;
    slots.push({ def, fieldId: id, fieldName: `${kind}${i + 1}` });
  }
  return { slots, left };
}

function escXml(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** The project's `<ExtendedAttributes>` block (empty string when none). */
export function extendedAttributesXml(slots: readonly MspFieldSlot[]): string {
  if (!slots.length) return "";
  const items = slots.map(({ def, fieldId, fieldName }) => {
    const roll = rollupToMsp(def.rollup);
    const formula = def.formula?.trim();
    return `    <ExtendedAttribute>
      <FieldID>${fieldId}</FieldID>
      <FieldName>${fieldName}</FieldName>
      <Alias>${escXml(def.label)}</Alias>${
        roll.type != null ? `\n      <RollupType>${roll.type}</RollupType>` : ""
      }
      <CalculationType>${formula && roll.calc === 0 ? 2 : roll.calc}</CalculationType>${
        formula ? `\n      <Formula>${escXml(formula)}</Formula>` : ""
      }
    </ExtendedAttribute>`;
  });
  return `  <ExtendedAttributes>\n${items.join("\n")}\n  </ExtendedAttributes>\n`;
}

/** A value as Project writes it in a task's `<ExtendedAttribute><Value>`; null = leave out. */
export function mspValueOf(type: string, v: WireValue | undefined): string | null {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v === "object") return null; // #ERROR
  switch (type) {
    case "cost": {
      const n = typeof v === "number" ? v : Number(v);
      return Number.isFinite(n) ? String(Math.round(n * 100)) : null;
    }
    case "number": {
      const n = typeof v === "number" ? v : Number(v);
      return Number.isFinite(n) ? String(n) : null;
    }
    case "date":
      return /^\d{4}-\d{2}-\d{2}/.test(String(v)) ? `${String(v).slice(0, 10)}T08:00:00` : null;
    case "flag":
      return v === true || v === "1" || v === 1 || /^(yes|true)$/i.test(String(v)) ? "1" : "0";
    default:
      return String(v).slice(0, 255);
  }
}

/** A task's `<ExtendedAttribute>` records. */
export function taskExtendedAttributesXml(
  slots: readonly MspFieldSlot[],
  values: Readonly<Record<string, WireValue>> | undefined
): string {
  if (!values) return "";
  const out: string[] = [];
  for (const { def, fieldId } of slots) {
    const v = mspValueOf(def.field_type, values[def.key]);
    if (v == null) continue;
    out.push(`        <ExtendedAttribute>
          <FieldID>${fieldId}</FieldID>
          <Value>${escXml(v)}</Value>
        </ExtendedAttribute>`);
  }
  return out.length ? `\n${out.join("\n")}` : "";
}
