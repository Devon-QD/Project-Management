import { describe, expect, it } from "vitest";

import { DEFAULT_GANTT_COLUMNS } from "@/modules/schedule/view-settings";
import {
  MAX_PRINT_PAGES,
  MM_PER_PX,
  PAPERS,
  clipToPage,
  dayX,
  naturalMmPerDay,
  parsePaper,
  printLayout,
  scaleZoomFor,
  type Paper,
} from "@/modules/schedule/print-layout";

/** The default table (every column but the optional Deadline). */
const ALL = [...DEFAULT_GANTT_COLUMNS];
const range = (days: number, start = 20_000) => ({ start, end: start + days - 1 });

describe("paper", () => {
  it("is landscape at the real sheet sizes", () => {
    expect([PAPERS.a3.widthMm, PAPERS.a3.heightMm]).toEqual([420, 297]);
    expect([PAPERS.a1.widthMm, PAPERS.a1.heightMm]).toEqual([841, 594]);
    expect([PAPERS.letter.widthMm, PAPERS.letter.heightMm]).toEqual([279.4, 215.9]);
    for (const p of Object.values(PAPERS)) expect(p.widthMm).toBeGreaterThan(p.heightMm);
  });

  it("reads the paper from the address, A3 when unknown", () => {
    expect(parsePaper("A1")).toBe("a1");
    expect(parsePaper("letter")).toBe("letter");
    expect(parsePaper("tabloid")).toBe("a3");
    expect(parsePaper(undefined)).toBe("a3");
  });
});

