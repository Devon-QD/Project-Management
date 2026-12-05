/**
 * Page maths for the printed Gantt (/projects/[id]/schedule/print).
 *
 * Everything is in millimetres on a landscape sheet. Each page carries the
 * same frame: the table and timescale header rows at the top, then the
 * rows, then the legend and the title block at the bottom. The rows that
 * fit between them decide how many pages go down; the timeline decides how
 * many go across:
 * - fit to page width: the whole date range is squeezed onto one page
 *   across, so pages only go down;
 * - otherwise the chart keeps the zoom's own scale and is cut into whole-day
 *   slices, each on its own page with the table repeated.
 * Pages run down first (every row band for the first slice of dates), then
 * across, and are numbered 1…N in that order.
 *
 * Pure: unit-tested in print-layout.test.ts.
 */
import type { GanttZoom, Span } from "@/modules/schedule/gantt-model";
import { normalizeColumns, type GanttColumn } from "@/modules/schedule/view-settings";

export const PAPER_KEYS = ["a3", "a1", "letter"] as const;
export type PaperKey = (typeof PAPER_KEYS)[number];

export type Paper = {
  key: PaperKey;
  label: string;
  /** Landscape sheet size. */
  widthMm: number;
  heightMm: number;
  /** Type and row size relative to A3 (bigger sheets are read from further away). */
  scale: number;
  marginMm: number;
};

export const PAPERS: Record<PaperKey, Paper> = {
  a3: { key: "a3", label: "A3 landscape", widthMm: 420, heightMm: 297, scale: 1, marginMm: 10 },
  a1: { key: "a1", label: "A1 landscape", widthMm: 841, heightMm: 594, scale: 1.6, marginMm: 15 },
  letter: {
    key: "letter",
    label: "Letter landscape",
    widthMm: 279.4,
    heightMm: 215.9,
    scale: 0.85,
    marginMm: 8,
  },
};

export function parsePaper(raw: string | null | undefined): PaperKey {
  const k = (raw ?? "").toLowerCase();
  return (PAPER_KEYS as readonly string[]).includes(k) ? (k as PaperKey) : "a3";
}

/** Sizes at A3 (scale 1), in mm. */
const BASE = {
  rowMm: 5,
  /** Table header + two timescale rows. */
  headerMm: 11,
  legendMm: 7,
  titleMm: 24,
  /** Space between the rows and the legend. */
  gapMm: 2,
  /** Task name column on A3; Letter and A1 are scaled from it. */
  taskMm: 82,
  fontPt: 7,
};

const COLUMN_MM: Record<GanttColumn, number> = {
  mode: 7,
  status: 17,
  progress: 10,
  priority: 11,
  assignee: 9,
  start: 16,
  finish: 16,
  deadline: 16,
  duration: 10,
};

/** 96 CSS px per inch → mm per px. The screen Gantt's px/day turn into mm/day with it. */
export const MM_PER_PX = 25.4 / 96;

/** The on-screen zoom's own scale, in mm per day, at this paper's scale. */
export function naturalMmPerDay(zoom: GanttZoom, paper: Paper) {
  // Hours zoom (1.25) prints at the Day scale.
  const px: Record<GanttZoom, number> = { hours: 34, day: 34, week: 14, month: 4.5, quarter: 1.6 };
  return px[zoom] * MM_PER_PX * paper.scale;
}

/**
 * Timescale for a given squeeze: days when each is wide enough to label,
 * then weeks, months, quarters.
 */
export function scaleZoomFor(mmPerDay: number): GanttZoom {
  if (mmPerDay >= 4) return "day";
  if (mmPerDay >= 1.1) return "week";
  if (mmPerDay >= 0.3) return "month";
  return "quarter";
}

export type PrintColumn = { key: GanttColumn; mm: number };
/** A custom field column (1.22), after the built-in ones. */
export type PrintFieldColumn = { key: string; mm: number };
const FIELD_MM = 20;

export type PrintPage = {
  /** 0-based; printed as `index + 1` of `pageCount`. */
  index: number;
  /** Row band (0-based) and date slice (0-based). */
  down: number;
  across: number;
  /** Rows [rowStart, rowEnd) of the full list. */
  rowStart: number;
  rowEnd: number;
  /** Days [dayStart, dayEnd] (inclusive) drawn on this page. */
  dayStart: number;
  dayEnd: number;
};

export type PrintLayout = {
  paper: Paper;
  fit: boolean;
  /** Sizes on this paper, mm. */
  rowMm: number;
  headerMm: number;
  legendMm: number;
  titleMm: number;
  gapMm: number;
  fontPt: number;
  innerWidthMm: number;
  innerHeightMm: number;
  taskMm: number;
  columns: PrintColumn[];
  fields: PrintFieldColumn[];
  tableMm: number;
  /** Width the chart gets on each page. */
  timelineMm: number;
  /** Height the rows get on each page. */
  bodyMm: number;
  mmPerDay: number;
  /** Timescale granularity that stays readable at mmPerDay. */
  scaleZoom: GanttZoom;
  rowsPerPage: number;
  daysPerPage: number;
  pagesDown: number;
  pagesAcross: number;
  pageCount: number;
  pages: PrintPage[];
  range: Span;
};

