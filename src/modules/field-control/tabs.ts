export const FIELD_CONTROL_TABS = [
  "rfis",
  "submittals",
  "changes",
  "punch",
  "inspections",
  "meetings",
  "automations",
  "markups",
  "trash",
] as const;

export type FieldControlTab = (typeof FIELD_CONTROL_TABS)[number];