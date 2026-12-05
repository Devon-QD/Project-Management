/**
 * Plain-language "what will look different" summary for the import preview.
 *
 * Every importer records what it could not map as UnsupportedField rows
 * (raw tag / column names). This sorts them by what a planner would notice:
 *
 * - visible: dates, links, rows or progress on the Gantt differ from the source
 * - kept:    stored for reference but not shown on the Gantt
 * - ignored: source data EdgeProjects does not use (file settings, IDs, display
 *            flags, figures it works out itself); no effect on dates or links, so
 *            it never needs an acknowledgement. Microsoft Project costs, rates
 *            and assignment work are imported (1.5–1.7), so they are not here.
 */
import type { CanonicalSchedule, UnsupportedField } from "@/modules/schedule/import/types";

export type DifferenceImpact = "visible" | "kept" | "ignored";

export type DifferenceItem = {
  impact: DifferenceImpact;
  /** Short plain-language headline. */
  title: string;
  /** What the user will see / what to do. */
  detail: string;
  count: number;
  sample: string | null;
  /** Raw source fields rolled into this row (for the downloadable report). */
  fields: string[];
};

type Rule = {
  test: RegExp;
  impact: DifferenceImpact;
  title: string;
  detail: string;
};

/** First match wins. Plain-language rows produced by the parsers come first. */
const RULES: Rule[] = [
  { test: /(column not in file)/i, impact: "kept", title: "Optional columns missing", detail: "Those fields stay empty. Map a column in the Mapping step if the file has it under another name." },
  { test: /^truncated$/i, impact: "visible", title: "Some tasks were not imported", detail: "The file has more tasks than one import allows. Split the programme or import it in parts." },
  { test: /^Invalid date/i, impact: "visible", title: "Some dates are not real dates", detail: "Those cells were left blank. Fix them in the file, or check the Date order setting." },
  { test: /^Lag converted/i, impact: "visible", title: "Some link lags were converted", detail: "EdgeProjects stores lag in whole working days. Hours, weeks, elapsed (24h) and % lags were converted and rounded." },
  { test: /^Lag unit/i, impact: "visible", title: "Unknown lag units", detail: "The number was used as working days. Check those links." },
  { test: /^external_predecessor$/i, impact: "visible", title: "Links to tasks outside this file", detail: "Links to other projects or missing tasks were skipped." },
  { test: /^(Constraint \(unmapped\)|ConstraintType|cstr_type)/i, impact: "visible", title: "Unknown constraint types", detail: "Those tasks import without a constraint, so our schedule may place them differently." },
  { test: /^Inactive tasks/i, impact: "visible", title: "Inactive tasks", detail: "EdgeProjects has no inactive state; these import as normal tasks and count toward progress." },
  { test: /^Manually scheduled/i, impact: "visible", title: "Manually scheduled tasks", detail: "File dates are kept, but our critical-path schedule may suggest different dates." },
  { test: /^Deadlines/i, impact: "visible", title: "Deadlines", detail: "Deadline markers are not shown. Add a Finish-no-later-than constraint if the date matters." },
  { test: /^Recurring tasks/i, impact: "visible", title: "Recurring tasks", detail: "Each recurring series imports as a single task." },
  { test: /^Elapsed/i, impact: "visible", title: "Elapsed (24-hour) durations", detail: "EdgeProjects schedules on working days, so these bars may look shorter." },
  { test: /^Baselines 1/i, impact: "visible", title: "Extra baselines", detail: "Only Baseline 0 is kept for variance. Baselines 1–10 are not imported." },
  { test: /^(duplicate_task_id|task_type)$/i, impact: "visible", title: "Activities skipped or simplified", detail: "Duplicate activity IDs were skipped, and unusual activity types imported as normal tasks." },
  { test: /^(Calendars|clndr_data|CalendarUID)$/i, impact: "visible", title: "Working calendars simplified", detail: "Non-standard working time may differ; check holidays on the project calendar." },
  { test: /^(Baselines)$/i, impact: "kept", title: "No baseline in the file", detail: "Set a baseline after import to track variance." },
  { test: /^(ExtendedAttribute|Field\d+|OutlineCode|Text\d+|Number\d+|Flag\d+|Date\d+|udf|UDFVALUE|ACTVCODE)/i, impact: "kept", title: "Custom fields", detail: "Stored with each task for reference; not shown as Gantt columns." },
  { test: /^(Notes|Hyperlink|HyperlinkAddress|HyperlinkSubAddress)$/i, impact: "kept", title: "Notes and hyperlinks", detail: "Kept in the task description where possible." },
];

const IGNORED: Omit<Rule, "test"> = {
  impact: "ignored",
  title: "Data EdgeProjects does not use",
  detail: "File settings, IDs, display flags and figures EdgeProjects works out itself, such as remaining work, variances and earned-value settings. They do not change dates, links or progress. (Microsoft Project files keep their costs, rates and resource work.)",
};

function classify(field: string, sample?: string | null): Omit<Rule, "test"> {
  // CSV/Excel report optional columns as field="WBS / hierarchy", sample="column not in file".
  const subject = sample && /column not in file/i.test(sample) ? `${field} (column not in file)` : field;
  for (const rule of RULES) if (rule.test.test(subject)) return rule;
  return IGNORED;
}

export function describeDifferences(
  parsed: Pick<CanonicalSchedule, "unsupported">
): DifferenceItem[] {
  const byTitle = new Map<string, DifferenceItem>();
  for (const u of parsed.unsupported) {
    const rule = classify(u.field, u.sample);
    const key = `${rule.impact}\0${rule.title}`;
    const row = byTitle.get(key);
    if (row) {
      row.count += u.count;
      row.sample ??= u.sample;
      if (!row.fields.includes(u.field)) row.fields.push(u.field);
    } else {
      byTitle.set(key, {
        impact: rule.impact,
        title: rule.title,
        detail: rule.detail,
        count: u.count,
        sample: u.sample,
        fields: [u.field],
      });
    }
  }
  const order: Record<DifferenceImpact, number> = { visible: 0, kept: 1, ignored: 2 };
  return [...byTitle.values()].sort(
    (a, b) => order[a.impact] - order[b.impact] || b.count - a.count
  );
}

/** Only "visible" differences should need an acknowledgement before apply. */
export function differenceImpactOf(field: string, sample?: string | null): DifferenceImpact {
  return classify(field, sample).impact;
}
