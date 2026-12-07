import { describeDifferences } from "@/modules/schedule/import/differences";
import {
  compareCanonicalToCpm,
  cpmWouldMove,
} from "@/modules/schedule/import/cpm-compare";
import {
  CSV_REMAP_KEYS,
  type CanonicalSchedule,
  type CsvRemap,
} from "@/modules/schedule/import/types";
import {
  summarizeValidationStats,
  validateCanonicalSchedule,
} from "@/modules/schedule/import/validate";
import { fileHasWbsCodes } from "@/modules/tasks/wbs";

/**
 * Wizard preview built from a parsed schedule. Shared by the server actions
 * (small files, payload in the page) and import jobs (staged uploads,
 * 1.27.0), so both show exactly the same thing.
 */

export function parseCsvRemap(raw: unknown): CsvRemap | undefined {
  if (!raw) return undefined;
  let obj: unknown = raw;
  if (typeof raw === "string") {
    const s = raw.trim();
    if (!s) return undefined;
    try {
      obj = JSON.parse(s);
    } catch {
      return undefined;
    }
  }
  if (!obj || typeof obj !== "object") return undefined;
  const out: CsvRemap = {};
  for (const key of CSV_REMAP_KEYS) {
    const v = (obj as Record<string, unknown>)[key];
    if (typeof v === "string" && v.trim()) out[key] = v.trim();
  }
  const order = (obj as Record<string, unknown>).dateOrder;
  if (order === "dmy" || order === "mdy") out.dateOrder = order;
  const sheet = (obj as Record<string, unknown>).sheet;
  if (typeof sheet === "string" && sheet.trim()) out.sheet = sheet.trim().slice(0, 120);
  return Object.keys(out).length ? out : undefined;
}

export function previewFrom(
  parsed: CanonicalSchedule,
  filename: string,
  payloadB64: string
) {
  const cpmDeltas = compareCanonicalToCpm(parsed);
  const deltaByUid = new Map(cpmDeltas.map((d) => [d.uid, d]));
  const moved = cpmDeltas.filter(cpmWouldMove);
  const warnings = [...parsed.warnings];
  if (moved.length) {
    warnings.push(
      `CPM would move start/finish on ${moved.length} task(s). File dates are kept; this is a warning overlay.`
    );
  }
  const validation = validateCanonicalSchedule(parsed);
  if (moved.length) {
    validation.issues.push({
      severity: "warning",
      code: "cpm_overlay",
      message: `CPM would move start/finish on ${moved.length} task(s). File dates are kept; this is a warning overlay.`,
      area: "task",
    });
    validation.stats.warningCount += 1;
  }
  const errors = validation.issues.filter((i) => i.severity === "error");
  const warnIssues = validation.issues.filter((i) => i.severity === "warning");
  const infoIssues = validation.issues.filter((i) => i.severity === "info");
  return {
    filename,
    name: parsed.name,
    format: parsed.format,
    payloadB64,
    mapping: parsed.mapping,
    csvHeaders: parsed.csvHeaders ?? [],
    csvRemap: parsed.csvRemap ?? {},
    csvSheets: parsed.csvSheets ?? [],
    differences: describeDifferences(parsed),
    csvDateOrderAmbiguous: parsed.csvDateOrderAmbiguous ?? false,
    /** The file's status date / data date (1.49.0); null = the file does not say. */
    statusDate: parsed.statusDate ?? null,
    cpmDeltas,
    tasks: parsed.tasks.map((t) => {
      // Map lookup: .find() per task was O(n²) on 5k-task schedules.
      const delta = deltaByUid.get(t.uid);
      return {
        uid: t.uid,
        wbs: t.wbs,
        outlineLevel: t.outlineLevel,
        name: t.name,
        start: t.start,
        finish: t.finish,
        percent: t.percent,
        predecessors: t.predecessors
          .map((p) => `${p.type}${p.lagDays ? `+${p.lagDays}d` : ""}:${p.uid}`)
          .join(", "),
        resourceUids: [] as number[],
        baseline:
          t.baselineStart || t.baselineFinish
            ? `${t.baselineStart ?? "—"} → ${t.baselineFinish ?? "—"}`
            : "",
        milestone: t.milestone,
        summary: t.summary,
        constraint: t.constraintType
          ? `C${t.constraintType}${t.constraintDate ? ` ${t.constraintDate}` : ""}`
          : "",
        cost: t.cost,
        actualStart: t.actualStart ?? null,
        actualFinish: t.actualFinish ?? null,
        cpmStart: delta?.cpmStart ?? null,
        cpmFinish: delta?.cpmFinish ?? null,
        startShiftDays: delta?.startShiftDays ?? null,
        finishShiftDays: delta?.finishShiftDays ?? null,
      };
    }),
    calendars: parsed.calendars.map((c) => ({
      name: c.name,
      weekdays: c.weekdays,
      exceptions: c.exceptions.length,
    })),
    resources: parsed.resources.map((r) => ({ name: r.name, type: r.type })),
    assignments: parsed.assignments.length,
    unsupported: parsed.unsupported,
    recomputed: parsed.recomputed,
    warnings,
    /** Structured validation (errors block apply; warnings ≠ unsupported info). */
    validation,
    validationSummary: summarizeValidationStats(validation.stats),
    blockingErrors: errors,
    warningIssues: warnIssues,
    infoIssues,
    canApply: validation.stats.canApply,
    hasFileWbs: fileHasWbsCodes(parsed.tasks),
  };
}

export function blockingValidationError(parsed: CanonicalSchedule): string | null {
  const { stats, issues } = validateCanonicalSchedule(parsed);
  if (stats.canApply) return null;
  const first = issues.find((i) => i.severity === "error");
  return first?.message ?? "Import failed validation.";
}

export type SchedulePreview = ReturnType<typeof previewFrom>;

/** Resource uids per preview row: one pass over assignments, map lookup. */
export function attachResourceUids(
  preview: SchedulePreview,
  parsed: CanonicalSchedule
) {
  const rows = new Map(preview.tasks.map((t) => [t.uid, t]));
  for (const a of parsed.assignments) {
    rows.get(a.taskUid)?.resourceUids.push(a.resourceUid);
  }
  return preview;
}