describe("pagination maths", () => {
  it("A3 frame: rows per page from the space between header and title block", () => {
    const l = printLayout({ paper: "a3", rowCount: 10, range: range(100), zoom: "week", fit: true, columns: ALL });
    expect(l.innerWidthMm).toBe(400);
    expect(l.innerHeightMm).toBe(277);
    // 277 − header 11 − gap 2 − legend 7 − title block 24 = 233mm of rows at 5mm.
    expect(l.bodyMm).toBeCloseTo(233);
    expect(l.rowsPerPage).toBe(46);
    // Task 82mm + 89mm of columns; the chart gets the rest.
    expect(l.tableMm).toBeCloseTo(171);
    expect(l.timelineMm).toBeCloseTo(229);
    expect(l.headerMm + l.bodyMm + l.gapMm + l.legendMm + l.titleMm).toBeCloseTo(l.innerHeightMm);
  });

  it("fit to page width: one page across, rows split down the pages", () => {
    const l = printLayout({ paper: "a3", rowCount: 100, range: range(365), zoom: "day", fit: true, columns: ALL });
    expect(l.pagesAcross).toBe(1);
    expect(l.pagesDown).toBe(3);
    expect(l.pageCount).toBe(3);
    expect(l.mmPerDay).toBeCloseTo(229 / 365);
    expect(l.pages.map((p) => [p.rowStart, p.rowEnd])).toEqual([
      [0, 46],
      [46, 92],
      [92, 100],
    ]);
    for (const p of l.pages) expect([p.dayStart, p.dayEnd]).toEqual([20_000, 20_364]);
  });

  it("a page holds exactly rowsPerPage rows; one more starts a new page", () => {
    const at = (n: number) =>
      printLayout({ paper: "a3", rowCount: n, range: range(60), zoom: "week", fit: true, columns: ALL }).pageCount;
    expect(at(0)).toBe(1);
    expect(at(1)).toBe(1);
    expect(at(46)).toBe(1);
    expect(at(47)).toBe(2);
    expect(at(92)).toBe(2);
    expect(at(93)).toBe(3);
  });

  it("without fit, keeps the zoom's scale and slices the dates across pages", () => {
    const perDay = naturalMmPerDay("week", PAPERS.a3);
    expect(perDay).toBeCloseTo(14 * MM_PER_PX);
    const l = printLayout({ paper: "a3", rowCount: 100, range: range(180), zoom: "week", fit: false, columns: ALL });
    expect(l.mmPerDay).toBeCloseTo(perDay);
    const days = Math.floor(229 / perDay);
    expect(l.daysPerPage).toBe(days);
    expect(l.pagesAcross).toBe(Math.ceil(180 / days));
    expect(l.pageCount).toBe(l.pagesDown * l.pagesAcross);
    // Down first, then across; every day printed once per row band, no gaps.
    expect(l.pages.slice(0, 4).map((p) => [p.down, p.across])).toEqual([
      [0, 0],
      [1, 0],
      [2, 0],
      [0, 1],
    ]);
    const band0 = l.pages.filter((p) => p.down === 0);
    expect(band0[0]!.dayStart).toBe(20_000);
    expect(band0.at(-1)!.dayEnd).toBe(20_179);
    for (let i = 1; i < band0.length; i++) expect(band0[i]!.dayStart).toBe(band0[i - 1]!.dayEnd + 1);
    expect(l.pages.map((p) => p.index)).toEqual(l.pages.map((_, i) => i));
  });

  it("a short programme fits one page across even without fit", () => {
    const l = printLayout({ paper: "a3", rowCount: 5, range: range(30), zoom: "week", fit: false, columns: ALL });
    expect(l.pagesAcross).toBe(1);
    expect(l.daysPerPage).toBe(30);
    expect(l.pageCount).toBe(1);
  });

  it("fewer columns give the chart more room", () => {
    const wide = printLayout({ paper: "a3", rowCount: 1, range: range(100), zoom: "week", fit: true, columns: [] });
    const full = printLayout({ paper: "a3", rowCount: 1, range: range(100), zoom: "week", fit: true, columns: ALL });
    expect(wide.tableMm).toBeCloseTo(82);
    expect(wide.timelineMm).toBeCloseTo(318);
    expect(wide.mmPerDay).toBeGreaterThan(full.mmPerDay);
  });

  it("bigger sheets scale type and rows; the chart always keeps 40% of the width", () => {
    const a1 = printLayout({ paper: "a1", rowCount: 200, range: range(400), zoom: "month", fit: true, columns: ALL });
    expect(a1.rowMm).toBeCloseTo(8);
    expect(a1.fontPt).toBeCloseTo(11.2);
    expect(a1.rowsPerPage).toBe(Math.floor(a1.bodyMm / 8));
    const letter = printLayout({ paper: "letter", rowCount: 200, range: range(400), zoom: "month", fit: true, columns: ALL });
    expect(letter.rowMm).toBeCloseTo(4.25);
    expect(letter.pageCount).toBe(Math.ceil(200 / letter.rowsPerPage));

    const narrow: Paper = { key: "a3", label: "narrow", widthMm: 200, heightMm: 150, scale: 1, marginMm: 10 };
    const n = printLayout({ paper: narrow, rowCount: 1, range: range(10), zoom: "week", fit: true, columns: ALL });
    expect(n.timelineMm).toBeCloseTo(180 * 0.4);
  });

  it("caps runaway page counts by squeezing the dates", () => {
    const l = printLayout({ paper: "a3", rowCount: 300, range: range(3650), zoom: "day", fit: false, columns: ALL });
    expect(l.pageCount).toBeLessThanOrEqual(MAX_PRINT_PAGES);
    const band0 = l.pages.filter((p) => p.down === 0);
    expect(band0[0]!.dayStart).toBe(20_000);
    expect(band0.at(-1)!.dayEnd).toBe(20_000 + 3649);
    expect(l.daysPerPage * l.mmPerDay).toBeLessThanOrEqual(l.timelineMm + 1e-6);
  });

  it("picks a readable timescale for the squeeze", () => {
    expect(scaleZoomFor(9)).toBe("day");
    expect(scaleZoomFor(4)).toBe("day");
    expect(scaleZoomFor(2)).toBe("week");
    expect(scaleZoomFor(0.6)).toBe("month");
    expect(scaleZoomFor(0.1)).toBe("quarter");
  });

  it("places and clips bars to a page's dates", () => {
    const page = { dayStart: 100, dayEnd: 159 };
    expect(dayX({ mmPerDay: 2 }, page, 110)).toBe(20);
    expect(clipToPage({ start: 90, end: 105 }, page)).toEqual({ start: 100, end: 105, cutLeft: true, cutRight: false });
    expect(clipToPage({ start: 150, end: 170 }, page)).toEqual({ start: 150, end: 159, cutLeft: false, cutRight: true });
    expect(clipToPage({ start: 160, end: 170 }, page)).toBeNull();
    expect(clipToPage({ start: 80, end: 99 }, page)).toBeNull();
  });
});
