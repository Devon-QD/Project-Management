"use client";

/**
 * Planning studio toolbar (1.25.0): the second screen's floating, collapsible
 * controls. Zoom (presets, any px per day, fit project / phase / task), row
 * density, link views, baseline comparison, the overview strip, finding an
 * activity, and whether this window follows the schedule window.
 *
 * It only asks the Gantt to change its view: no control here changes a
 * date, a link or a calculation.
 */
import {
  ChevronDown,
  Crosshair,
  GitCompareArrows,
  GripVertical,
  Link2,
  Link2Off,
  LocateFixed,
  Map as MapIcon,
  Maximize2,
  Minimize2,
  Rows3,
  Search,
  Waypoints,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";

import { buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { formatIsoDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import styles from "@/modules/schedule/gantt.module.css";
import {
  GANTT_LINK_VIEW_MODES,
  LINK_MODE_LABEL,
  modeNeedsFocus,
  TRACE_DIRECTIONS,
  TRACE_LABEL,
  WORK_PACKAGE_LEVELS,
  type GanttLinkViewMode,
  type TraceDirection,
} from "@/modules/schedule/gantt-deps";
import type { GanttZoom } from "@/modules/schedule/gantt-model";
import {
  GANTT_DENSITY_ROW_H,
  MAX_PX_PER_DAY,
  MIN_PX_PER_DAY,
  type GanttDensity,
  type GanttDetail,
} from "@/modules/schedule/gantt-viewport";
import type { GanttLinkStyle } from "@/modules/schedule/view-settings";

/** A task the studio's search found. */
export type StudioSearchHit = {
  id: string;
  wbs: string;
  title: string;
  start: string | null;
  end: string | null;
  critical: boolean;
  summary: boolean;
};

export type StudioFit = "project" | "phase" | "task";

export type StudioBaselineOption = { id: string; name: string; created_at: string };

const HOURS_PRESET: { key: GanttZoom; label: string; short: string } = {
  key: "hours",
  label: "Hours",
  short: "H",
};

const ZOOM_PRESETS: { key: GanttZoom; label: string; short: string }[] = [
  { key: "day", label: "Day", short: "D" },
  { key: "week", label: "Week", short: "W" },
  { key: "month", label: "Month", short: "M" },
  { key: "quarter", label: "Quarter", short: "Q" },
];

const DENSITY_LABEL: Record<GanttDensity, string> = {
  comfortable: "Comfortable",
  compact: "Compact",
  dense: "Dense",
};

const DETAIL_LABEL: Record<GanttDetail, string> = {
  full: "Full detail",
  reduced: "Reduced detail (no text in bars)",
  minimal: "Overview detail (bars and links only)",
};

/** Slider position (0–1000) ↔ px per day, on a log scale. */
const LOG_MIN = Math.log(MIN_PX_PER_DAY);
const LOG_SPAN = Math.log(MAX_PX_PER_DAY) - LOG_MIN;
export function pxToSlider(px: number) {
  return Math.round(((Math.log(px) - LOG_MIN) / LOG_SPAN) * 1000);
}
export function sliderToPx(v: number) {
  return Math.exp(LOG_MIN + (Math.min(1000, Math.max(0, v)) / 1000) * LOG_SPAN);
}

/** "34 px/day", "1.6 px/day", "0.12 px/day". */
function pxWords(px: number) {
  const n = px >= 10 ? Math.round(px) : px >= 1 ? Math.round(px * 10) / 10 : Math.round(px * 100) / 100;
  return `${n} px/day`;
}

type Props = {
  zoom: GanttZoom;
  /** Offer the Hours scale (part-day scheduling or tasks with times). */
  hoursZoom?: boolean;
  px: number;
  /** A px per day the presets don't name (slider, fit, wheel). */
  custom: boolean;
  onZoomPreset: (z: GanttZoom) => void;
  onZoomBy: (factor: number) => void;
  onZoomPx: (px: number) => void;
  onFit: (kind: StudioFit) => void;
  canFitPhase: boolean;
  canFitTask: boolean;
  onToday: () => void;
  density: GanttDensity;
  onDensity: (d: GanttDensity) => void;
  detail: GanttDetail;
  showDeps: boolean;
  onShowDeps: (on: boolean) => void;
  linkMode: GanttLinkViewMode;
  onLinkMode: (m: GanttLinkViewMode) => void;
  trace: TraceDirection;
  onTrace: (d: TraceDirection) => void;
  linkStyle: GanttLinkStyle;
  onLinkStyle: (s: GanttLinkStyle) => void;
  packageLevel: number;
  onPackageLevel: (l: number) => void;
  showCritical: boolean;
  onShowCritical: (on: boolean) => void;
  showBaseline: boolean;
  onShowBaseline: (on: boolean) => void;
  baselines: readonly StudioBaselineOption[];
  baselinePick: string;
  onBaselinePick: (id: string) => void;
  /** Tasks finishing later than the baseline compared against. */
  slipped: number;
  onNextSlip: () => void;
  minimapOpen: boolean;
  onMinimap: (on: boolean) => void;
  followMain: boolean;
  onFollowMain: (on: boolean) => void;
  /** The schedule window is open and talking to this one. */
  linked: boolean;
  /** Waiting for the first schedule data. */
  awaiting: boolean;
  search: (q: string) => StudioSearchHit[];
  onPick: (hit: StudioSearchHit) => void;
  /** Bumped to put the cursor in the search box ("/"). */
  searchFocusKey: number;
  /** Space the timeline header takes at the top (the bar floats below it). */
  topOffset: number;
};

type Pos = { x: number; y: number };
const POS_KEY = "pm-tu:gantt-studio";

function readStudioPrefs(): { pos: Pos | null; collapsed: boolean } {
  try {
    const raw = window.localStorage.getItem(POS_KEY);
    if (!raw) return { pos: null, collapsed: false };
    const p = JSON.parse(raw) as { pos?: Pos | null; collapsed?: boolean };
    const pos =
      p.pos && Number.isFinite(p.pos.x) && Number.isFinite(p.pos.y) ? { x: p.pos.x, y: p.pos.y } : null;
    return { pos, collapsed: p.collapsed === true };
  } catch {
    return { pos: null, collapsed: false };
  }
}

function writeStudioPrefs(v: { pos: Pos | null; collapsed: boolean }) {
  try {
    window.localStorage.setItem(POS_KEY, JSON.stringify(v));
  } catch {
    /* private window: the bar just opens where it always does */
  }
}

function Seg({
  on,
  onClick,
  title,
  children,
  testId,
  disabled,
}: {
  on: boolean;
  onClick: () => void;
  title: string;
  children: ReactNode;
  testId?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={on}
      disabled={disabled}
      onClick={onClick}
      data-testid={testId}
      className={cn(
        "h-7 min-w-7 px-1.5 text-[11px] font-semibold transition-colors disabled:opacity-40",
        on ? "bg-primary text-primary-foreground" : "hover:bg-muted text-foreground"
      )}
    >
      {children}
    </button>
  );
}

function IconBtn({
  title,
  onClick,
  children,
  testId,
  disabled,
  pressed,
}: {
  title: string;
  onClick: () => void;
  children: ReactNode;
  testId?: string;
  disabled?: boolean;
  pressed?: boolean;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      data-testid={testId}
      className={cn(
        buttonVariants({ variant: pressed ? "secondary" : "ghost", size: "icon-sm" }),
        "rounded-sm",
        pressed && "ring-primary/40 ring-1"
      )}
    >
      {children}
    </button>
  );
}

function Divider() {
  return <span aria-hidden className="bg-border mx-1 h-5 w-px shrink-0" />;
}

function StudioSearch({
  search,
  onPick,
  focusKey,
}: {
  search: Props["search"];
  onPick: Props["onPick"];
  focusKey: number;
}) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const deferred = useDeferredValue(q);
  const hits = useMemo(() => (deferred.trim() ? search(deferred.trim()) : []), [deferred, search]);
  useEffect(() => {
    if (focusKey === 0) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [focusKey]);
  useEffect(() => setActive(0), [deferred]);

  function pick(hit: StudioSearchHit | undefined) {
    if (!hit) return;
    onPick(hit);
    setOpen(false);
  }

  return (
    <div className="relative">
      <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2" aria-hidden />
      <input
        ref={inputRef}
        type="search"
        value={q}
        placeholder="Find activity (WBS or name)  /"
        aria-label="Find an activity by WBS or name"
        role="combobox"
        aria-expanded={open && hits.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && hits[active] ? `${listId}-${active}` : undefined}
        data-testid="gantt-studio-search"
        className="border-input bg-field focus-visible:border-ring focus-visible:ring-ring/50 h-7 w-56 rounded-sm border pr-2 pl-7 text-xs outline-none focus-visible:ring-2"
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 120)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((a) => Math.min(hits.length - 1, a + 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => Math.max(0, a - 1));
          } else if (e.key === "Enter") {
            e.preventDefault();
            pick(hits[active]);
          } else if (e.key === "Escape") {
            setOpen(false);
            inputRef.current?.blur();
          }
        }}
      />
      {open && deferred.trim() ? (
        <ul
          id={listId}
          role="listbox"
          className="bg-popover text-popover-foreground absolute top-full left-0 z-50 mt-1 max-h-80 w-96 overflow-auto rounded-sm border py-1 text-xs shadow-lg"
          data-testid="gantt-studio-results"
        >
          {hits.length === 0 ? (
            <li className="text-muted-foreground px-3 py-2">No activity matches “{deferred.trim()}”.</li>
          ) : (
            hits.map((h, i) => (
              <li
                key={h.id}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                data-testid="gantt-studio-result"
                data-task-id={h.id}
                className={cn(
                  "flex cursor-pointer items-baseline gap-2 px-3 py-1.5",
                  i === active ? "bg-muted" : "hover:bg-muted/60"
                )}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActive(i)}
                onClick={() => pick(h)}
              >
                <span className="text-muted-foreground w-14 shrink-0 truncate font-mono text-[10px] tabular-nums">
                  {h.wbs}
                </span>
                <span className={cn("min-w-0 flex-1 truncate", h.summary && "font-semibold")}>
                  {h.title}
                  {h.critical ? <span className="text-health-delayed ml-1">★</span> : null}
                </span>
                <span className="text-muted-foreground shrink-0 text-[10px] tabular-nums">
                  {h.start ? formatIsoDate(h.start) : "—"}
                </span>
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * The floating bar. Drag it by its grip; collapse it to a small button.
 * Where it sits and whether it is folded are kept per browser.
 */
export const GanttStudio = memo(function GanttStudio(props: Props) {
  const [prefs, setPrefs] = useState<{ pos: Pos | null; collapsed: boolean }>({ pos: null, collapsed: false });
  const [ready, setReady] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ dx: number; dy: number } | null>(null);
  useEffect(() => {
    setPrefs(readStudioPrefs());
    setReady(true);
  }, []);
  const save = useCallback((next: { pos: Pos | null; collapsed: boolean }) => {
    setPrefs(next);
    writeStudioPrefs(next);
  }, []);

  const clampPos = useCallback((p: Pos): Pos => {
    const panel = panelRef.current;
    const parent = panel?.offsetParent as HTMLElement | null;
    if (!panel || !parent) return p;
    const maxX = Math.max(0, parent.clientWidth - panel.offsetWidth - 4);
    const maxY = Math.max(0, parent.clientHeight - panel.offsetHeight - 4);
    return { x: Math.min(maxX, Math.max(4, p.x)), y: Math.min(maxY, Math.max(4, p.y)) };
  }, []);

  function onGripDown(e: ReactPointerEvent<HTMLButtonElement>) {
    if (e.button !== 0) return;
    const panel = panelRef.current;
    if (!panel) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { dx: e.clientX - panel.offsetLeft, dy: e.clientY - panel.offsetTop };
  }
  function onGripMove(e: ReactPointerEvent<HTMLButtonElement>) {
    const d = dragRef.current;
    if (!d) return;
    setPrefs((p) => ({ ...p, pos: clampPos({ x: e.clientX - d.dx, y: e.clientY - d.dy }) }));
  }
  function onGripUp(e: ReactPointerEvent<HTMLButtonElement>) {
    if (!dragRef.current) return;
    dragRef.current = null;
    e.currentTarget.releasePointerCapture(e.pointerId);
    setPrefs((p) => {
      writeStudioPrefs(p);
      return p;
    });
  }

  const {
    zoom,
    hoursZoom = false,
    px,
    custom,
    onZoomPreset,
    onZoomBy,
    onZoomPx,
    onFit,
    canFitPhase,
    canFitTask,
    onToday,
    density,
    onDensity,
    detail,
    showDeps,
    onShowDeps,
    linkMode,
    onLinkMode,
    trace,
    onTrace,
    linkStyle,
    onLinkStyle,
    packageLevel,
    onPackageLevel,
    showCritical,
    onShowCritical,
    showBaseline,
    onShowBaseline,
    baselines,
    baselinePick,
    onBaselinePick,
    slipped,
    onNextSlip,
    minimapOpen,
    onMinimap,
    followMain,
    onFollowMain,
    linked,
    awaiting,
    search,
    onPick,
    searchFocusKey,
    topOffset,
  } = props;

  const place = prefs.pos
    ? { left: prefs.pos.x, top: prefs.pos.y }
    : { right: 16, top: topOffset + 8 };

  if (prefs.collapsed) {
    return (
      <div
        ref={panelRef}
        className={cn("absolute z-[45] flex items-center gap-1 rounded-sm border p-1", styles.studioPanel)}
        style={{ ...place, visibility: ready ? undefined : "hidden" }}
        data-testid="gantt-studio"
        data-studio-collapsed="true"
      >
        <button
          type="button"
          className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "rounded-sm text-xs font-semibold")}
          onClick={() => save({ ...prefs, collapsed: false })}
          aria-expanded={false}
          data-testid="gantt-studio-toggle"
          title="Show the planning tools"
        >
          <Maximize2 className="size-3.5" aria-hidden />
          Planning tools
        </button>
        <span
          className={cn("size-2 rounded-full", linked ? "bg-health-on-track" : "bg-muted-foreground/50")}
          title={linked ? "Following the schedule window" : "Schedule window not open"}
          aria-hidden
        />
      </div>
    );
  }

  const presetOn = (z: GanttZoom) => !custom && zoom === z;

  return (
    <div
      ref={panelRef}
      role="toolbar"
      aria-label="Planning tools"
      className={cn(
        "absolute z-[45] flex max-w-[calc(100%-2rem)] flex-wrap items-center gap-1 rounded-sm border p-1 text-xs",
        styles.studioPanel
      )}
      style={{ ...place, visibility: ready ? undefined : "hidden" }}
      data-testid="gantt-studio"
      data-studio-collapsed="false"
      data-studio-px={Math.round(px * 100) / 100}
      data-studio-density={density}
      data-studio-detail={detail}
    >
      <button
        type="button"
        className="text-muted-foreground hover:text-foreground flex h-7 w-4 cursor-grab touch-none items-center justify-center active:cursor-grabbing"
        title="Drag to move the planning tools (double-click to put them back)"
        aria-label="Move the planning tools"
        onPointerDown={onGripDown}
        onPointerMove={onGripMove}
        onPointerUp={onGripUp}
        onDoubleClick={() => save({ ...prefs, pos: null })}
        data-testid="gantt-studio-grip"
      >
        <GripVertical className="size-3.5" aria-hidden />
      </button>

      <StudioSearch search={search} onPick={onPick} focusKey={searchFocusKey} />

      <Divider />

      {/* Time axis */}
      <IconBtn title="Zoom out (−)" onClick={() => onZoomBy(1 / 1.5)} testId="gantt-studio-zoom-out">
        <ZoomOut className="size-3.5" aria-hidden />
      </IconBtn>
      <input
        type="range"
        min={0}
        max={1000}
        step={1}
        value={pxToSlider(px)}
        aria-label="Time scale"
        aria-valuetext={pxWords(px)}
        title={pxWords(px)}
        onChange={(e) => onZoomPx(sliderToPx(Number(e.target.value)))}
        className="accent-primary h-1 w-24 cursor-pointer"
        data-testid="gantt-studio-zoom"
      />
      <IconBtn title="Zoom in (+)" onClick={() => onZoomBy(1.5)} testId="gantt-studio-zoom-in">
        <ZoomIn className="size-3.5" aria-hidden />
      </IconBtn>
      <div className="flex overflow-hidden rounded-sm border" role="group" aria-label="Zoom presets">
        {(hoursZoom ? [HOURS_PRESET, ...ZOOM_PRESETS] : ZOOM_PRESETS).map((z) => (
          <Seg
            key={z.key}
            on={presetOn(z.key)}
            title={`${z.label} scale`}
            onClick={() => onZoomPreset(z.key)}
            testId={`gantt-studio-zoom-${z.key}`}
          >
            {z.short}
          </Seg>
        ))}
      </div>

      <Divider />

      {/* Fit */}
      <div className="flex overflow-hidden rounded-sm border" role="group" aria-label="Fit">
        <Seg on={false} title="Fit the whole project (0)" onClick={() => onFit("project")} testId="gantt-studio-fit-project">
          <span className="flex items-center gap-1">
            <Maximize2 className="size-3" aria-hidden />
            Project
          </span>
        </Seg>
        <Seg
          on={false}
          title={canFitPhase ? "Fit the selected task's phase" : "Select a task to fit its phase"}
          onClick={() => onFit("phase")}
          disabled={!canFitPhase}
          testId="gantt-studio-fit-phase"
        >
          Phase
        </Seg>
        <Seg
          on={false}
          title={canFitTask ? "Fit the selected task (F)" : "Select a task to fit it"}
          onClick={() => onFit("task")}
          disabled={!canFitTask}
          testId="gantt-studio-fit-task"
        >
          <span className="flex items-center gap-1">
            <Crosshair className="size-3" aria-hidden />
            Task
          </span>
        </Seg>
      </div>
      <IconBtn title="Go to today (T)" onClick={onToday} testId="gantt-studio-today">
        <LocateFixed className="size-3.5" aria-hidden />
      </IconBtn>

      <Divider />

      {/* Rows */}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "rounded-sm px-1.5 text-xs")}
              title={`Row density: ${DENSITY_LABEL[density]} · ${DETAIL_LABEL[detail]}`}
              data-testid="gantt-studio-density"
            />
          }
        >
          <Rows3 className="size-3.5" aria-hidden />
          {DENSITY_LABEL[density]}
          <ChevronDown className="size-3" aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-48 rounded-sm">
          <DropdownMenuLabel className="text-[11px] font-normal">Row density</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={density}
            onValueChange={(v) => {
              if (v === "comfortable" || v === "compact" || v === "dense") onDensity(v);
            }}
          >
            {(Object.keys(DENSITY_LABEL) as GanttDensity[]).map((d) => (
              <DropdownMenuRadioItem
                key={d}
                value={d}
                className="rounded-sm"
                data-testid={`gantt-studio-density-${d}`}
              >
                {DENSITY_LABEL[d]}
                <span className="text-muted-foreground ml-auto pl-3 text-[10px]">{GANTT_DENSITY_ROW_H[d]} px</span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <p className="text-muted-foreground px-2 py-1 text-[11px]">
            {DETAIL_LABEL[detail]}. Dates and links are the same at every detail level.
          </p>
        </DropdownMenuContent>
      </DropdownMenu>

      {/* Links */}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "rounded-sm px-1.5 text-xs")}
              title={showDeps ? `Links: ${LINK_MODE_LABEL[linkMode]}` : "Links hidden"}
              data-testid="gantt-studio-links"
            />
          }
        >
          <Waypoints className="size-3.5" aria-hidden />
          {showDeps ? (linkMode === "all" ? "All links" : LINK_MODE_LABEL[linkMode].replace("Selected task: ", "")) : "No links"}
          <ChevronDown className="size-3" aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-64 rounded-sm">
          <DropdownMenuCheckboxItem
            className="rounded-sm"
            checked={showDeps}
            onCheckedChange={(v) => onShowDeps(Boolean(v))}
            data-testid="gantt-studio-links-on"
          >
            Dependency arrows
          </DropdownMenuCheckboxItem>
          <DropdownMenuRadioGroup
            value={linkMode}
            onValueChange={(v) => {
              const next = GANTT_LINK_VIEW_MODES.find((m) => m === v);
              if (next) onLinkMode(next);
            }}
          >
            {GANTT_LINK_VIEW_MODES.map((m) => (
              <DropdownMenuRadioItem
                key={m}
                value={m}
                className="rounded-sm pl-5"
                disabled={!showDeps}
                data-testid={`gantt-studio-links-${m}`}
              >
                {LINK_MODE_LABEL[m]}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          {showDeps && (modeNeedsFocus(linkMode) || linkMode === "all") ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-[11px] font-normal">Trace from the selected task</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={trace}
                onValueChange={(v) => {
                  const next = TRACE_DIRECTIONS.find((d) => d === v);
                  if (next) onTrace(next);
                }}
              >
                {TRACE_DIRECTIONS.map((d) => (
                  <DropdownMenuRadioItem
                    key={d}
                    value={d}
                    className="rounded-sm pl-5 text-xs"
                    data-testid={`gantt-studio-trace-${d}`}
                  >
                    {TRACE_LABEL[d]}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </>
          ) : null}
          {showDeps && linkMode === "cross" ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-[11px] font-normal">Work package = outline level</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={String(packageLevel)}
                onValueChange={(v) => onPackageLevel(Math.min(3, Math.max(1, Number(v) || 1)))}
              >
                {WORK_PACKAGE_LEVELS.map((l) => (
                  <DropdownMenuRadioItem key={l} value={String(l)} className="rounded-sm pl-5 text-xs">
                    Level {l}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuCheckboxItem
            className="rounded-sm"
            checked={linkStyle === "clean"}
            disabled={!showDeps}
            onCheckedChange={(v) => onLinkStyle(v ? "clean" : "standard")}
            data-testid="gantt-studio-links-clean"
          >
            Clean links (presenting)
          </DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem
            className="rounded-sm"
            checked={showCritical}
            onCheckedChange={(v) => onShowCritical(Boolean(v))}
            data-testid="gantt-studio-critical"
          >
            Critical path
          </DropdownMenuCheckboxItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {/* Baseline */}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "rounded-sm px-1.5 text-xs")}
              title="Baseline comparison"
              data-testid="gantt-studio-baseline"
            />
          }
        >
          <GitCompareArrows className="size-3.5" aria-hidden />
          {showBaseline ? (
            <>
              Baseline
              {slipped ? (
                <span className="text-destructive font-bold tabular-nums" data-testid="gantt-studio-slipped">
                  {slipped} late
                </span>
              ) : null}
            </>
          ) : (
            "No baseline"
          )}
          <ChevronDown className="size-3" aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-64 rounded-sm">
          <DropdownMenuCheckboxItem
            className="rounded-sm"
            checked={showBaseline}
            onCheckedChange={(v) => onShowBaseline(Boolean(v))}
            data-testid="gantt-studio-baseline-on"
          >
            Show baseline bars
          </DropdownMenuCheckboxItem>
          <DropdownMenuSeparator />
          <DropdownMenuLabel className="text-[11px] font-normal">Compare against</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={baselinePick} onValueChange={(v) => onBaselinePick(String(v))}>
            <DropdownMenuRadioItem
              value="auto"
              className="rounded-sm pl-5 text-xs"
              disabled={!showBaseline}
              data-testid="gantt-studio-baseline-auto"
            >
              Each task&apos;s first-set dates (latest saved fills gaps)
            </DropdownMenuRadioItem>
            {[...baselines].reverse().map((b) => (
              <DropdownMenuRadioItem
                key={b.id}
                value={b.id}
                className="rounded-sm pl-5 text-xs"
                disabled={!showBaseline}
                data-testid={`gantt-studio-baseline-${b.id}`}
              >
                <span className="min-w-0 flex-1 truncate">{b.name}</span>
                <span className="text-muted-foreground pl-2 text-[10px] tabular-nums">
                  {formatIsoDate(b.created_at.slice(0, 10))}
                </span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="rounded-sm text-xs"
            disabled={!showBaseline || slipped === 0}
            onClick={onNextSlip}
            data-testid="gantt-studio-next-slip"
          >
            {slipped
              ? `Go to the next late task (${slipped} finish after the baseline)`
              : "No task finishes after the baseline"}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Divider />

      <IconBtn
        title={minimapOpen ? "Hide the programme overview" : "Show the programme overview"}
        onClick={() => onMinimap(!minimapOpen)}
        pressed={minimapOpen}
        testId="gantt-studio-minimap"
      >
        <MapIcon className="size-3.5" aria-hidden />
      </IconBtn>
      <IconBtn
        title={
          followMain
            ? "Following the schedule window's selection (click to stop)"
            : "Not following the schedule window (click to follow)"
        }
        onClick={() => onFollowMain(!followMain)}
        pressed={followMain}
        testId="gantt-studio-follow"
      >
        {followMain ? <Link2 className="size-3.5" aria-hidden /> : <Link2Off className="size-3.5" aria-hidden />}
      </IconBtn>
      <span
        className="text-muted-foreground flex items-center gap-1 px-1 text-[10px] whitespace-nowrap"
        data-testid="gantt-studio-sync"
        data-sync={awaiting ? "loading" : linked ? "linked" : "alone"}
        title={
          awaiting
            ? "Loading the schedule"
            : linked
              ? "The schedule window is open: changes and selection are shared"
              : "The schedule window is closed: this window fetches its own updates"
        }
      >
        <span
          aria-hidden
          className={cn(
            "size-2 rounded-full",
            awaiting ? "bg-health-at-risk" : linked ? "bg-health-on-track" : "bg-muted-foreground/50"
          )}
        />
        {awaiting ? "Loading" : linked ? "Synced" : "Standalone"}
      </span>
      <IconBtn
        title="Fold the planning tools"
        onClick={() => save({ ...prefs, collapsed: true })}
        testId="gantt-studio-toggle"
      >
        <Minimize2 className="size-3.5" aria-hidden />
      </IconBtn>
    </div>
  );
});
