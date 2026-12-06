"use client";

import Link from "next/link";
import { ArrowLeft, Printer } from "lucide-react";
import { Fragment, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import type { CpmResult } from "@/lib/schedule/cpm";
import { effectiveScheduleMode, SCHEDULE_MODE_LABEL } from "@/lib/schedule/auto-schedule";
import { deadlineDate } from "@/lib/schedule/deadline";
import type { WorkCalendar } from "@/lib/working-days";
import type { Baseline } from "@/modules/schedule/baselines";
import { filterLabel, isMissedDeadlineRow } from "@/modules/schedule/gantt-filters";
import {
  PRIORITY_LABEL,
  STATUS_LABEL,
  barTone,
  buildScale,
  formatDay,
  initials,
  isoToDay,
  nonWorkingDays,
  type BarTone,
  type GanttRow,
  type Span,
} from "@/modules/schedule/gantt-model";
import {
  PAPERS,
  PAPER_KEYS,
  clipToPage,
  dayX,
  printLayout,
  type PaperKey,
  type PrintLayout,
  type PrintPage,
} from "@/modules/schedule/print-layout";
import { printGroups, printHighlights, printRange, printRows } from "@/modules/schedule/print-model";
import {
  defaultViewSettings,
  windowLabel,
  type GanttColumn,
  type GanttViewSettings,
} from "@/modules/schedule/view-settings";
import { linkEnds, linkGeometry, type BarBox } from "@/modules/schedule/gantt-links";
import { REPORT_PRESETS } from "@/modules/schedule/report-presets";
import { formatLink, linkType } from "@/modules/tasks/dependencies";
import type { Task } from "@/modules/tasks/store";
import type { CustomFieldDef } from "@/lib/formula/fields";
import type { WireValue } from "@/lib/formula/indicators";
import type { GanttFields } from "@/modules/custom-fields/compute";
import { fieldCellView } from "@/modules/custom-fields/display";
import { FieldCell } from "@/modules/custom-fields/indicator-icon";

import "./schedule-print.css";

export type PrintViewOption = {
  id: string;
  name: string;
  shared: boolean;
  settings: GanttViewSettings;
};

type Props = {
  projectId: string;
  project: { code: string; name: string };
  company: string;
  tasks: Task[];
  cpm: CpmResult[];
  /** Task id → contract deadline date (getGanttAction). */
  contractDeadlines?: Record<string, string>;
  baselines: Baseline[];
  workCalendar: WorkCalendar | null;
  contractMilestones: { id: string; label: string; date: string }[];
  resourceTasks?: Record<string, string[]>;
  resourceNames: Record<string, string>;
  /** Server "today" (YYYY-MM-DD): the default data date and the printed date. */
  today: string;
  actorId: string;
  views: PrintViewOption[];
  /** Custom task fields and values (getGanttAction), worked out today. */
  fields?: GanttFields | null;
  initial: {
    view: string | null;
    /** Settings handed over from the Gantt (`?s=`), when no saved view was picked. */
    screen: GanttViewSettings | null;
    /** A standard report (`?view=report:critical`, 1.39): `screen` holds its settings. */
    report?: { id: string; name: string; description: string } | null;
    paper: PaperKey;
    fit: boolean;
    revision: string;
    dataDate: string | null;
  };
};

/** Print palette (light, high contrast), matching reports/report.css. */
const TONE: Record<BarTone, string> = {
  done: "#16a34a",
  blocked: "#dc2626",
  overdue: "#f26b1d",
  active: "#0f766e",
  todo: "#0f766e",
  cancelled: "#9ca3af",
  na: "#9ca3af",
  inactive: "#d1d5db",
};
const INK = "#111827";
const MUTED = "#4b5563";
const LINE = "#9ca3af";
const SOFT = "#e5e7eb";
const CRIT = "#dc2626";
const DATA_DATE = "#2563eb";
const CONTRACT = "#7c3aed";
const DEADLINE_OK = "#16a34a";
const PT_MM = 25.4 / 72;
const PX_PER_MM = 96 / 25.4;

const COLUMN_HEAD: Record<GanttColumn, string> = {
  mode: "Mode",
  status: "Status",
  progress: "%",
  priority: "Pri",
  assignee: "Who",
  start: "Start",
  finish: "Finish",
  deadline: "Deadline",
  duration: "Dur",
};

function shortDay(day: number) {
  const s = formatDay(day);
  return `${s.slice(0, 6)} ${s.slice(-2)}`;
}

function viewKeyOf(initial: Props["initial"], views: PrintViewOption[]) {
  if (initial.report && initial.screen) return `report:${initial.report.id}`;
  if (initial.view && views.some((v) => v.id === initial.view)) return initial.view;
  if (initial.screen) return "screen";
  return "default";
}

export function SchedulePrint(props: Props) {
  const { views, initial } = props;
  const [viewKey, setViewKey] = useState(() => viewKeyOf(initial, views));
  const [paper, setPaper] = useState<PaperKey>(initial.paper);
  const [fit, setFit] = useState(initial.fit);
  const [revision, setRevision] = useState(initial.revision);
  const [dataDate, setDataDate] = useState(initial.dataDate ?? props.today);
  const [previewZoom, setPreviewZoom] = useState(1);

  const view = views.find((v) => v.id === viewKey) ?? null;
  const reportKey = initial.report ? `report:${initial.report.id}` : null;
  const onReport = viewKey === reportKey;
  const settings: GanttViewSettings =
    view?.settings ??
    ((viewKey === "screen" || onReport) && initial.screen ? initial.screen : defaultViewSettings());
  const viewName =
    view?.name ?? (onReport && initial.report ? initial.report.name : viewKey === "screen" ? "As on screen" : "All tasks");

  // Keep the address in step so the link can be shared or bookmarked.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    q.delete("view");
    if (viewKey !== "screen" && !onReport) q.delete("s");
    if (view) q.set("view", view.id);
    if (onReport && reportKey) q.set("view", reportKey);
    q.set("paper", paper);
    q.set("fit", fit ? "1" : "0");
    if (revision.trim()) q.set("rev", revision.trim());
    else q.delete("rev");
    if (dataDate && dataDate !== props.today) q.set("date", dataDate);
    else q.delete("date");
    window.history.replaceState(null, "", `${window.location.pathname}?${q.toString()}`);
  }, [viewKey, view, onReport, reportKey, paper, fit, revision, dataDate, props.today]);

  const dataDay = isoToDay(/^\d{4}-\d{2}-\d{2}$/.test(dataDate) ? dataDate : props.today);
  const cpmMap = useMemo(() => new Map(props.cpm.map((c) => [c.id, c])), [props.cpm]);
  const contractDeadlines = props.contractDeadlines;
  const deadlineFor = useCallback(
    (t: Task) => deadlineDate(t, contractDeadlines),
    [contractDeadlines]
  );
  const fieldData = props.fields ?? null;
  const fieldAccess = useMemo(() => {
    if (!fieldData) return null;
    const at = new Map(fieldData.ids.map((id, i) => [id, i]));
    return {
      defs: fieldData.defs,
      value: (taskId: string, key: string) => {
        const i = at.get(taskId);
        return i === undefined ? undefined : fieldData.values[key]?.[i];
      },
    };
  }, [fieldData]);
  const shownFields = useMemo(
    () =>
      settings.fields
        .map((k) => fieldData?.defs.find((d) => d.key === k))
        .filter((d): d is CustomFieldDef => Boolean(d)),
    [settings.fields, fieldData]
  );
  const outlineRows = useMemo(
    () =>
      printRows({
        tasks: props.tasks,
        settings,
        today: dataDay,
        critical: (id) => Boolean(cpmMap.get(id)?.critical),
        actorId: props.actorId,
        resourceTasks: props.resourceTasks,
        deadline: deadlineFor,
        fields: fieldAccess ?? undefined,
      }),
    [props.tasks, settings, dataDay, cpmMap, props.actorId, props.resourceTasks, deadlineFor, fieldAccess]
  );
  // Group by (1.37): group rows with their totals; the outline otherwise.
  const grouped = useMemo(
    () => printGroups(outlineRows, settings, fieldAccess ?? undefined),
    [outlineRows, settings, fieldAccess]
  );
  const rows = grouped?.rows ?? outlineRows;
  const highlights = useMemo(
    () => printHighlights({ tasks: props.tasks, settings, today: dataDay, fields: fieldAccess ?? undefined }),
    [props.tasks, settings, dataDay, fieldAccess]
  );
  const range = useMemo(() => printRange(rows, settings, dataDay), [rows, settings, dataDay]);
  const layout = useMemo(
    () =>
      printLayout({
        paper,
        rowCount: rows.length,
        range,
        zoom: settings.zoom,
        fit,
        columns: settings.columns,
        fields: shownFields.map((d) => d.key),
      }),
    [paper, rows.length, range, settings.zoom, settings.columns, fit, shownFields]
  );

  useEffect(() => {
    const fitPreview = () => {
      const pagePx = layout.paper.widthMm * PX_PER_MM;
      setPreviewZoom(Math.min(1, Math.max(0.1, (window.innerWidth - 40) / pagePx)));
    };
    fitPreview();
    window.addEventListener("resize", fitPreview);
    return () => window.removeEventListener("resize", fitPreview);
  }, [layout.paper.widthMm]);

  const latestBaseline = props.baselines[props.baselines.length - 1] ?? null;
  const baselineById = useMemo(() => {
    const m = new Map<string, { start: string | null; end: string | null }>(
      (latestBaseline?.tasks ?? []).map((b) => [b.id, { start: b.start_date, end: b.end_date }])
    );
    for (const t of props.tasks) {
      if (t.baseline_start || t.baseline_due) {
        m.set(t.id, {
          start: t.baseline_start ?? t.baseline_due ?? null,
          end: t.baseline_due ?? t.baseline_start ?? null,
        });
      }
    }
    return m;
  }, [latestBaseline, props.tasks]);

  const filterText = settings.filter
    ? filterLabel(
        settings.filter,
        settings.filter.startsWith("res:")
          ? props.resourceNames[settings.filter.slice(4)]
          : undefined
      )
    : null;
  const describe = [
    settings.horizon === "lookahead" ? "Lookahead · next 21 days" : null,
    filterText ? `Filter: ${filterText}` : null,
    settings.horizon !== "lookahead" && (settings.window.from || settings.window.to)
      ? windowLabel(settings.window, (iso) => formatDay(isoToDay(iso)))
      : null,
    fit ? "Fit to page width" : `Scale: ${settings.zoom}`,
  ]
    .filter(Boolean)
    .join(" · ");

  const baselineText = latestBaseline
    ? `${latestBaseline.name} · ${formatDay(isoToDay(latestBaseline.created_at.slice(0, 10)))}`
    : baselineById.size
      ? "First-set dates"
      : "None saved";

  const common = {
    layout,
    rows,
    settings,
    dataDay,
    cpmMap,
    baselineById,
    workCalendar: props.workCalendar,
    contractMilestones: props.contractMilestones,
    deadlineFor,
    shownFields,
    fieldValue: grouped?.value ?? fieldAccess?.value ?? (() => undefined),
    todayIso: props.today,
    highlights,
  };

  return (
    <div className="sp-root" data-testid="schedule-print">
      <style
        // The sheet size for print / PDF follows the chosen paper.
        dangerouslySetInnerHTML={{
          __html: `@page{size:${layout.paper.widthMm}mm ${layout.paper.heightMm}mm;margin:0}`,
        }}
      />
      <div className="sp-toolbar" data-testid="schedule-print-toolbar">
        <Link
          href={`/projects/${props.projectId}/schedule`}
          className="text-primary inline-flex items-center gap-1 hover:underline"
        >
          <ArrowLeft className="size-3.5" aria-hidden /> Schedule
        </Link>
        <label>
          View
          <select
            aria-label="View to print"
            value={viewKey}
            onChange={(e) => {
              const next = e.target.value;
              // Another report: the server works out the fields it shows.
              if (next.startsWith("report:") && next !== reportKey) {
                const q = new URLSearchParams(window.location.search);
                q.set("view", next);
                window.location.search = q.toString();
                return;
              }
              setViewKey(next);
            }}
          >
            {initial.screen && !initial.report ? <option value="screen">As on screen</option> : null}
            <option value="default">All tasks (default)</option>
            {views.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
                {v.shared ? " · shared" : ""}
              </option>
            ))}
            <optgroup label="Reports">
              {REPORT_PRESETS.map((r) => (
                <option key={r.id} value={`report:${r.id}`}>
                  {r.name}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
        <label>
          Paper
          <select
            aria-label="Paper"
            value={paper}
            onChange={(e) => setPaper(e.target.value as PaperKey)}
          >
            {PAPER_KEYS.map((k) => (
              <option key={k} value={k}>
                {PAPERS[k].label}
              </option>
            ))}
          </select>
        </label>
        <label>
          <input
            type="checkbox"
            aria-label="Fit to page width"
            checked={fit}
            onChange={(e) => setFit(e.target.checked)}
          />
          Fit to page width
        </label>
        <label>
          Revision
          <input
            type="text"
            aria-label="Revision"
            maxLength={40}
            value={revision}
            placeholder="e.g. Rev C"
            onChange={(e) => setRevision(e.target.value)}
            style={{ width: 110 }}
          />
        </label>
        <label>
          Data date
          <input
            type="date"
            aria-label="Data date"
            value={dataDate}
            onChange={(e) => setDataDate(e.target.value || props.today)}
          />
        </label>
        <span className="sp-count" data-testid="schedule-print-count">
          {layout.pageCount} page{layout.pageCount === 1 ? "" : "s"} · {rows.length} row
          {rows.length === 1 ? "" : "s"}
          {layout.pagesAcross > 1 ? ` · ${layout.pagesAcross} across` : ""}
        </span>
        <Button
          type="button"
          size="sm"
          className="ml-auto rounded-sm"
          data-testid="schedule-print-button"
          onClick={() => window.print()}
        >
          <Printer className="size-3.5" aria-hidden />
          Print or save as PDF
        </Button>
      </div>

      <div
        className="sp-pages"
        style={{ zoom: previewZoom }}
        data-page-count={layout.pageCount}
        data-paper={layout.paper.key}
      >
        {layout.pages.map((page) => (
          <section
            key={page.index}
            className="sp-page"
            data-print-page={page.index + 1}
            style={{
              width: `${layout.paper.widthMm}mm`,
              height: `${layout.paper.heightMm}mm`,
              padding: `${layout.paper.marginMm}mm`,
              fontSize: `${layout.fontPt}pt`,
            }}
          >
            <div
              className="sp-frame"
              style={{
                gridTemplateRows: `${layout.headerMm}mm ${layout.bodyMm}mm ${layout.gapMm}mm ${layout.legendMm}mm ${layout.titleMm}mm`,
              }}
            >
              <HeaderBand {...common} page={page} />
              <BodyBand {...common} page={page} />
              <div aria-hidden />
              <Legend
                settings={settings}
                contract={props.contractMilestones.length > 0}
                deadlines={rows.some((row) => deadlineFor(row.task))}
                layout={layout}
              />
              <TitleBlock
                company={props.company}
                project={props.project}
                viewName={viewName}
                describe={describe}
                baseline={baselineText}
                revision={revision.trim()}
                dataDate={formatDay(dataDay)}
                printed={formatDay(isoToDay(props.today))}
                page={page}
                pages={layout.pageCount}
                pagesAcross={layout.pagesAcross}
              />
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

type BandProps = {
  layout: PrintLayout;
  page: PrintPage;
  rows: GanttRow[];
  settings: GanttViewSettings;
  dataDay: number;
  cpmMap: Map<string, CpmResult>;
  baselineById: Map<string, { start: string | null; end: string | null }>;
  workCalendar: WorkCalendar | null;
  contractMilestones: { id: string; label: string; date: string }[];
  deadlineFor: (t: Task) => string | null;
  /** Custom field columns and their values. */
  shownFields: CustomFieldDef[];
  fieldValue: (taskId: string, key: string) => WireValue | undefined;
  todayIso: string;
  /** Tasks the view's conditions highlight (1.37); null = none. */
  highlights: Set<string> | null;
};

function tableTemplate(layout: PrintLayout) {
  return [`${layout.taskMm}mm`, ...layout.columns.map((c) => `${c.mm}mm`), ...layout.fields.map((c) => `${c.mm}mm`)].join(" ");
}

/** Repeated on every page: the table's column names and the two-row timescale. */
function HeaderBand({ layout, page, dataDay, workCalendar, shownFields }: BandProps) {
  const scale = useMemo(
    () => buildScale({ start: page.dayStart, end: page.dayEnd }, layout.scaleZoom, dataDay, workCalendar),
    [page.dayStart, page.dayEnd, layout.scaleZoom, dataDay, workCalendar]
  );
  const h = layout.headerMm;
  const fontMm = layout.fontPt * PT_MM;
  const tierH = h / 2;
  const x = (day: number) => dayX(layout, page, day);
  const tier = (cells: typeof scale.top, y: number, bold: boolean) =>
    cells.map((c) => {
      const w = c.days * layout.mmPerDay;
      const fits = (label: string) => w >= label.length * fontMm * 0.56 + 1;
      // "16 Nov" → "16", "Jan 2027" → "Jan", "2027" → "27" when the cell is narrow.
      const short = /^\d{4}$/.test(c.label) ? c.label.slice(2) : c.label.split(" ")[0]!;
      const label = fits(c.label) ? c.label : fits(short) ? short : null;
      return (
        <g key={`${y}-${c.key}`}>
          <line x1={x(c.start)} x2={x(c.start)} y1={y} y2={y + tierH} stroke={LINE} strokeWidth={0.15} />
          {label ? (
            <text
              x={x(c.start) + 0.8}
              y={y + tierH / 2}
              dominantBaseline="central"
              fontSize={fontMm * 0.92}
              fontWeight={bold ? 700 : 400}
              fill={bold ? INK : MUTED}
            >
              {label}
            </text>
          ) : null}
        </g>
      );
    });
  return (
    <div className="sp-band sp-head" data-print-header>
      <div className="sp-table" style={{ width: `${layout.tableMm}mm` }}>
        <div className="sp-grid" style={{ gridTemplateColumns: tableTemplate(layout) }}>
          <span>Task</span>
          {layout.columns.map((c) => (
            <span key={c.key} className={c.key === "duration" || c.key === "progress" ? "sp-num" : undefined}>
              {COLUMN_HEAD[c.key]}
            </span>
          ))}
          {shownFields.map((d) => (
            <span key={d.key} className="sp-field-head">
              {d.label}
            </span>
          ))}
        </div>
      </div>
      <svg
        className="sp-scale"
        width={`${layout.timelineMm}mm`}
        height={`${h}mm`}
        viewBox={`0 0 ${layout.timelineMm} ${h}`}
        aria-hidden
      >
        {tier(scale.top, 0, true)}
        <line x1={0} x2={layout.timelineMm} y1={tierH} y2={tierH} stroke={LINE} strokeWidth={0.15} />
        {tier(scale.bottom, tierH, false)}
        {dataDay >= page.dayStart && dataDay <= page.dayEnd ? (
          <path
            d={`M ${x(dataDay) + layout.mmPerDay / 2 - 1} ${h - 1.4} h 2 l -1 1.4 z`}
            fill={DATA_DATE}
          />
        ) : null}
      </svg>
    </div>
  );
}

function BodyBand(p: BandProps) {
  const { layout, page, rows } = p;
  const pageRows = rows.slice(page.rowStart, page.rowEnd);
  return (
    <div className="sp-band" data-print-body>
      <div className="sp-table" style={{ width: `${layout.tableMm}mm` }}>
        {pageRows.length === 0 ? (
          <div className="sp-empty">No tasks in this view.</div>
        ) : (
          pageRows.map((row) => (
            <TableRow key={row.task.id} row={row} {...p} />
          ))
        )}
      </div>
      <Chart {...p} pageRows={pageRows} />
    </div>
  );
}

function TableRow({
  row,
  layout,
  settings,
  cpmMap,
  dataDay,
  deadlineFor,
  shownFields,
  fieldValue,
  todayIso,
  highlights,
}: BandProps & { row: GanttRow }) {
  const t = row.task;
  const deadline = deadlineFor(t);
  const deadlineDay = deadline ? isoToDay(deadline) : null;
  const crit = settings.critical && Boolean(cpmMap.get(t.id)?.critical);
  const tone = barTone(t.status, row.span, row.progress, dataDay, t.inactive);
  const mode = effectiveScheduleMode(t, row.hasChildren);
  const cells: Record<GanttColumn, ReactNode> = {
    mode: <span title={SCHEDULE_MODE_LABEL[mode]}>{mode === "auto" ? "Auto" : "Man"}</span>,
    status: (
      <span>
        <span
          style={{
            display: "inline-block",
            width: "1.6mm",
            height: "1.6mm",
            marginRight: "0.8mm",
            background: TONE[tone],
          }}
        />
        {STATUS_LABEL[t.status]}
      </span>
    ),
    progress: <span className="sp-num">{t.status === "na" ? "N/A" : `${row.progress}%`}</span>,
    priority: <span>{PRIORITY_LABEL[t.priority]}</span>,
    assignee: <span title={t.assignee_name ?? undefined}>{initials(t.assignee_name) || "–"}</span>,
    start: <span>{row.span ? shortDay(row.span.start) : "—"}</span>,
    finish: <span>{row.span ? shortDay(row.span.end) : "—"}</span>,
    deadline: (
      <span
        style={
          deadlineDay != null && isMissedDeadlineRow(row, deadlineFor)
            ? { color: CRIT, fontWeight: 700 }
            : undefined
        }
      >
        {deadlineDay != null ? shortDay(deadlineDay) : "—"}
      </span>
    ),
    duration: (
      <span className="sp-num">{row.span ? `${row.span.end - row.span.start + 1}d` : "—"}</span>
    ),
  };
  return (
    <div
      className={[
        "sp-grid sp-row",
        row.hasChildren ? "sp-row--summary" : "",
        crit ? "sp-row--crit" : "",
      ].join(" ")}
      style={{
        gridTemplateColumns: tableTemplate(layout),
        height: `${layout.rowMm}mm`,
        ...(highlights?.has(t.id) ? { background: "#fde68a" } : {}),
      }}
      data-print-highlight={highlights?.has(t.id) ? "1" : undefined}
      data-print-row={t.id}
    >
      <span style={{ paddingLeft: `${0.8 + row.depth * 3 * layout.paper.scale}mm` }}>
        <span className="sp-wbs">{row.wbs}</span>
        <span className="sp-name">
          {row.milestone ? "◆ " : ""}
          {t.title}
        </span>
      </span>
      {layout.columns.map((c) => (
        <Fragment key={c.key}>{cells[c.key]}</Fragment>
      ))}
      {shownFields.map((d) => (
        <span key={d.key} className="sp-field" data-print-field={d.key}>
          <FieldCell view={fieldCellView(d, fieldValue(t.id, d.key), todayIso)} hex />
        </span>
      ))}
    </div>
  );
}

function Chart({
  layout,
  page,
  rows,
  pageRows,
  settings,
  dataDay,
  cpmMap,
  baselineById,
  workCalendar,
  contractMilestones,
  deadlineFor,
}: BandProps & { pageRows: GanttRow[] }) {
  const w = layout.timelineMm;
  const h = layout.bodyMm;
  const r = layout.rowMm;
  const fontMm = layout.fontPt * PT_MM;
  const x = (day: number) => dayX(layout, page, day);
  const slice: Span = { start: page.dayStart, end: page.dayEnd };
  const scale = useMemo(
    () => buildScale(slice, layout.scaleZoom, dataDay, workCalendar),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [page.dayStart, page.dayEnd, layout.scaleZoom, dataDay, workCalendar]
  );
  const offDays = useMemo(
    () => (layout.mmPerDay >= 0.8 ? nonWorkingDays(slice, workCalendar) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [page.dayStart, page.dayEnd, layout.mmPerDay, workCalendar]
  );
  const rowIndex = new Map(pageRows.map((row, i) => [row.task.id, i]));
  const spanOf = new Map(rows.map((row) => [row.task.id, row.span]));

  const bars: ReactNode[] = [];
  pageRows.forEach((row, i) => {
    const y0 = i * r;
    const t = row.task;
    const crit = settings.critical && Boolean(cpmMap.get(t.id)?.critical);
    if (settings.baseline) {
      const b = baselineById.get(t.id);
      if (b?.start && b.end) {
        const clip = clipToPage({ start: isoToDay(b.start), end: isoToDay(b.end) }, page);
        if (clip) {
          bars.push(
            <rect
              key={`b-${t.id}`}
              x={x(clip.start)}
              y={y0 + r * 0.76}
              width={Math.max(0.3, (clip.end - clip.start + 1) * layout.mmPerDay)}
              height={r * 0.12}
              fill={LINE}
            />
          );
        }
      }
    }
    // Deadline: a down-arrow at the end of its day, red when the bar finishes after it.
    const deadline = deadlineFor(t);
    if (deadline) {
      const dDay = isoToDay(deadline);
      if (dDay >= page.dayStart && dDay <= page.dayEnd) {
        const dx = x(dDay + 1);
        const s = r * 0.18;
        bars.push(
          <path
            key={`d-${t.id}`}
            data-print-deadline={t.id}
            d={`M ${dx - s} ${y0 + r * 0.02} h ${2 * s} l ${-s} ${s * 1.3} z`}
            fill={isMissedDeadlineRow(row, deadlineFor) ? CRIT : DEADLINE_OK}
          />
        );
      }
    }
    if (!row.span) return;
    const clip = clipToPage(row.span, page);
    if (!clip) return;
    const left = x(clip.start);
    const width = Math.max(0.4, (clip.end - clip.start + 1) * layout.mmPerDay);
    const tone = barTone(t.status, row.span, row.progress, dataDay, t.inactive);
    if (row.milestone) {
      const cx = x(row.span.start) + layout.mmPerDay / 2;
      const s = r * 0.3;
      if (row.span.start >= page.dayStart && row.span.start <= page.dayEnd) {
        bars.push(
          <path
            key={`m-${t.id}`}
            d={`M ${cx} ${y0 + r / 2 - s} l ${s} ${s} l ${-s} ${s} l ${-s} ${-s} z`}
            fill={TONE[tone]}
            stroke={crit ? CRIT : INK}
            strokeWidth={crit ? 0.35 : 0.15}
          />
        );
      }
    } else if (row.hasChildren) {
      const yy = y0 + r * 0.36;
      const hh = r * 0.2;
      bars.push(
        <g key={`s-${t.id}`}>
          <rect x={left} y={yy} width={width} height={hh} fill={LINE} />
          <rect x={left} y={yy} width={(width * row.progress) / 100} height={hh} fill={INK} />
          {clip.cutLeft ? null : <path d={`M ${left} ${yy} v ${hh + r * 0.16} l ${r * 0.16} ${-r * 0.16} z`} fill={INK} />}
          {clip.cutRight ? null : (
            <path d={`M ${left + width} ${yy} v ${hh + r * 0.16} l ${-r * 0.16} ${-r * 0.16} z`} fill={INK} />
          )}
        </g>
      );
    } else {
      const yy = y0 + r * 0.24;
      const hh = r * 0.46;
      bars.push(
        <g key={`t-${t.id}`} data-print-bar={t.id}>
          <rect x={left} y={yy} width={width} height={hh} fill={SOFT} stroke={crit ? CRIT : MUTED} strokeWidth={crit ? 0.35 : 0.12} />
          <rect
            x={left}
            y={yy}
            width={(width * (t.status === "na" ? 100 : row.progress)) / 100}
            height={hh}
            fill={TONE[tone]}
          />
        </g>
      );
    }
    if (!clip.cutRight) {
      const end = row.milestone ? x(row.span.start) + layout.mmPerDay / 2 + r * 0.4 : left + width + 0.8;
      if (end < w - 4) {
        bars.push(
          <text
            key={`l-${t.id}`}
            x={end}
            y={y0 + r / 2}
            dominantBaseline="central"
            fontSize={fontMm * 0.85}
            fill={MUTED}
          >
            {t.title}
          </text>
        );
      }
    }
  });

  const links: ReactNode[] = [];
  if (settings.deps) {
    // Same rounded connectors as the screen (gantt-links.ts), in mm and
    // static: no flow, no hover. Every link on the page is drawn.
    const rowOf = new Map(rows.map((row) => [row.task.id, row]));
    const box = (row: GanttRow, i: number): BarBox => {
      const span = row.span!;
      const y = i * r + r / 2;
      if (row.milestone) {
        const cx = x(span.start) + layout.mmPerDay / 2;
        return { left: cx - r * 0.3, right: cx + r * 0.3, y };
      }
      return { left: x(span.start), right: x(span.end + 1), y };
    };
    const opts = {
      rowHeight: r,
      gap: Math.min(1.5, r * 0.35),
      radius: Math.min(0.9, r * 0.2),
      arrowLength: 0.9,
      arrowHalfWidth: 0.45,
      precision: 3,
    };
    for (const row of pageRows) {
      const to = rowIndex.get(row.task.id);
      const succ = row.span;
      if (to === undefined || !succ) continue;
      for (const d of row.task.dependencies ?? []) {
        const from = rowIndex.get(d.depends_on_task_id);
        const predRow = rowOf.get(d.depends_on_task_id);
        const pred = spanOf.get(d.depends_on_task_id);
        if (from === undefined || !pred || !predRow) continue;
        const kind = linkType(d);
        const ends = linkEnds(kind);
        const fromDay = ends.from === "start" ? pred.start : pred.end + 1;
        const toDay = ends.to === "finish" ? succ.end + 1 : succ.start;
        if (fromDay < page.dayStart || fromDay > page.dayEnd + 1) continue;
        if (toDay < page.dayStart || toDay > page.dayEnd + 1) continue;
        if (from === to) continue;
        const g = linkGeometry(kind, box(predRow, from), box(row, to), opts);
        const crit =
          settings.critical &&
          Boolean(cpmMap.get(row.task.id)?.critical && cpmMap.get(d.depends_on_task_id)?.critical);
        links.push(
          <g key={`d-${d.depends_on_task_id}-${row.task.id}`} data-print-link={kind}>
            <title>{formatLink(d)}</title>
            <path
              d={g.d}
              fill="none"
              stroke={crit ? CRIT : MUTED}
              strokeOpacity={crit ? 0.9 : 0.6}
              strokeWidth={crit ? 0.3 : 0.18}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path d={g.arrow} fill={crit ? CRIT : MUTED} fillOpacity={crit ? 0.9 : 0.7} />
          </g>
        );
      }
    }
  }

  const dataX = x(dataDay) + layout.mmPerDay / 2;
  return (
    <svg
      className="sp-chart"
      width={`${w}mm`}
      height={`${h}mm`}
      viewBox={`0 0 ${w} ${h}`}
      data-print-chart
    >
      {offDays.map((d) => (
        <rect key={d} x={x(d)} y={0} width={layout.mmPerDay} height={h} fill="#f3f4f6" />
      ))}
      {scale.bottom.map((c) => (
        <line key={c.key} x1={x(c.start)} x2={x(c.start)} y1={0} y2={h} stroke={SOFT} strokeWidth={0.12} />
      ))}
      {pageRows.map((row, i) => (
        <line key={row.task.id} x1={0} x2={w} y1={(i + 1) * r} y2={(i + 1) * r} stroke={SOFT} strokeWidth={0.1} />
      ))}
      {contractMilestones.map((m) => {
        const d = isoToDay(m.date);
        if (d < page.dayStart || d > page.dayEnd) return null;
        return (
          <line
            key={m.id}
            x1={x(d) + layout.mmPerDay / 2}
            x2={x(d) + layout.mmPerDay / 2}
            y1={0}
            y2={h}
            stroke={CONTRACT}
            strokeWidth={0.25}
            strokeDasharray="1 0.8"
          >
            <title>{m.label}</title>
          </line>
        );
      })}
      {links}
      {bars}
      {dataDay >= page.dayStart && dataDay <= page.dayEnd ? (
        <line x1={dataX} x2={dataX} y1={0} y2={h} stroke={DATA_DATE} strokeWidth={0.3} />
      ) : null}
    </svg>
  );
}

function Swatch({ children, w = 6 }: { children: ReactNode; w?: number }) {
  return (
    <svg width={`${w}mm`} height="3mm" viewBox={`0 0 ${w} 3`} aria-hidden>
      {children}
    </svg>
  );
}

function Legend({
  settings,
  contract,
  deadlines,
  layout,
}: {
  settings: GanttViewSettings;
  contract: boolean;
  /** Some printed task has a deadline. */
  deadlines: boolean;
  layout: PrintLayout;
}) {
  const items: { label: string; node: ReactNode }[] = [
    { label: "In progress / to do", node: <Swatch><rect x={0} y={0.6} width={6} height={1.8} fill={TONE.active} /></Swatch> },
    { label: "Done", node: <Swatch><rect x={0} y={0.6} width={6} height={1.8} fill={TONE.done} /></Swatch> },
    { label: "Overdue", node: <Swatch><rect x={0} y={0.6} width={6} height={1.8} fill={TONE.overdue} /></Swatch> },
    { label: "Blocked", node: <Swatch><rect x={0} y={0.6} width={6} height={1.8} fill={TONE.blocked} /></Swatch> },
    {
      label: "Not started",
      node: (
        <Swatch>
          <rect x={0.1} y={0.6} width={5.8} height={1.8} fill={SOFT} stroke={MUTED} strokeWidth={0.12} />
        </Swatch>
      ),
    },
    { label: "Summary", node: <Swatch><rect x={0} y={1.1} width={6} height={0.8} fill={INK} /></Swatch> },
    { label: "Milestone", node: <Swatch w={3}><path d="M 1.5 0.2 l 1.3 1.3 l -1.3 1.3 l -1.3 -1.3 z" fill={TONE.active} /></Swatch> },
  ];
  if (settings.critical) {
    items.push({
      label: "Critical path ★",
      node: (
        <Swatch>
          <rect x={0.2} y={0.6} width={5.6} height={1.8} fill={SOFT} stroke={CRIT} strokeWidth={0.35} />
        </Swatch>
      ),
    });
  }
  if (settings.baseline) {
    items.push({ label: "Baseline", node: <Swatch><rect x={0} y={1.2} width={6} height={0.6} fill={LINE} /></Swatch> });
  }
  if (settings.deps) {
    items.push({
      label: "Link",
      node: (
        <Swatch>
          <path d="M 0 0.8 H 1.6 Q 2 0.8 2 1.2 V 1.8 Q 2 2.2 2.4 2.2 H 5.2" fill="none" stroke={MUTED} strokeWidth={0.25} strokeLinecap="round" />
          <path d="M 6 2.2 L 5.1 1.75 Q 5.46 2.2 5.1 2.65 Z" fill={MUTED} />
        </Swatch>
      ),
    });
  }
  items.push({ label: "Data date", node: <Swatch w={2}><rect x={0.8} y={0} width={0.4} height={3} fill={DATA_DATE} /></Swatch> });
  if (layout.mmPerDay >= 0.8) {
    items.push({ label: "Non-working day", node: <Swatch w={3}><rect x={0} y={0} width={3} height={3} fill="#f3f4f6" stroke={SOFT} strokeWidth={0.1} /></Swatch> });
  }
  if (deadlines) {
    items.push({
      label: "Deadline (red: finishes after it)",
      node: (
        <Swatch w={5}>
          <path d="M 0.2 0.6 h 1.8 l -0.9 1.4 z" fill={DEADLINE_OK} />
          <path d="M 2.8 0.6 h 1.8 l -0.9 1.4 z" fill={CRIT} />
        </Swatch>
      ),
    });
  }
  if (contract) {
    items.push({
      label: "Contract date",
      node: <Swatch w={2}><line x1={1} x2={1} y1={0} y2={3} stroke={CONTRACT} strokeWidth={0.3} strokeDasharray="0.8 0.5" /></Swatch>,
    });
  }
  return (
    <div className="sp-legend" data-print-legend style={{ fontSize: "0.9em" }}>
      <strong style={{ color: INK }}>Legend</strong>
      {items.map((i) => (
        <span key={i.label} className="sp-legend-item">
          {i.node}
          {i.label}
        </span>
      ))}
    </div>
  );
}

function TitleBlock(p: {
  company: string;
  project: { code: string; name: string };
  viewName: string;
  describe: string;
  baseline: string;
  revision: string;
  dataDate: string;
  printed: string;
  page: PrintPage;
  pages: number;
  pagesAcross: number;
}) {
  const rows =
    p.page.rowEnd > p.page.rowStart ? `Rows ${p.page.rowStart + 1}–${p.page.rowEnd}` : "No rows";
  const dates = `${shortDay(p.page.dayStart)} – ${shortDay(p.page.dayEnd)}`;
  return (
    <div
      className="sp-title"
      data-title-block
      style={{ gridTemplateColumns: "1.3fr 2fr 2.2fr 1.6fr 1fr 1fr 0.8fr" }}
    >
      <div className="sp-tb-company">
        <span className="sp-tb-label">Company</span>
        <span className="sp-tb-value" data-tb="company">
          {p.company}
        </span>
      </div>
      <div>
        <span className="sp-tb-label">Project</span>
        <span className="sp-tb-value" data-tb="project">
          {p.project.code ? `${p.project.code} · ` : ""}
          {p.project.name}
        </span>
        <span className="sp-tb-sub">Construction programme</span>
      </div>
      <div>
        <span className="sp-tb-label">Drawing</span>
        <span className="sp-tb-value" data-tb="view">
          Programme · {p.viewName}
        </span>
        <span className="sp-tb-sub" data-tb="describe">
          {p.describe}
        </span>
      </div>
      <div>
        <span className="sp-tb-label">Baseline / revision</span>
        <span className="sp-tb-value" data-tb="baseline">
          {p.baseline}
        </span>
        <span className="sp-tb-sub" data-tb="revision">
          {p.revision ? `Revision ${p.revision}` : "Revision —"}
        </span>
      </div>
      <div>
        <span className="sp-tb-label">Data date</span>
        <span className="sp-tb-value" data-tb="data-date">
          {p.dataDate}
        </span>
        <span className="sp-tb-sub">Printed {p.printed}</span>
      </div>
      <div>
        <span className="sp-tb-label">Sheet</span>
        <span className="sp-tb-value" data-tb="sheet">
          {rows}
        </span>
        <span className="sp-tb-sub">
          {p.pagesAcross > 1 ? `${dates} · part ${p.page.across + 1} of ${p.pagesAcross}` : dates}
        </span>
      </div>
      <div className="sp-tb-page">
        <span className="sp-tb-label">Page</span>
        <span className="sp-tb-value" data-tb="page">
          {p.page.index + 1} of {p.pages}
        </span>
      </div>
    </div>
  );
}
