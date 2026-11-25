import { boardRowClass } from "@/components/ui/card";

/**
 * Shared data-table tokens — keep raw `<table>` markup and `DataTable`
 * on the same row height, cell pad, and header chrome.
 */

/** Outer table element */
export const dataTableClass =
  "w-full min-w-[480px] border-collapse text-left text-sm";

/** Compact table when horizontal scroll / min-width is unwanted */
export const dataTableCompactClass = "w-full border-collapse text-left text-sm";

/** Sticky-feel header band */
export const dataTableHeadClass =
  "bg-muted/60 text-muted-foreground text-left text-xs font-semibold tracking-wide uppercase";

/** Header cell — fixed vertical rhythm */
export const dataTableThClass = "px-4 py-3 font-medium";

/** Body cell — matches header pad / row height */
export const dataTableTdClass = "px-4 py-3 align-middle";

/** Empty-state cell */
export const dataTableEmptyClass =
  "text-muted-foreground px-4 py-10 text-center";

/** Body row hover + bottom rule (re-export for one import surface) */
export const dataTableRowClass = boardRowClass;

/**
 * Non-table data lists (team, contacts, calendar) — same vertical pad as table cells.
 */
export const dataListRowClass =
  "board-row hover:bg-muted/50 border-border border-b px-4 py-3 text-sm";

/** Empty row inside a data list */
export const dataListEmptyClass =
  "text-muted-foreground px-4 py-10 text-center text-sm";