/** Cap so a mistaken setting (Day zoom over ten years) can't print thousands of sheets. */
export const MAX_PRINT_PAGES = 500;

export function printLayout(input: {
  paper: PaperKey | Paper;
  rowCount: number;
  range: Span;
  zoom: GanttZoom;
  fit: boolean;
  columns: readonly GanttColumn[];
  /** Custom field keys shown as columns. */
  fields?: readonly string[];
}): PrintLayout {
  const paper = typeof input.paper === "string" ? PAPERS[input.paper] : input.paper;
  const k = paper.scale;
  const rowMm = BASE.rowMm * k;
  const headerMm = BASE.headerMm * k;
  const legendMm = BASE.legendMm * k;
  const titleMm = BASE.titleMm * k;
  const gapMm = BASE.gapMm * k;
  const innerWidthMm = paper.widthMm - 2 * paper.marginMm;
  const innerHeightMm = paper.heightMm - 2 * paper.marginMm;

  const columns = normalizeColumns(input.columns).map((key) => ({
    key,
    mm: COLUMN_MM[key] * k,
  }));
  const fields = (input.fields ?? []).map((key) => ({ key, mm: FIELD_MM * k }));
  const taskMm = BASE.taskMm * k;
  const tableMm = taskMm + [...columns, ...fields].reduce((a, c) => a + c.mm, 0);
  // The table may never take more than 60% of the sheet: leave the chart room.
  const timelineMm = Math.max(innerWidthMm * 0.4, innerWidthMm - tableMm);

  const bodyMm = innerHeightMm - headerMm - gapMm - legendMm - titleMm;
  const rowsPerPage = Math.max(1, Math.floor((bodyMm + 1e-9) / rowMm));

  const start = Math.min(input.range.start, input.range.end);
  const end = Math.max(input.range.start, input.range.end);
  const totalDays = end - start + 1;

  let mmPerDay: number;
  let daysPerPage: number;
  if (input.fit) {
    mmPerDay = timelineMm / totalDays;
    daysPerPage = totalDays;
  } else {
    mmPerDay = naturalMmPerDay(input.zoom, paper);
    daysPerPage = Math.max(1, Math.floor((timelineMm + 1e-9) / mmPerDay));
    if (daysPerPage >= totalDays) daysPerPage = totalDays;
  }

  const pagesDown = Math.max(1, Math.ceil(input.rowCount / rowsPerPage));
  let pagesAcross = Math.max(1, Math.ceil(totalDays / daysPerPage));
  if (pagesDown * pagesAcross > MAX_PRINT_PAGES) {
    // Too many slices: squeeze the dates instead (as fit to width would).
    pagesAcross = Math.max(1, Math.floor(MAX_PRINT_PAGES / pagesDown));
    daysPerPage = Math.ceil(totalDays / pagesAcross);
    mmPerDay = timelineMm / daysPerPage;
    pagesAcross = Math.ceil(totalDays / daysPerPage);
  }

  const pages: PrintPage[] = [];
  for (let across = 0; across < pagesAcross; across++) {
    const dayStart = start + across * daysPerPage;
    const dayEnd = Math.min(end, dayStart + daysPerPage - 1);
    for (let down = 0; down < pagesDown; down++) {
      if (pages.length >= MAX_PRINT_PAGES) break;
      pages.push({
        index: pages.length,
        down,
        across,
        rowStart: down * rowsPerPage,
        rowEnd: Math.min(input.rowCount, (down + 1) * rowsPerPage),
        dayStart,
        dayEnd,
      });
    }
  }

  return {
    paper,
    fit: input.fit,
    rowMm,
    headerMm,
    legendMm,
    titleMm,
    gapMm,
    fontPt: BASE.fontPt * k,
    innerWidthMm,
    innerHeightMm,
    taskMm,
    columns,
    fields,
    tableMm,
    timelineMm,
    bodyMm,
    mmPerDay,
    scaleZoom: scaleZoomFor(mmPerDay),
    rowsPerPage,
    daysPerPage,
    pagesDown,
    pagesAcross,
    pageCount: pages.length,
    pages,
    range: { start, end },
  };
}

/** x (mm from the chart's left edge) of a day's start on a page. */
export function dayX(layout: Pick<PrintLayout, "mmPerDay">, page: Pick<PrintPage, "dayStart">, day: number) {
  return (day - page.dayStart) * layout.mmPerDay;
}

/**
 * Clip a bar [start, end] (inclusive days) to a page's slice.
 * null when it is not on this page at all.
 */
export function clipToPage(
  span: Span,
  page: Pick<PrintPage, "dayStart" | "dayEnd">
): (Span & { cutLeft: boolean; cutRight: boolean }) | null {
  if (span.end < page.dayStart || span.start > page.dayEnd) return null;
  return {
    start: Math.max(span.start, page.dayStart),
    end: Math.min(span.end, page.dayEnd),
    cutLeft: span.start < page.dayStart,
    cutRight: span.end > page.dayEnd,
  };
}
