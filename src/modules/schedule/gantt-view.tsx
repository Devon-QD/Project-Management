"use client";

import { ChangedDot } from "@/modules/notifications/changed-dot";
import Link from "next/link";
import dynamic from "next/dynamic";
import { CalendarSync, ChevronDown, ListFilter, Monitor, Pin, Plus, TableProperties, TriangleAlert } from "lucide-react";
import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent as ReactClipboardEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type Dispatch,
  type SetStateAction,
} from "react";
import { flushSync } from "react-dom";

import { ConflictDialog, isConflictResult } from "@/components/live/conflict-dialog";
import { LIVE_EVENT_NAME } from "@/components/live/use-live-refresh";
import {
  ProgressFill,
  type ProgressFillTone,
} from "@/components/progress-fill";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { usePendingAction } from "@/hooks/use-pending-action";
import { cpmTaskDuration, type CpmResult } from "@/lib/schedule/cpm";
import { barFractions, formatDuration, hasTimes, withTime } from "@/lib/schedule/part-day";
import { elapsedHoursOf, formatElapsedDuration } from "@/lib/schedule/elapsed";
import {
  deadlineOf,
  deadlineStatus,
  type ResolvedDeadline,
} from "@/lib/schedule/deadline";
import { loadCellCount, loadResourceName, type OverallocResult } from "@/lib/schedule/overallocation";
import { unpackOverallocation, type OverallocWire } from "@/lib/schedule/overallocation-pack";
import { liveEventConcernsGantt } from "@/lib/live/relevance";
import type { LiveEvent } from "@/lib/live/types";
import {
  pauseLabel,
  segmentDayTest,
  segmentGaps,
  segmentWorkDays,
  type TaskSegment,
} from "@/lib/schedule/segments";
import { hasWorkingTimes } from "@/lib/schedule/working-time";
import type { WorkCalendar } from "@/lib/working-days";
import {
  effectiveScheduleMode,
  SCHEDULE_MODE_HINT,
  SCHEDULE_MODE_LABEL,
  type LinkFix,
} from "@/lib/schedule/auto-schedule";
import { roleHasPermission } from "@/lib/permissions/matrix";
import { cn } from "@/lib/utils";
import { respectLinksAction, scheduleModeStateAction } from "@/modules/schedule/auto-actions";
import {
  getGanttAction,
  rescheduleTaskAction,
  resizeTaskDatesAction,
} from "@/modules/schedule/actions";
import { getMasterGanttAction } from "@/modules/schedule/master-actions";
import {
  editTaskSegmentsAction,
  type SegmentOp,
} from "@/modules/schedule/segment-actions";
import {
  GANTT_SPLIT_DEFAULT,
  clampGanttSplit,
  readGanttSplit,
  splitFromPointer,
  writeGanttSplit,
} from "@/modules/schedule/gantt-split";
import {
  byeMessage,
  collapseIdsEqual,
  collapseMessage,
  fetchingMessage,
  freshMessage,
  sameScheduleData,
  showsSnapshot,
  helloMessage,
  heldGanttPopout,
  openGanttChannel,
  openGanttPopout,
  parseGanttSync,
  presenceMessage,
  publishGanttDocked,
  snapshotMessage,
  subscribeGanttDocked,
  ganttOriginId,
  selectMessage,
  wantMessage,
  type GanttPopoutKind,
  type GanttSnapshot,
} from "@/modules/schedule/gantt-sync";
import type { Baseline } from "@/modules/schedule/baselines";
import type { SuccessorShiftPreview } from "@/modules/tasks/actions";
import { isAtRisk } from "@/modules/tasks/at-risk";
import { AtRiskBadge } from "@/modules/tasks/at-risk-badge";
import { SuccessorShiftPrompt } from "@/modules/tasks/dependency-ui";
import {
  ENTRY_COLS,
  ENTRY_COL_LABEL,
  EntryHeader,
  EntryNewRow,
  EntryRow,
  createEntryStore,
  type EntryCol,
  type EntryCommit,
  type EntryRowData,
} from "@/modules/schedule/gantt-entry-grid";
import { applyGridEditsAction, type GridEditResult, type GridOp } from "@/modules/schedule/grid-actions";
import { progressLinePoints, type ProgressLineRow } from "@/modules/schedule/gantt-progress-line";
import { UpdateProjectDialog, type UpdateProjectApplied } from "@/modules/schedule/update-project-dialog";
import { type RecentBaseline, withRecentBaselines } from "@/modules/schedule/recent-baselines";
import { SaveBaselineDialog } from "@/modules/schedule/save-baseline-dialog";
import { formatPredecessorsCell, parsePasteBlock } from "@/modules/schedule/grid-entry";
import {
  PRIORITY_LABEL,
  STATUS_LABEL,
  ZOOM_DAY_PX,
  barTone,
  baselineDatesMoved,
  buildGanttRows,
  buildScale,
  dayToIso,
  defaultCollapsedParentIds,
  formatDay,
  initials,
  isoToDay,
  masterProjectGroupId,
  nonWorkingDays,
  offShiftBands,
  parentIds,
  spanStats,
  timelineRange,
  type BarTone,
  type GanttPhase,
  type GanttRow,
  type GanttZoom,
  type Span,
} from "@/modules/schedule/gantt-model";
import {
  LOOKAHEAD_DAYS,
  filterLookaheadTasks,
  lookaheadSpan,
} from "@/modules/schedule/lookahead";
import {
  GANTT_DEFAULT_VIEWPORT,
  GANTT_DEFAULT_VIEWPORT_W,
  horizontalWindow,
  inHorizontalWindow,
  scrollTopForIndex,
} from "@/modules/schedule/gantt-virtual";
import {
  GANTT_DENSITY_ROW_H,
  anchoredScrollLeft,
  barMetrics,
  bucketedRowWindow,
  clampPxPerDay,
  fitPxPerDay,
  ganttDetail,
  inPxWindow,
  isGanttDensity,
  pxWindowFor,
  scaleZoomForPx,
  scrollLeftFor,
  type GanttDensity,
  type PxWindow,
  type RowWindow,
} from "@/modules/schedule/gantt-viewport";
import {
  GANTT_LINK_VIEW_MODES,
  LINK_MODE_LABEL,
  TRACE_DIRECTIONS,
  TRACE_LABEL,
  WORK_PACKAGE_LEVELS,
  hitTestLinks,
  isCrossPackage,
  type ElapsedLag,
  lagWords,
  linkElapsed,
  litChain,
  linkInMode,
  linkXExtent,
  modeNeedsFocus,
  relationshipSentence,
  workPackageResolver,
  LINK_TYPE_NAME,
  type GanttLinkEdge,
  type TraceDirection,
} from "@/modules/schedule/gantt-deps";
import {
  createGanttHoverStore,
  useGanttHover,
  useHoveredLinkKey,
  useHoveredTaskId,
  type GanttHover,
  type GanttHoverStore,
  type GanttHoverTarget,
} from "@/modules/schedule/gantt-hover-store";
import {
  GanttTimelineBackdrop,
  GanttTimelineHeader,
  type ChromeMilestone,
} from "@/modules/schedule/gantt-timeline-chrome";
import { countGantt } from "@/modules/schedule/gantt-perf";
import { sameData } from "@/lib/same-data";
import { GanttStudio, type StudioFit, type StudioSearchHit } from "@/modules/schedule/gantt-studio";
import { GanttMinimap, type MinimapBar } from "@/modules/schedule/gantt-minimap";
import { ResourceLoadStrip } from "@/modules/schedule/overalloc-heatmap";
import { ProjectToolbar } from "@/components/layout/project-toolbar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScheduleToolsMenu, ToolItem } from "@/modules/schedule/schedule-tools";
import { NewTaskForm } from "@/modules/tasks/new-task-form";
import { plannedPctAt } from "@/lib/schedule/progress";
import { ScheduleHelp } from "@/modules/schedule/schedule-help";
import { UsageGrid } from "@/modules/schedule/usage-grid";
import {
  FILTER_CHIPS,
  filterLabel,
  keepWithAncestors,
  isMissedDeadlineRow,
  rowMatches,
  scheduleStats,
  timeLeftLabel,
  type QuickFilter,
} from "@/modules/schedule/gantt-filters";
import {
  RESOURCES_CHANGED_EVENT,
  WHATIF_REFRESH_EVENT,
  WHATIF_SHOW_EVENT,
} from "@/modules/schedule/resource-events";
import {
  GANTT_FILTER_EVENT,
  type GanttFilterDetail,
} from "@/modules/schedule/resources-drawer";
import { WhatIfPanel } from "@/modules/schedule/what-if-panel";
import {
  DEFAULT_GANTT_COLUMNS,
  GANTT_COLUMNS,
  GANTT_COLUMN_LABEL,
  defaultViewSettings,
  normalizeColumns,
  parseViewSettings,
  tableColumnsLayout,
  windowedRange,
  type GanttColumn,
  type GanttDateWindow,
  NO_FIELD_FILTER,
  passesFieldFilter,
  type GanttFilterSpec,
  type GanttGroup,
  type GanttLinkMode,
  type GanttLinkStyle,
  type GanttSort,
  type GanttViewSettings,
} from "@/modules/schedule/view-settings";
import { scopeOf, type CustomFieldDef } from "@/lib/formula/fields";
import { INDICATOR_ICONS, type WireValue } from "@/lib/formula/indicators";
import { ganttBuiltinFieldsAction, taskFieldValuesAction } from "@/modules/custom-fields/actions";
import { BUILTIN_DEFS, builtinKeysIn, isBuiltinKey } from "@/modules/schedule/builtin-fields";
import { groupRows, groupTotal, type FieldGroup } from "@/modules/schedule/gantt-groups";
import type { GanttFields, TaskFieldValues } from "@/modules/custom-fields/compute";
import {
  compareSortValues,
  fieldCellView,
  fieldFilterMatches,
  fieldSortValue,
} from "@/modules/custom-fields/display";
import { FieldCell, IndicatorIcon as IndicatorIconGlyphBase } from "@/modules/custom-fields/indicator-icon";
import { filterSpecLabel, GanttFieldControls } from "@/modules/custom-fields/gantt-field-controls";
import {
  GanttDateWindowButton,
  GanttViewsMenu,
} from "@/modules/schedule/views-menu";
import { reportViewSettings } from "@/modules/schedule/report-presets";
import {
  fieldExportValue,
  ganttExportFile,
  ganttExportName,
  ganttExportTable,
  type ExportCell,
  type GanttExportLine,
} from "@/modules/schedule/gantt-table-export";
import {
  ensureWhatIfAction,
  getWhatIfAction,
  setWhatIfDateAction,
} from "@/modules/schedule/scenario-actions";
import type { ScenarioOverlay } from "@/modules/schedule/scenario-store";
import styles from "@/modules/schedule/gantt.module.css";
import {
  GanttLinkLayer,
  LINK_BUNDLE_MIN,
  type GanttLinkShape,
} from "@/modules/schedule/gantt-link-layer";
import {
  buildLinkGraph,
  linkGeometry,
  linkLabel,
  type BarBox,
  type LinkGraph,
} from "@/modules/schedule/gantt-links";
import {
  InterfaceLinksPanel,
  type InterfacePickerProject,
} from "@/modules/schedule/interface-links-panel";
import type {
  CpmOverlay,
  InterfaceLinkView,
} from "@/modules/schedule/interface-links";
import {
  dependencyList,
  formatLink,
  linkLag,
  linkLagHours,
  linkType,
} from "@/modules/tasks/dependencies";
import { DueBadge } from "@/modules/tasks/due-badge";
import { dueInfo } from "@/modules/tasks/overdue";
import { TaskDrawer } from "@/modules/tasks/task-drawer-lazy";
import { RecurringMark } from "@/modules/schedule/recurring-mark";
import {
  TaskUndoControls,
  TaskUndoProvider,
  applyTaskUndoResult,
  useRecordTaskUndo,
} from "@/modules/tasks/task-undo";
import type { DependencyType, Task, TaskPriority } from "@/modules/tasks/store";
import { StatusChip } from "@/components/status-chip";
import { statusLabel } from "@/lib/status-label";

/** Loaded when first opened: most visits never make a recurring task. */
const NewRecurringTaskDialog = dynamic(
  () => import("@/modules/schedule/new-recurring-task-dialog").then((m) => m.NewRecurringTaskDialog),
  { ssr: false, loading: () => null }
);

/** Loaded when first opened: Switch to automatic (preview on the what-if overlay). */
const SwitchAutoDialog = dynamic(
  () => import("@/modules/schedule/switch-auto-dialog").then((m) => m.SwitchAutoDialog),
  { ssr: false, loading: () => null }
);

/** Loaded when first opened: Check schedule (the 14-point check, 1.50.0). */
const ScheduleCheckDialog = dynamic(
  () => import("@/modules/schedule/quality/schedule-check-dialog").then((m) => m.ScheduleCheckDialog),
  { ssr: false, loading: () => null }
);

/** Loaded when first opened: Recover the finish (overtime on the critical path). */
const RecoverFinishDialog = dynamic(
  () => import("@/modules/schedule/recover-finish-dialog").then((m) => m.RecoverFinishDialog),
  { ssr: false, loading: () => null }
);

export type GanttPackage = {
  id: string;
  title: string;
  method: string;
  status: string;
  task_id: string | null;
  phases: GanttPhase[];
};

export type GanttContractMilestone = {
  id: string;
  label: string;
  date: string;
};

export type GanttViewVariant =
  | "schedule"
  | "popout"
  | "master"
  | "master-popout";
export type GanttHorizon = "full" | "lookahead";

export type GanttMemberGroup = {
  projectId: string;
  code: string;
  name: string;
  status?: string;
  packages: GanttPackage[];
};

function IndicatorIconGlyph({ icon }: { icon: string }) {
  return INDICATOR_ICON_SET.has(icon) ? (
    <IndicatorIconGlyphBase icon={icon as (typeof INDICATOR_ICONS)[number]} size={12} />
  ) : null;
}
const INDICATOR_ICON_SET = new Set<string>(INDICATOR_ICONS);

type Props = {
  projectId: string;
  initialTasks: Task[];
  initialCpm: CpmResult[];
  /** Task id → contract deadline date, for contract-generated tasks (getGanttAction). */
  initialContractDeadlines?: Record<string, string>;
  initialBaselines: Baseline[];
  contractMilestones?: GanttContractMilestone[];
  canEdit: boolean;
  role: string;
  actorId: string;
  /** Server "today" (YYYY-MM-DD) so SSR and client agree. */
  today: string;
  packages: GanttPackage[];
  /** Imported project calendar; omitted = TT Mon–Fri. */
  workCalendar?: WorkCalendar | null;
  /** From roadmap “Gantt · Quarter” or ?zoom=quarter. */
  initialZoom?: GanttZoom;
  initialOverallocation?: OverallocWire;
  /** Flagged task id → why ("status pulse", "late delivery"); from getGanttAction. */
  initialAtRiskReasons?: Record<string, string>;
  /** Split tasks' pieces by task id (getGanttAction). */
  initialSegments?: Record<string, TaskSegment[]>;
  /** `popout` / `master-popout` = chart-only second-screen window. `master` = read-only multi-project. */
  variant?: GanttViewVariant;
  /** Member projects when `variant` is `master` or `master-popout`. */
  groups?: GanttMemberGroup[];
  /** Cross-project FS/SS/FF/SF links on a master. */
  initialInterfaceLinks?: InterfaceLinkView[];
  initialCpmOverlay?: CpmOverlay[];
  interfacePicker?: InterfacePickerProject[];
  canManageLinks?: boolean;
  /** Custom task fields and their values (getGanttAction); none on a master. */
  initialFields?: GanttFields | null;
  /** Links a task's dates break, with Respect links' dates (getGanttAction). */
  initialLinkWarnings?: Record<string, LinkFix>;
  /** The project's "new tasks are" setting (getGanttAction). */
  initialDefaultScheduleMode?: "manual" | "auto" | null;
  /** Part-day scheduling on the project (1.25): offers the Hours zoom. */
  partDay?: boolean;
  /** The project's own status date (1.35, YYYY-MM-DD); null = today is used. */
  statusDate?: string | null;
  /** Can set the status date and run Update Project (schedule.manage). */
  canManageSchedule?: boolean;
  /**
   * Second screen opened from the schedule (1.25): start empty and take the
   * schedule window's data over the channel; fetch it only if no schedule
   * window answers.
   */
  awaitSnapshot?: boolean;
};

type Line =
  | { kind: "task"; row: GanttRow }
  | {
      kind: "group";
      id: string;
      label: string;
      count: number;
      collapsed: boolean;
      completed?: boolean;
      /** A Group by header (1.37): its tasks' span, progress and totals. */
      field?: FieldGroup;
    }
  | {
      kind: "package";
      pkg: GanttPackage;
      span: Span | null;
      pct: number;
      collapsed: boolean;
    }
  | { kind: "phase"; pkg: GanttPackage; phase: GanttPhase };

type HoverTarget = GanttHoverTarget;
type Hover = GanttHover;

/** Header height (px): the month / unit rows over the chart. */
const HEAD_H = 52;
/** Room a bar's label may take to its right (px), for sideways culling. */
const LABEL_ROOM = 420;
const PROC_GROUP = "__procurement";
const EMPTY_MASTER_GROUPS: GanttMemberGroup[] = [];

/**
 * The value from the last render while a new one holds the same data
 * (1.32.1). A page refresh sends every prop as a new object even when
 * nothing changed, and the memos keyed on them (lines, links, calendar
 * shading) would rebuild for nothing.
 */
function useSameData<T>(value: T): T {
  const ref = useRef(value);
  if (ref.current !== value && !sameData(ref.current, value)) ref.current = value;
  return ref.current;
}
const EMPTY_SEGMENTS: Record<string, TaskSegment[]> = {};
/** Table header text per optional column (the column chooser uses the long labels). */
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
const EMPTY_DEADLINES: Record<string, string> = {};
const EMPTY_LINK_WARNINGS: Record<string, LinkFix> = {};

const TONE_FILL: Record<BarTone, string> = {
  done: "bg-primary",
  blocked: "bg-health-delayed",
  overdue: "bg-status-at-risk",
  active: "bg-primary",
  todo: "bg-primary",
  cancelled: "bg-muted-foreground/50",
  na: "bg-muted-foreground/50",
  inactive: "bg-transparent",
};

/** The part still to do: the same hue, light. */
const TONE_TRACK: Record<BarTone, string> = {
  done: "bg-primary/35",
  blocked: "bg-status-blocked/25",
  overdue: "bg-status-at-risk/30",
  active: "bg-primary/35 dark:bg-primary/45",
  todo: "bg-primary/35 dark:bg-primary/45",
  cancelled: "bg-muted-foreground/25",
  na: "bg-muted-foreground/25",
  inactive: "bg-transparent",
};

const TONE_PROGRESS: Record<BarTone, ProgressFillTone> = {
  done: "success",
  blocked: "danger",
  overdue: "warning",
  active: "default",
  todo: "default",
  cancelled: "default",
  na: "default",
  inactive: "default",
};

const PRIORITY_CLASS: Record<TaskPriority, string> = {
  low: "bg-muted-foreground/40",
  medium: "bg-info",
  high: "bg-health-at-risk",
  critical: "bg-health-delayed",
};

const PHASE_FILL: Record<GanttPhase["status"], string> = {
  done: "bg-health-on-track",
  in_progress: "bg-primary",
  not_started: "bg-muted-foreground/40",
};

const ZOOMS: { key: GanttZoom; label: string }[] = [
  { key: "hours", label: "Hours" },
  { key: "day", label: "Day" },
  { key: "week", label: "Week" },
  { key: "month", label: "Month" },
  { key: "quarter", label: "Quarter" },
];

/**
 * How long a live change waits for the page's own refresh to bring the new
 * schedule before this window asks the server itself (offline, a slow render).
 */
const SERVER_REFRESH_WAIT_MS = 15_000;

function isCoarseZoom(zoom: GanttZoom) {
  return zoom === "month" || zoom === "quarter";
}

function phaseSpan(p: GanttPhase): Span | null {
  if (!p.start || !p.end) return null;
  return { start: isoToDay(p.start), end: isoToDay(p.end) };
}

function packageSummary(pkg: GanttPackage) {
  const spans = pkg.phases.map(phaseSpan).filter((s): s is Span => !!s);
  const span = spans.length
    ? {
        start: Math.min(...spans.map((s) => s.start)),
        end: Math.max(...spans.map((s) => s.end)),
      }
    : null;
  const weighted = pkg.phases.filter((p) => p.steps > 0);
  const pct = weighted.length
    ? Math.round(weighted.reduce((a, p) => a + p.pct, 0) / weighted.length)
    : 0;
  return { span, pct };
}

type DragMode = "move" | "start" | "end";

/**
 * New stored dates for a bar drag. move: both shift; start/end: one edge
 * moves and may not cross the other (a 1-day task stays ≥ 1 day).
 * null when nothing would change.
 */
function draggedDates(
  task: Pick<Task, "start_date" | "end_date">,
  delta: number,
  mode: DragMode
): { start: string; end: string | null } | null {
  if (!task.start_date || !delta) return null;
  const s = isoToDay(task.start_date);
  const e = task.end_date ? isoToDay(task.end_date) : null;
  if (mode === "move") {
    return { start: dayToIso(s + delta), end: e == null ? null : dayToIso(e + delta) };
  }
  if (e == null) return null;
  if (mode === "start") {
    const ns = Math.min(s + delta, e);
    return ns === s ? null : { start: dayToIso(ns), end: task.end_date };
  }
  const ne = Math.max(e + delta, s);
  return ne === e ? null : { start: task.start_date, end: dayToIso(ne) };
}

export function GanttView({
  projectId,
  initialTasks,
  initialCpm,
  initialContractDeadlines = EMPTY_DEADLINES,
  initialBaselines,
  contractMilestones = [],
  canEdit,
  role,
  actorId,
  today: todayIso,
  packages,
  workCalendar = null,
  initialZoom,
  initialOverallocation,
  initialAtRiskReasons,
  initialSegments = EMPTY_SEGMENTS,
  variant = "schedule",
  groups = [],
  initialInterfaceLinks = [],
  initialCpmOverlay = [],
  interfacePicker = [],
  canManageLinks = false,
  initialFields = null,
  initialLinkWarnings = EMPTY_LINK_WARNINGS,
  initialDefaultScheduleMode = null,
  partDay = false,
  statusDate = null,
  canManageSchedule = false,
  awaitSnapshot = false,
}: Props) {
  const [tasks, setTasks] = useState(initialTasks);
  const [undoEpoch, setUndoEpoch] = useState(0);
  return (
    <TaskUndoProvider
      tasks={tasks}
      onApply={(result) => {
        setTasks((list) => applyTaskUndoResult(list, result));
        setUndoEpoch((n) => n + 1);
      }}
    >
      <GanttViewInner
        projectId={projectId}
        tasks={tasks}
        setTasks={setTasks}
        undoEpoch={undoEpoch}
        initialCpm={initialCpm}
        initialContractDeadlines={initialContractDeadlines}
        initialBaselines={initialBaselines}
        contractMilestones={contractMilestones}
        canEdit={canEdit && variant !== "master" && variant !== "master-popout"}
        role={role}
        actorId={actorId}
        todayIso={todayIso}
        packages={packages}
        workCalendar={workCalendar}
        initialZoom={initialZoom}
        initialOverallocation={initialOverallocation}
        initialAtRiskReasons={initialAtRiskReasons}
        initialSegments={initialSegments}
        variant={variant}
        groups={groups}
        initialInterfaceLinks={initialInterfaceLinks}
        initialCpmOverlay={initialCpmOverlay}
        interfacePicker={interfacePicker}
        canManageLinks={canManageLinks}
        initialFields={initialFields}
        initialLinkWarnings={initialLinkWarnings}
        initialDefaultScheduleMode={initialDefaultScheduleMode}
        partDay={partDay}
        statusDate={statusDate}
        canManageSchedule={canManageSchedule && canEdit && variant === "schedule"}
        awaitSnapshot={awaitSnapshot}
        serverTasks={initialTasks}
      />
    </TaskUndoProvider>
  );
}

function GanttViewInner({
  projectId,
  tasks,
  setTasks,
  undoEpoch,
  initialCpm,
  initialContractDeadlines,
  initialBaselines,
  contractMilestones: contractMilestonesProp,
  canEdit,
  role,
  actorId,
  todayIso,
  packages: packagesProp,
  workCalendar: workCalendarProp,
  initialZoom,
  initialOverallocation,
  initialAtRiskReasons,
  initialSegments,
  variant,
  groups: groupsProp,
  initialInterfaceLinks,
  initialCpmOverlay,
  interfacePicker: interfacePickerProp,
  canManageLinks,
  initialFields,
  initialLinkWarnings,
  initialDefaultScheduleMode,
  partDay,
  statusDate: statusDateProp,
  canManageSchedule: canUpdateProject,
  awaitSnapshot,
  serverTasks,
}: {
  projectId: string;
  tasks: Task[];
  setTasks: Dispatch<SetStateAction<Task[]>>;
  undoEpoch: number;
  initialCpm: CpmResult[];
  initialContractDeadlines: Record<string, string>;
  initialBaselines: Baseline[];
  contractMilestones: GanttContractMilestone[];
  canEdit: boolean;
  role: string;
  actorId: string;
  todayIso: string;
  packages: GanttPackage[];
  workCalendar: WorkCalendar | null;
  initialZoom?: GanttZoom;
  initialOverallocation?: OverallocWire;
  initialAtRiskReasons?: Record<string, string>;
  initialSegments: Record<string, TaskSegment[]>;
  variant: GanttViewVariant;
  groups: GanttMemberGroup[];
  initialInterfaceLinks: InterfaceLinkView[];
  initialCpmOverlay: CpmOverlay[];
  interfacePicker: InterfacePickerProject[];
  canManageLinks: boolean;
  initialFields: GanttFields | null;
  initialLinkWarnings: Record<string, LinkFix>;
  initialDefaultScheduleMode: "manual" | "auto" | null;
  partDay: boolean;
  statusDate: string | null;
  canManageSchedule: boolean;
  awaitSnapshot: boolean;
  /** The tasks this page's server render sent (new on every re-render). */
  serverTasks: Task[];
}) {
  const chartOnly = variant === "popout" || variant === "master-popout";
  const isMaster = variant === "master" || variant === "master-popout";
  const popoutKind: GanttPopoutKind = isMaster ? "master" : "project";
  // Benchmark counter: hovering and most scroll frames must not land here.
  countGantt("renders");
  // The same objects across page refreshes that did not change them.
  const contractMilestones = useSameData(contractMilestonesProp);
  const packages = useSameData(packagesProp);
  const workCalendar = useSameData(workCalendarProp);
  const groups = useSameData(groupsProp);
  const interfacePicker = useSameData(interfacePickerProp);
  const [cpm, setCpm] = useState(initialCpm);
  const [contractDeadlines, setContractDeadlines] = useState(initialContractDeadlines);
  const [baselines, setBaselines] = useState(initialBaselines);
  /** Saved here, not yet in a schedule this window was given (1.41). */
  const recentBaselinesRef = useRef<RecentBaseline<Baseline>[]>([]);
  /** Date changes need a reason once the project has a baseline (1.33). */
  const reasonRequired = baselines.length > 0;
  /**
   * The resource load as it came over the wire (packed, 1.30.1) next to what
   * it unpacked to: a snapshot for the other window passes the packed form
   * on, which is far smaller to copy. Anything else that sets the load sends
   * it as it is.
   */
  const overallocWireRef = useRef<{ wire: OverallocWire; result: OverallocResult } | null>(null);
  const [overallocation, setOverallocation] = useState<OverallocResult>(() => {
    if (!initialOverallocation) return { cells: [], over: [] };
    const result = unpackOverallocation(initialOverallocation);
    overallocWireRef.current = { wire: initialOverallocation, result };
    return result;
  });
  const [atRiskReasons, setAtRiskReasons] = useState<Record<string, string>>(
    initialAtRiskReasons ?? {}
  );
  /** Broken links (manual tasks; automatic ones a constraint holds early). */
  const [linkWarnings, setLinkWarnings] = useState(initialLinkWarnings);
  const [defaultScheduleMode, setDefaultScheduleMode] = useState<"manual" | "auto">(
    initialDefaultScheduleMode === "auto" ? "auto" : "manual"
  );
  /** Split tasks' pieces by task id (lib/schedule/segments.ts). */
  const [segments, setSegments] = useState<Record<string, TaskSegment[]>>(initialSegments);
  /** "Does the project work on this day", for pause labels. */
  const segDayTest = useMemo(() => segmentDayTest(workCalendar), [workCalendar]);
  const [zoom, setZoom] = useState<GanttZoom>(initialZoom ?? "week");
  /** The Hours zoom (1.25): offered with part-day scheduling or tasks with times. */
  const showHoursZoom = useMemo(
    () => partDay || zoom === "hours" || tasks.some((t) => hasTimes(t)),
    [partDay, zoom, tasks]
  );
  const [horizon, setHorizon] = useState<GanttHorizon>("full");
  const savedZoomRef = useRef<GanttZoom>("week");
  const savedCollapsedRef = useRef<Set<string> | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(
    () => new Set(defaultCollapsedParentIds(tasks))
  );
  const [showDeps, setShowDeps] = useState(true);
  /** Which links to draw (gantt-deps.ts): all, critical, the selected task's, between packages. */
  const [linkMode, setLinkMode] = useState<GanttLinkMode>("all");
  /** Chain direction from the selected task (1.25). */
  const [linkTrace, setLinkTrace] = useState<TraceDirection>("both");
  /** Standard or clean presentation connectors (1.25). */
  const [linkStyle, setLinkStyle] = useState<GanttLinkStyle>("standard");
  /** Outline level a work package is taken at, for "between work packages" (1.25). */
  const [packageLevel, setPackageLevel] = useState(1);
  /** Row density (second screen; the schedule page stays comfortable). */
  const [density, setDensity] = useState<GanttDensity>("comfortable");
  const rowH = GANTT_DENSITY_ROW_H[density];
  /** Which baseline bars compare against: "auto" = each task's own, else a saved baseline (1.25). */
  const [baselinePick, setBaselinePick] = useState<string>("auto");
  /** Second screen follows the schedule window's selection (1.25). */
  const [followMain, setFollowMain] = useState(true);
  const followMainRef = useRef(true);
  followMainRef.current = followMain;
  const [minimapOpen, setMinimapOpen] = useState(true);
  const [showCritical, setShowCritical] = useState(true);
  const [showBaseline, setShowBaseline] = useState(true);
  const [showOverlay, setShowOverlay] = useState(true);
  /** Progress line at the status date (1.35). */
  const [showProgressLine, setShowProgressLine] = useState(false);
  /** The project's own status date (1.35); null = today is used. */
  const [statusDate, setStatusDate] = useState<string | null>(statusDateProp);
  useEffect(() => setStatusDate(statusDateProp), [statusDateProp]);
  const [updateProjectOpen, setUpdateProjectOpen] = useState(false);
  /** Optional table columns shown (Task is always there). */
  const [tableCols, setTableCols] = useState<GanttColumn[]>(() => [...DEFAULT_GANTT_COLUMNS]);
  /** Fixed chart dates (full programme only); null ends follow the programme. */
  const [dateWindow, setDateWindow] = useState<GanttDateWindow>({ from: null, to: null });
  /** Saved view picked from the Views menu; null = this browser's own default. */
  const [activeViewId, setActiveViewId] = useState<string | null>(null);
  /** Custom task fields (1.22): definitions and values worked out on the server. */
  const [fieldDefs, setFieldDefs] = useState<CustomFieldDef[]>(() => initialFields?.defs ?? []);
  const [fieldValues, setFieldValues] = useState<TaskFieldValues | null>(() =>
    initialFields ? { ids: initialFields.ids, values: initialFields.values } : null
  );
  /** The task list the field values were worked out for (skip asking again). */
  const fieldsForTasks = useRef<Task[] | null>(tasks);
  /** Custom field columns, filter and sort (saved with views). */
  /** Save baseline dialog (1.38: name and Project baseline number). */
  const [saveBaselineOpen, setSaveBaselineOpen] = useState(false);
  const [fieldCols, setFieldCols] = useState<string[]>([]);
  /** Field conditions (1.37: several, And/Or, or highlight the matches). */
  const [fieldFilter, setFieldFilterState] = useState<GanttFilterSpec>(NO_FIELD_FILTER);
  const [fieldSort, setFieldSort] = useState<GanttSort | null>(null);
  /** Group by a field, with totals per group (1.37); null = the outline. */
  const [fieldGroup, setFieldGroup] = useState<GanttGroup | null>(null);
  /** Built-in fields as columns, conditions and groups (1.37): one project only. */
  const builtinsHere = !isMaster;
  const fieldDefByKey = useMemo(
    () =>
      new Map([
        ...fieldDefs.filter((d) => scopeOf(d) === "task").map((d) => [d.key, d] as const),
        ...(builtinsHere ? BUILTIN_DEFS.map((d) => [d.key, d] as const) : []),
      ]),
    [fieldDefs, builtinsHere]
  );
  /** Built-in field values (Total Float, Cost…), asked for when a view uses them. */
  const [builtinValues, setBuiltinValues] = useState<TaskFieldValues | null>(null);
  const builtinFor = useRef<{ tasks: Task[]; keys: string } | null>(null);
  const builtinRowIndex = useMemo(
    () => new Map((builtinValues?.ids ?? []).map((id, i) => [id, i])),
    [builtinValues]
  );
  const shownFields = useMemo(
    () => fieldCols.map((k) => fieldDefByKey.get(k)).filter((d): d is CustomFieldDef => Boolean(d)),
    [fieldCols, fieldDefByKey]
  );
  const fieldRowIndex = useMemo(
    () => new Map((fieldValues?.ids ?? []).map((id, i) => [id, i])),
    [fieldValues]
  );
  const fieldValue = useCallback(
    (taskId: string, key: string): WireValue | undefined => {
      if (isBuiltinKey(key)) {
        const b = builtinRowIndex.get(taskId);
        return b === undefined ? undefined : builtinValues?.values[key]?.[b];
      }
      const i = fieldRowIndex.get(taskId);
      return i === undefined ? undefined : fieldValues?.values[key]?.[i];
    },
    [fieldRowIndex, fieldValues, builtinRowIndex, builtinValues]
  );
  const setFieldState = useCallback((f: GanttFields | null | undefined, forTasks: Task[]) => {
    if (!f) return;
    fieldsForTasks.current = forTasks;
    setFieldDefs(f.defs);
    setFieldValues({ ids: f.ids, values: f.values });
  }, []);
  const tableLayout = useMemo(
    () => tableColumnsLayout(tableCols, chartOnly ? 0 : shownFields.length),
    [tableCols, shownFields.length, chartOnly]
  );
  const [quickFilter, setQuickFilterState] = useState<QuickFilter | null>(null);
  const [filterResourceName, setFilterResourceName] = useState<string | null>(null);
  const [interfaceLinks, setInterfaceLinks] = useState(initialInterfaceLinks);
  const [cpmOverlay, setCpmOverlay] = useState(initialCpmOverlay);
  const [whatIfOn, setWhatIfOn] = useState(false);
  const [whatIfId, setWhatIfId] = useState<string | null>(null);
  const whatIfIdRef = useRef<string | null>(null);
  whatIfIdRef.current = whatIfId;
  const [whatIfOverlay, setWhatIfOverlay] = useState<ScenarioOverlay[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  /** Edit table (1.33): the table becomes a grid to type the programme into. */
  const [entryMode, setEntryMode] = useState(false);
  const [entryStore] = useState(createEntryStore);
  const [entryMsg, setEntryMsg] = useState<{ text: string; error: boolean } | null>(null);
  const [entrySaving, setEntrySaving] = useState(0);
  const [reasonAsk, setReasonAsk] = useState<{ label: string; resolve: (reason: string | null) => void } | null>(null);
  const [reasonText, setReasonText] = useState("");
  /** Dragging from a bar's link dot to another bar (1.33). */
  const [linkFrom, setLinkFrom] = useState<{ fromId: string; x0: number; y0: number } | null>(null);
  const linkLine = useRef<SVGLineElement>(null);
  /**
   * What the mouse is over (bar, package, phase, connector): kept in a small
   * store, not state, so moving the mouse re-renders only the hover card,
   * the link tooltip and the lit chain (1.25).
   */
  const [hoverStore] = useState(createGanttHoverStore);
  const setHover = hoverStore.setHover;
  /** Timeline px of a task's bar start (for revealing it). */
  const barLeftRef = useRef<(id: string) => number | null>(() => null);
  /** move = whole bar; start / end = edge handles (change one date). */
  const [drag, setDrag] = useState<{
    id: string;
    originX: number;
    delta: number;
    mode: DragMode;
  } | null>(null);
  const [pendingMove, setPendingMove] = useState<{
    task: Task;
    delta: number;
    mode: DragMode;
  } | null>(null);
  /** Dragging a later piece of a split task (widens or closes the pause before it). */
  const [pieceDrag, setPieceDrag] = useState<{
    id: string;
    index: number;
    originX: number;
    delta: number;
  } | null>(null);
  /** Right-click menu on a bar: "Split here", "Join pieces", "Open task". */
  const [barMenu, setBarMenu] = useState<{
    taskId: string;
    x: number;
    y: number;
    /** Chart day under the pointer. */
    day: number;
    /** Pause under the pointer (the piece index after it). */
    gap: number | null;
  } | null>(null);
  const [shiftOffer, setShiftOffer] = useState<{
    taskId: string;
    title: string;
    reason: string;
    shifts: SuccessorShiftPreview[];
  } | null>(null);
  const [moveReason, setMoveReason] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [newRecurringOpen, setNewRecurringOpen] = useState(false);
  const [recoverOpen, setRecoverOpen] = useState(false);
  const [checkOpen, setCheckOpen] = useState(false);
  const [checkLoaded, setCheckLoaded] = useState(false);
  // Kept mounted once opened, so its plan survives "Look at the Gantt".
  const [recoverLoaded, setRecoverLoaded] = useState(false);
  const [switchOpen, setSwitchOpen] = useState(false);
  // Kept mounted once opened, so its preview survives "Look at the Gantt".
  const [switchLoaded, setSwitchLoaded] = useState(false);
  const [conflictOpen, setConflictOpen] = useState(false);
  const [conflictLabel, setConflictLabel] = useState<string | undefined>();
  /** A save is running (shown as "Saving…"). */
  const [pending, start] = usePendingAction();
  /**
   * The plan is being read again after a change elsewhere (shown as
   * "Updating…"). Before 1.30.1 these reads shared the save transition, so
   * merely viewing showed "Saving…" whenever anyone signed in.
   */
  const [refreshing, startRefresh] = usePendingAction();
  /** Edits wait while either runs, as before, so a read cannot land over one. */
  const busy = pending || refreshing;
  const recordUndo = useRecordTaskUndo();
  const splitRoot = useRef<HTMLDivElement>(null);
  const tablePane = useRef<HTMLDivElement>(null);
  const chartPane = useRef<HTMLDivElement>(null);
  const syncingScroll = useRef(false);
  const virtRaf = useRef<number | null>(null);
  /** Rows near the viewport, in bucket steps (gantt-viewport.ts). */
  const [rowWin, setRowWin] = useState<RowWindow>(() => ({
    start: 0,
    end: Math.ceil(GANTT_DEFAULT_VIEWPORT / 36) + 12,
  }));
  /** Timeline columns drawn: the chart pane's scroll window (gantt-virtual). */
  const [hWin, setHWin] = useState(() => horizontalWindow(0, GANTT_DEFAULT_VIEWPORT_W));
  const originRef = useRef(ganttOriginId());
  const channelRef = useRef<BroadcastChannel | null>(null);
  const selectedRef = useRef<string | null>(null);
  const collapsedRef = useRef<Set<string>>(collapsed);
  const lineIndexRef = useRef<Map<string, number>>(new Map());
  const [split, setSplit] = useState(GANTT_SPLIT_DEFAULT);
  const loadScroll = useRef<HTMLDivElement>(null);
  /** Where the chart starts, so the load strip's weeks sit under the Gantt's. */
  const [chartLeft, setChartLeft] = useState(0);
  const [splitDragging, setSplitDragging] = useState(false);
  const [popoutLive, setPopoutLive] = useState(() =>
    Boolean(!chartOnly && heldGanttPopout(projectId, popoutKind))
  );
  const dockedToPopout = !chartOnly && popoutLive;

  const today = isoToDay(todayIso);
  /** Studio zoom (1.25): any px per day; null = the zoom preset's. */
  const [customPx, setCustomPx] = useState<number | null>(null);
  const px = customPx ?? ZOOM_DAY_PX[zoom];
  const pxRef = useRef(px);
  pxRef.current = px;
  /**
   * Where to scroll once a studio zoom or fit has laid the timeline out
   * again: keep the day under the pointer, put a span's start in view, or
   * centre the plan (after the first data or restored settings).
   */
  const pendingScrollRef = useRef<
    | { kind: "anchor"; day: number; offset: number }
    | { kind: "fit"; day: number; margin: number }
    | { kind: "focus" }
    | null
  >(null);
  /** A studio preset zoom keeps its own scroll (skip "centre today"). */
  const skipFocusRef = useRef(false);
  /** Header units and coarse labels follow the px per day (semantic zoom). */
  const scaleZoom: GanttZoom = customPx != null ? scaleZoomForPx(customPx) : zoom;
  /** How much each bar and link draws (adaptive detail; never the dates). */
  const detail = ganttDetail(px, rowH);
  const baseTasks = useMemo(
    () =>
      horizon === "lookahead"
        ? filterLookaheadTasks(tasks, todayIso)
        : tasks,
    [horizon, tasks, todayIso]
  );

  const cpmMap = useMemo(() => new Map(cpm.map((c) => [c.id, c])), [cpm]);
  const memberGroupsForBase = isMaster ? groups : EMPTY_MASTER_GROUPS;
  /** Every row before the quick filter — the summary strip counts these. */
  const baseAllRows = useMemo(() => {
    if (!isMaster) return buildGanttRows(baseTasks, new Set());
    return memberGroupsForBase.flatMap((g) =>
      buildGanttRows(
        baseTasks.filter((t) => t.project_id === g.projectId),
        new Set()
      )
    );
  }, [isMaster, memberGroupsForBase, baseTasks]);
  const isCritical = useCallback(
    (id: string) => Boolean(cpmMap.get(id)?.critical),
    [cpmMap]
  );
  /** The deadline a task works to: its contract's, else its own. */
  const deadlineFor = useCallback(
    (t: Task): ResolvedDeadline | null => deadlineOf(t, contractDeadlines),
    [contractDeadlines]
  );
  const resourceTaskIds = useMemo(() => {
    if (!quickFilter?.startsWith("res:")) return undefined;
    return new Set(overallocation.resourceTasks?.[quickFilter.slice(4)] ?? []);
  }, [quickFilter, overallocation]);
  /** The field conditions whose fields still exist. */
  const activeFieldFilter = useMemo<GanttFilterSpec | null>(() => {
    const rules = fieldFilter.rules.filter((r) => fieldDefByKey.has(r.key));
    return rules.length ? { ...fieldFilter, rules } : null;
  }, [fieldFilter, fieldDefByKey]);
  const fieldRowPasses = useCallback(
    (taskId: string) =>
      !activeFieldFilter ||
      passesFieldFilter(activeFieldFilter, (rule) =>
        fieldFilterMatches(fieldDefByKey.get(rule.key)!, fieldValue(taskId, rule.key), rule, todayIso)
      ),
    [activeFieldFilter, fieldDefByKey, fieldValue, todayIso]
  );
  /** Highlight mode: every task stays, the matches are marked. */
  const highlightIds = useMemo(() => {
    if (!activeFieldFilter?.highlight) return null;
    return new Set(baseTasks.filter((t) => fieldRowPasses(t.id)).map((t) => t.id));
  }, [activeFieldFilter, baseTasks, fieldRowPasses]);
  const hidingFieldFilter = activeFieldFilter && !activeFieldFilter.highlight ? activeFieldFilter : null;
  const filtered = useMemo(() => {
    if (!quickFilter && !hidingFieldFilter) {
      return { tasks: baseTasks, matches: highlightIds ? highlightIds.size : 0 };
    }
    const ctx = {
      today: isoToDay(todayIso),
      critical: isCritical,
      actorId,
      resourceTaskIds,
      deadline: (t: Task) => deadlineFor(t)?.date ?? null,
    };
    const ids = new Set(
      baseAllRows
        .filter((r) => !quickFilter || rowMatches(quickFilter, r, ctx))
        .filter((r) => !hidingFieldFilter || fieldRowPasses(r.task.id))
        .map((r) => r.task.id)
    );
    const matches = highlightIds ? [...ids].filter((id) => highlightIds.has(id)).length : ids.size;
    return { tasks: keepWithAncestors(baseTasks, ids), matches };
  }, [
    quickFilter,
    hidingFieldFilter,
    highlightIds,
    fieldRowPasses,
    baseTasks,
    baseAllRows,
    todayIso,
    isCritical,
    actorId,
    resourceTaskIds,
    deadlineFor,
  ]);
  /** Sort siblings by a custom field (outline kept; WBS numbers stay). */
  const activeSort = fieldSort && fieldDefByKey.has(fieldSort.key) ? fieldSort : null;
  const rowOrder = useMemo(() => {
    if (!activeSort || isMaster) return undefined;
    const def = fieldDefByKey.get(activeSort.key)!;
    return (a: Task, b: Task) =>
      compareSortValues(
        fieldSortValue(def, fieldValue(a.id, activeSort.key)),
        fieldSortValue(def, fieldValue(b.id, activeSort.key)),
        activeSort.dir
      );
  }, [activeSort, isMaster, fieldDefByKey, fieldValue]);
  const displayTasks = filtered.tasks;
  const collapsedBeforeFilter = useRef<Set<string> | null>(null);
  /** Filtering opens every branch (matches would hide under collapsed parents); clearing restores it. */
  const quickFilterRef = useRef<QuickFilter | null>(null);
  quickFilterRef.current = quickFilter;
  const fieldFilterRef = useRef<boolean>(false);
  fieldFilterRef.current = fieldFilter.rules.length > 0;
  /** Open every branch when the first filter goes on; restore when the last goes off. */
  const expandForFilter = useCallback((was: boolean, will: boolean) => {
    if (!was && will) {
      collapsedBeforeFilter.current = collapsedRef.current;
      setCollapsed(new Set());
    } else if (was && !will && collapsedBeforeFilter.current) {
      setCollapsed(collapsedBeforeFilter.current);
      collapsedBeforeFilter.current = null;
    }
  }, []);
  const setQuickFilter = useCallback(
    (next: QuickFilter | null, resourceName?: string) => {
      const prev = quickFilterRef.current;
      const other = fieldFilterRef.current;
      expandForFilter(prev !== null || other, next !== null || other);
      quickFilterRef.current = next;
      setQuickFilterState(next);
      setFilterResourceName(next?.startsWith("res:") ? (resourceName ?? null) : null);
    },
    [expandForFilter]
  );
  const setFieldFilter = useCallback(
    (next: GanttFilterSpec) => {
      const prev = fieldFilterRef.current;
      const will = next.rules.length > 0;
      const other = quickFilterRef.current !== null;
      expandForFilter(prev || other, will || other);
      fieldFilterRef.current = will;
      setFieldFilterState(next);
    },
    [expandForFilter]
  );

  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<GanttFilterDetail>).detail;
      if (!d || d.projectId !== projectId) return;
      setQuickFilter(`res:${d.resourceId}`, d.name);
    };
    window.addEventListener(GANTT_FILTER_EVENT, on);
    return () => window.removeEventListener(GANTT_FILTER_EVENT, on);
  }, [projectId, setQuickFilter]);

  // This browser's default view per person and project (zoom, columns, date
  // window, overlays, load strip). Saved views (Views menu) sit on top: while
  // one is picked, changes stay with it and this default is left alone.
  const prefsKey = `pm-tu:gantt-prefs:${variant}:${projectId}`;
  // The key whose saved choices are in state. State, not a ref: saving starts
  // on the render that already holds them. With a ref the first pass saved the
  // defaults over them, and a quick remount then read the defaults back (the
  // choices were lost on reload); a new key waits for its own restore too.
  const [prefsReadyFor, setPrefsReadyFor] = useState<string | null>(null);
  const [loadStripOpen, setLoadStripOpen] = useState(true);
  /** Gantt bars, or hours by day: task → assignments / resource → tasks. */
  const [usageView, setUsageView] = useState<"gantt" | "task" | "resource">("gantt");
  const readBrowserDefault = useCallback((): Partial<GanttViewSettings> | null => {
    try {
      const raw = window.localStorage.getItem(prefsKey);
      if (!raw) return null;
      const p = JSON.parse(raw) as Record<string, unknown>;
      const s = parseViewSettings(p);
      const out: Partial<GanttViewSettings> = {};
      if (typeof p.zoom === "string" && p.zoom in ZOOM_DAY_PX) out.zoom = s.zoom;
      for (const k of ["deps", "critical", "baseline", "load"] as const) {
        if (typeof p[k] === "boolean") out[k] = s[k];
      }
      if (typeof p.links === "string") out.links = s.links;
      if (typeof p.trace === "string") out.trace = s.trace;
      if (typeof p.linkStyle === "string") out.linkStyle = s.linkStyle;
      if (Array.isArray(p.columns)) out.columns = normalizeColumns(p.columns);
      if (p.window) out.window = s.window;
      if (Array.isArray(p.fields)) out.fields = s.fields;
      if ("fieldFilter" in p || "filters" in p) {
        out.filters = s.filters;
        out.filterMatch = s.filterMatch;
        out.highlight = s.highlight;
      }
      if ("sort" in p) out.sort = s.sort;
      if ("group" in p) out.group = s.group;
      return out;
    } catch {
      /* private window / blocked storage: defaults are fine */
      return null;
    }
  }, [prefsKey]);
  useEffect(() => {
    if (chartOnly) return;
    const p = readBrowserDefault();
    if (p) {
      if (!initialZoom && p.zoom) setZoom(p.zoom);
      if (p.deps !== undefined) setShowDeps(p.deps);
      if (p.links !== undefined) setLinkMode(p.links);
      if (p.trace !== undefined) setLinkTrace(p.trace);
      if (p.linkStyle !== undefined) setLinkStyle(p.linkStyle);
      if (p.critical !== undefined) setShowCritical(p.critical);
      if (p.baseline !== undefined) setShowBaseline(p.baseline);
      if (p.load !== undefined) setLoadStripOpen(p.load);
      if (p.columns) setTableCols(p.columns);
      if (p.window) setDateWindow(p.window);
      if (p.fields) setFieldCols(p.fields);
      if (p.filters !== undefined) {
        setFieldFilter({ rules: p.filters, match: p.filterMatch ?? "all", highlight: p.highlight ?? false });
      }
      if (p.sort !== undefined) setFieldSort(p.sort);
      if (p.group !== undefined) setFieldGroup(p.group);
    }
    setPrefsReadyFor(prefsKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefsKey]);
  useEffect(() => {
    if (chartOnly || prefsReadyFor !== prefsKey || horizon === "lookahead") return;
    if (activeViewId) return;
    try {
      window.localStorage.setItem(
        prefsKey,
        JSON.stringify({
          zoom,
          deps: showDeps,
          links: linkMode,
          trace: linkTrace,
          linkStyle,
          critical: showCritical,
          baseline: showBaseline,
          load: loadStripOpen,
          columns: tableCols,
          window: dateWindow,
          fields: fieldCols,
          filters: fieldFilter.rules,
          filterMatch: fieldFilter.match,
          highlight: fieldFilter.highlight,
          sort: fieldSort,
          group: fieldGroup,
        })
      );
    } catch {
      /* ignore */
    }
  }, [
    chartOnly,
    prefsReadyFor,
    prefsKey,
    horizon,
    activeViewId,
    zoom,
    showDeps,
    linkMode,
    linkTrace,
    linkStyle,
    showCritical,
    showBaseline,
    loadStripOpen,
    tableCols,
    dateWindow,
    fieldCols,
    fieldFilter,
    fieldSort,
    fieldGroup,
  ]);

  /** What a saved view would keep of the Gantt as it is now. */
  const viewSettings = useMemo<GanttViewSettings>(
    () => ({
      filter: quickFilter,
      horizon,
      zoom,
      columns: tableCols,
      window: dateWindow,
      baseline: showBaseline,
      critical: showCritical,
      deps: showDeps,
      links: linkMode,
      trace: linkTrace,
      linkStyle,
      load: loadStripOpen,
      fields: fieldCols,
      filters: fieldFilter.rules,
      filterMatch: fieldFilter.match,
      highlight: fieldFilter.highlight,
      sort: fieldSort,
      group: fieldGroup,
    }),
    [
      linkTrace,
      linkStyle,
      quickFilter,
      fieldCols,
      fieldFilter,
      fieldSort,
      fieldGroup,
      horizon,
      zoom,
      tableCols,
      dateWindow,
      showBaseline,
      showCritical,
      showDeps,
      linkMode,
      loadStripOpen,
    ]
  );

  useEffect(() => {
    const el = chartPane.current;
    const root = splitRoot.current;
    if (!el || !root) return;
    const measure = () => setChartLeft(el.offsetLeft);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(root);
    if (tablePane.current) ro.observe(tablePane.current);
    return () => ro.disconnect();
  }, [split, dockedToPopout, loadStripOpen]);
  const overlayById = useMemo(
    () => new Map(cpmOverlay.map((o) => [o.id, o])),
    [cpmOverlay]
  );
  const whatIfById = useMemo(
    () => new Map(whatIfOverlay.map((o) => [o.task_id, o])),
    [whatIfOverlay]
  );
  const taskById = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const memberGroups = isMaster ? groups : EMPTY_MASTER_GROUPS;
  const completedProjectIds = useMemo(
    () =>
      new Set(
        memberGroups
          .filter((g) => g.status === "completed")
          .map((g) => g.projectId)
      ),
    [memberGroups]
  );
  const allPackages = isMaster
    ? memberGroups.flatMap((g) => g.packages)
    : packages;
  const rows = useMemo(() => {
    countGantt("rowsBuilt");
    if (!isMaster) return buildGanttRows(displayTasks, collapsed, rowOrder);
    return memberGroups.flatMap((g) =>
      collapsed.has(masterProjectGroupId(g.projectId))
        ? []
        : buildGanttRows(
            displayTasks.filter((t) => t.project_id === g.projectId),
            collapsed
          )
    );
  }, [isMaster, memberGroups, displayTasks, collapsed, rowOrder]);
  const allRows = useMemo(() => {
    if (!isMaster) return buildGanttRows(displayTasks, new Set(), rowOrder);
    return memberGroups.flatMap((g) =>
      buildGanttRows(
        displayTasks.filter((t) => t.project_id === g.projectId),
        new Set()
      )
    );
  }, [isMaster, memberGroups, displayTasks, rowOrder]);
  const rowById = useMemo(
    () => new Map(allRows.map((r) => [r.task.id, r])),
    [allRows]
  );
  /** Group by (1.37): the field while it still exists, and its groups of tasks. */
  const activeGroup = !isMaster && fieldGroup && fieldDefByKey.has(fieldGroup.key) ? fieldGroup : null;
  const fieldGroups = useMemo<FieldGroup[] | null>(() => {
    if (!activeGroup) return null;
    const def = fieldDefByKey.get(activeGroup.key)!;
    return groupRows(allRows, def, (id) => fieldValue(id, activeGroup.key), activeGroup.dir);
  }, [activeGroup, fieldDefByKey, allRows, fieldValue]);
  /** A group's total in each field column (added up, earliest, latest…). */
  const groupTotalText = useCallback(
    (g: FieldGroup, key: string) => {
      const def = fieldDefByKey.get(key);
      if (!def) return "";
      const v = groupTotal(
        def,
        g.rows.map((r) => fieldValue(r.task.id, key))
      );
      return fieldCellView(def, v, todayIso).text;
    },
    [fieldDefByKey, fieldValue, todayIso]
  );
  const parents = useMemo(() => parentIds(displayTasks), [displayTasks]);
  const latestBaseline = baselines[baselines.length - 1] ?? null;
  /** A saved baseline picked in the studio (1.25); gone or "auto" = the usual. */
  const pickedBaseline = useMemo(
    () => (baselinePick === "auto" ? null : (baselines.find((b) => b.id === baselinePick) ?? null)),
    [baselinePick, baselines]
  );
  /**
   * Task's own first-set baseline; a saved named baseline fills tasks that
   * lack one. A baseline picked in the studio compares against it alone.
   */
  const baselineById = useMemo(() => {
    if (pickedBaseline) {
      return new Map<string, { id: string; start_date: string | null; end_date: string | null }>(
        pickedBaseline.tasks.map((b) => [b.id, b])
      );
    }
    const m = new Map<
      string,
      { id: string; start_date: string | null; end_date: string | null }
    >((latestBaseline?.tasks ?? []).map((b) => [b.id, b]));
    for (const t of tasks) {
      if (t.baseline_start || t.baseline_due) {
        m.set(t.id, {
          id: t.id,
          start_date: t.baseline_start ?? t.baseline_due ?? null,
          end_date: t.baseline_due ?? t.baseline_start ?? null,
        });
      }
    }
    return m;
  }, [pickedBaseline, latestBaseline, tasks]);
  const hasBaseline = baselineById.size > 0;
  const anyBaselineMoved = useMemo(
    () => tasks.some((t) => baselineDatesMoved(t, baselineById.get(t.id))),
    [tasks, baselineById]
  );
  const level2Collapsed = useMemo(
    () => defaultCollapsedParentIds(displayTasks),
    [displayTasks]
  );

  const pkgSummaries = useMemo(
    () => new Map(allPackages.map((p) => [p.id, packageSummary(p)])),
    [allPackages]
  );

  const lines = useMemo<Line[]>(() => {
    function pushPackages(out: Line[], pkgs: GanttPackage[], groupId: string) {
      if (!pkgs.length) return;
      const groupCollapsed = collapsed.has(groupId);
      out.push({
        kind: "group",
        id: groupId,
        label: "Procurement packages · phases A–H",
        count: pkgs.length,
        collapsed: groupCollapsed,
      });
      if (groupCollapsed) return;
      for (const pkg of pkgs) {
        const key = `pkg:${pkg.id}`;
        const s = pkgSummaries.get(pkg.id)!;
        const pc = collapsed.has(key);
        out.push({
          kind: "package",
          pkg,
          span: s.span,
          pct: s.pct,
          collapsed: pc,
        });
        if (!pc) {
          for (const phase of pkg.phases)
            out.push({ kind: "phase", pkg, phase });
        }
      }
    }

    if (!isMaster && fieldGroups) {
      const out: Line[] = [];
      for (const g of fieldGroups) {
        const groupCollapsed = collapsed.has(g.id);
        out.push({ kind: "group", id: g.id, label: g.label, count: g.rows.length, collapsed: groupCollapsed, field: g });
        if (groupCollapsed) continue;
        for (const row of g.rows) out.push({ kind: "task", row: row.depth ? { ...row, depth: 0 } : row });
      }
      return out;
    }

    if (!isMaster) {
      const out: Line[] = rows.map((row) => ({ kind: "task", row }));
      if (horizon !== "lookahead") pushPackages(out, packages, PROC_GROUP);
      return out;
    }

    const out: Line[] = [];
    for (const g of memberGroups) {
      const gid = masterProjectGroupId(g.projectId);
      const projectRows = buildGanttRows(
        displayTasks.filter((t) => t.project_id === g.projectId),
        collapsed
      );
      if (horizon === "lookahead" && projectRows.length === 0) continue;
      const groupCollapsed = collapsed.has(gid);
      out.push({
        kind: "group",
        id: gid,
        label: `${g.code} · ${g.name}`,
        count: projectRows.length,
        collapsed: groupCollapsed,
        completed: g.status === "completed",
      });
      if (groupCollapsed) continue;
      for (const row of projectRows) out.push({ kind: "task", row });
      if (horizon !== "lookahead")
        pushPackages(out, g.packages, `__procurement:${g.projectId}`);
    }
    return out;
  }, [
    isMaster,
    rows,
    packages,
    memberGroups,
    displayTasks,
    collapsed,
    pkgSummaries,
    horizon,
    fieldGroups,
  ]);

  const virt = useMemo(() => {
    const total = lines.length;
    const end = Math.min(total, rowWin.end);
    const start = Math.min(rowWin.start, end);
    return {
      start,
      end,
      padTop: start * rowH,
      padBottom: (total - end) * rowH,
      rendered: end - start,
      total,
    };
  }, [rowWin, lines.length, rowH]);
  const visibleLines = useMemo(
    () => lines.slice(virt.start, virt.end),
    [lines, virt.start, virt.end]
  );

  // ---- Edit table (1.33)
  // The Edit table types into the outline: off while grouped (1.37).
  const entryOn = entryMode && canEdit && !isMaster && !chartOnly && !dockedToPopout && !whatIfOn && !activeGroup;
  /** The WBS each task shows with nothing filtered: what the predecessors cell names. */
  const entryWbs = useMemo(
    () => (entryOn ? new Map(buildGanttRows(tasks, new Set()).map((r) => [r.task.id, r.wbs])) : null),
    [entryOn, tasks]
  );
  /** Task rows in the order shown, and the line each sits on. */
  const entryNav = useMemo(() => {
    const ids: string[] = [];
    const lineAt = new Map<string, number>();
    if (entryOn) {
      lines.forEach((l, i) => {
        if (l.kind !== "task") return;
        ids.push(l.row.task.id);
        lineAt.set(l.row.task.id, i);
      });
    }
    return { ids, lineAt };
  }, [entryOn, lines]);
  const entryNavRef = useRef(entryNav);
  entryNavRef.current = entryNav;
  const entryLatest = useRef<{
    commit: EntryCommit;
    pointer: (rowId: string, col: number, edit: boolean) => void;
    toggle: (id: string) => void;
    go: (rowId: string, col: number) => void;
    edit: () => void;
  }>({ commit: () => {}, pointer: () => {}, toggle: () => {}, go: () => {}, edit: () => {} });
  const entryCommit = useCallback<EntryCommit>((...a) => entryLatest.current.commit(...a), []);
  const entryPointer = useCallback(
    (rowId: string, col: number, edit: boolean) => entryLatest.current.pointer(rowId, col, edit),
    []
  );
  const entryToggle = useCallback((id: string) => entryLatest.current.toggle(id), []);
  /** Saves run one after another, in the order they were made. */
  const entryQueue = useRef<Promise<unknown>>(Promise.resolve());
  const entryAnchor = useRef<string | null>(null);
  const entryKeySeq = useRef(0);

  const range = useMemo(() => {
    if (horizon === "lookahead") return lookaheadSpan(today);
    const spans: (Span | null)[] = baseAllRows.map((r) => r.span);
    for (const s of pkgSummaries.values()) spans.push(s.span);
    if (showOverlay) {
      for (const o of cpmOverlay) {
        spans.push({ start: isoToDay(o.start), end: isoToDay(o.finish) });
      }
    }
    return windowedRange(timelineRange(spans, today, scaleZoom), dateWindow, isoToDay);
  }, [horizon, baseAllRows, pkgSummaries, today, scaleZoom, showOverlay, cpmOverlay, dateWindow]);
  const windowOn =
    horizon !== "lookahead" && Boolean(dateWindow.from || dateWindow.to);

  // Header cells and day shades for the whole range (layout only: worked out
  // again on zoom or range change, never on scroll or hover). Skipped while
  // the chart is on the second screen.
  const chartShown = !dockedToPopout;
  const scale = useMemo(
    () =>
      chartShown ? buildScale(range, scaleZoom, today, workCalendar) : { top: [], bottom: [] },
    [chartShown, range, scaleZoom, today, workCalendar]
  );
  const offDays = useMemo(
    () => (!chartShown || isCoarseZoom(scaleZoom) ? [] : nonWorkingDays(range, workCalendar)),
    [chartShown, range, scaleZoom, workCalendar]
  );
  const totalDays = range.end - range.start + 1;
  const timelineW = Math.ceil(totalDays * px);
  const x = useCallback(
    (day: number) => (day - range.start) * px,
    [range.start, px]
  );
  const todayX = x(today) + px / 2;
  /** Status date line (1.35): the end of that day. */
  const statusDay = statusDate ? isoToDay(statusDate) : null;
  const statusX = statusDay != null ? x(statusDay) + px : null;
  const statusMark = useMemo(
    () => (statusX != null && statusDate ? { x: statusX, label: statusDate } : null),
    [statusX, statusDate]
  );
  const progressPoints = useMemo(() => {
    if (!showProgressLine || isMaster) return "";
    const rows: ProgressLineRow[] = [];
    for (let i = virt.start; i < virt.end; i++) {
      const l = lines[i];
      rows[i] =
        l?.kind === "task"
          ? {
              span: l.row.span,
              progress: l.row.progress,
              summary: l.row.hasChildren,
              closed: l.row.task.status === "cancelled" || l.row.task.status === "na" || l.row.task.status === "done",
            }
          : { span: null, progress: 0, summary: true, closed: false };
    }
    return progressLinePoints(rows, { from: virt.start, to: virt.end, asOf: statusDay ?? today, x, px, rowH });
  }, [showProgressLine, isMaster, lines, virt.start, virt.end, statusDay, today, x, px, rowH]);
  /** Hours in the project's working day (part-day durations). */
  const calendarHpd = (workCalendar as { hoursPerDay?: number | null } | null)?.hoursPerDay ?? 8;
  /** Hours zoom (1.25): off-shift parts of working days, shaded. */
  const offShifts = useMemo(
    () => (scaleZoom === "hours" ? offShiftBands(range, workCalendar) : []),
    [range, scaleZoom, workCalendar]
  );
  /**
   * Part-day bars (1.25): where a task's first and last days start and end,
   * as fractions of the day. Day zoom places tasks with times by working
   * time; Hours zoom places every task by the clock (whole days run from
   * the day's start to its end). Summaries, split tasks, milestones and the
   * coarser zooms stay whole days (null).
   */
  const barFrac = useCallback(
    (t: Task, summary: boolean, split: boolean): { start: number; end: number } | null => {
      if (summary || split || t.milestone || (scaleZoom !== "hours" && scaleZoom !== "day")) return null;
      if (scaleZoom === "day" && !hasTimes(t)) return null;
      return barFractions(
        { start: t.start_date, finish: t.end_date, start_time: t.start_time, end_time: t.end_time },
        scaleZoom === "hours" ? "clock" : "work",
        workCalendar
      );
    },
    [scaleZoom, workCalendar]
  );
  /** Only the columns near the screen are drawn (1.30.1). */
  const shownTop = useMemo(
    () => scale.top.filter((c) => inHorizontalWindow(hWin, x(c.start), c.days * px)),
    [scale, hWin, x, px]
  );
  const shownBottom = useMemo(
    () => scale.bottom.filter((c) => inHorizontalWindow(hWin, x(c.start), c.days * px)),
    [scale, hWin, x, px]
  );
  const shownOffDays = useMemo(
    () => offDays.filter((d) => inHorizontalWindow(hWin, x(d), px)),
    [offDays, hWin, x, px]
  );
  const shownOffShifts = useMemo(
    () => offShifts.filter((b) => inHorizontalWindow(hWin, x(b.start), b.days * px)),
    [offShifts, hWin, x, px]
  );
  /**
   * Calendar and working days of a span, cached per calendar: rows re-render
   * on scroll and selection, and a 30-year summary counts 11,000 days.
   */
  const spanStatsCache = useMemo(() => {
    void workCalendar;
    return new Map<string, { calendarDays: number; workingDays: number }>();
  }, [workCalendar]);
  const spanStatsOf = useCallback(
    (span: Span | null) => {
      if (!span) return { calendarDays: 0, workingDays: 0 };
      const k = `${span.start}:${span.end}`;
      let v = spanStatsCache.get(k);
      if (!v) {
        v = spanStats(span, workCalendar);
        spanStatsCache.set(k, v);
      }
      return v;
    },
    [spanStatsCache, workCalendar]
  );
  barLeftRef.current = (id: string) => {
    const r = rowById.get(id);
    return r?.span ? x(r.span.start) : null;
  };
  /**
   * Bars and links near the viewport: the same window as the columns, but
   * only once the timeline is wide (gantt-viewport.ts); a narrow timeline
   * draws every bar.
   */
  const hwin = useMemo(() => pxWindowFor(hWin, timelineW), [hWin, timelineW]);
  const shortDaysShown = useMemo(
    () => (scaleZoom === "day" ? shownBottom.filter((c) => c.shortHours != null) : []),
    [scaleZoom, shownBottom]
  );
  const milestonesShown = useMemo<ChromeMilestone[]>(
    () =>
      contractMilestones
        .map((m) => ({ id: m.id, label: m.label, day: isoToDay(m.date) }))
        .filter((m) => inHorizontalWindow(hWin, x(m.day) - px, px * 3)),
    [contractMilestones, hWin, x, px]
  );
  const shortWords = useCallback(
    (hours: number) => shortDayLabel(hours, workCalendar),
    [workCalendar]
  );

  const stats = useMemo(
    () => scheduleStats(baseAllRows, isCritical, today),
    [baseAllRows, isCritical, today]
  );

  // Against the newest saved baseline, as on Home and the overview.
  const plannedNow = useMemo(() => {
    if (isMaster || !tasks.length) return null;
    const saved = latestBaseline
      ? new Map(latestBaseline.tasks.map((b) => [b.id, { start: b.start_date, end: b.end_date }]))
      : undefined;
    return Math.round(plannedPctAt(tasks, today, saved));
  }, [isMaster, tasks, today, latestBaseline]);
  const [addTaskOpen, setAddTaskOpen] = useState(false);
  // "See ways to recover" on the overview lands here with ?recover=1.
  useEffect(() => {
    if (chartOnly || isMaster || !canEdit) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get("recover") !== "1") return;
    url.searchParams.delete("recover");
    window.history.replaceState(window.history.state, "", url);
    setRecoverLoaded(true);
    setRecoverOpen(true);
  }, [chartOnly, isMaster, canEdit]);

  const scrollToToday = useCallback(() => {
    const el = chartPane.current;
    if (!el) return;
    const visible = el.clientWidth;
    el.scrollLeft = Math.max(0, todayX - visible / 2);
  }, [todayX]);

  /** Centre today when it falls inside the plan, otherwise show the plan start. */
  const scrollToFocus = useCallback(() => {
    const el = chartPane.current;
    if (!el) return;
    if (stats.start === null || stats.end === null) return scrollToToday();
    if (today >= stats.start && today <= stats.end) return scrollToToday();
    el.scrollLeft = Math.max(0, x(stats.start) - 4 * px);
  }, [stats.start, stats.end, today, x, px, scrollToToday]);

  useEffect(() => {
    if (skipFocusRef.current) {
      skipFocusRef.current = false;
      return;
    }
    scrollToFocus();
    // Re-centre only when the scale or horizon changes, not on every data refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoom, horizon]);

  function applyHorizon(next: GanttHorizon) {
    if (next === horizon) return;
    if (next === "lookahead") {
      savedZoomRef.current = zoom;
      savedCollapsedRef.current = collapsed;
      setZoom("day");
      setCollapsed(new Set());
      setHorizon("lookahead");
      return;
    }
    setZoom(savedZoomRef.current);
    if (savedCollapsedRef.current) setCollapsed(savedCollapsedRef.current);
    setHorizon("full");
  }

  /** Put the Gantt into a saved view's (or the browser default's) settings. */
  function applyViewSettings(next: GanttViewSettings) {
    if (next.horizon === "lookahead" && horizon !== "lookahead") {
      savedZoomRef.current = zoom;
      savedCollapsedRef.current = collapsed;
      setCollapsed(new Set());
    } else if (next.horizon === "full" && horizon === "lookahead") {
      if (savedCollapsedRef.current) setCollapsed(savedCollapsedRef.current);
    }
    setHorizon(next.horizon);
    setZoom(next.zoom);
    setTableCols(next.columns);
    setDateWindow(next.window);
    setShowBaseline(next.baseline);
    setShowCritical(next.critical);
    setShowDeps(next.deps);
    setLinkMode(next.links);
    setLinkTrace(next.trace);
    setLinkStyle(next.linkStyle);
    setLoadStripOpen(next.load);
    setFieldCols(next.fields);
    setFieldSort(next.sort);
    setFieldFilter({ rules: next.filters, match: next.filterMatch, highlight: next.highlight });
    setFieldGroup(next.group);
    const resId = next.filter?.startsWith("res:") ? next.filter.slice(4) : null;
    const resName = resId
      ? loadResourceName(overallocation, resId)
      : undefined;
    setQuickFilter(next.filter, resName);
  }

  /**
   * Export table (1.39), as Project's copy of a table to Excel: the lines
   * the table shows now (filter, sort, Group by, collapsed outline), its
   * columns in order, then its field columns, with Group by totals.
   */
  function exportTable(format: "xlsx" | "csv", label: string | null) {
    const columns = tableLayout.columns;
    const iso = (day: number | null | undefined) => (day == null ? null : dayToIso(day));
    const out: GanttExportLine[] = [];
    for (const line of lines) {
      if (line.kind === "group") {
        const g = line.field;
        out.push({
          kind: "group",
          label: line.label,
          count: line.count,
          fields: g
            ? Object.fromEntries(
                shownFields.map((d) => [
                  d.key,
                  fieldExportValue(
                    d,
                    groupTotal(
                      d,
                      g.rows.map((r) => fieldValue(r.task.id, d.key))
                    )
                  ),
                ])
              )
            : undefined,
        });
      } else if (line.kind === "package") {
        out.push({ kind: "group", label: line.pkg.title, count: line.pkg.phases.length });
      } else if (line.kind === "phase") {
        const ph = line.phase;
        out.push({
          kind: "task",
          wbs: "",
          depth: 1,
          name: ph.name,
          columns: {
            status: ph.status.replace("_", " "),
            progress: ph.pct,
            start: ph.start,
            finish: ph.end,
          },
          fields: {},
        });
      } else {
        const row = line.row;
        const t = row.task;
        const st = spanStatsOf(row.span);
        const cells: Partial<Record<GanttColumn, ExportCell>> = {
          mode: SCHEDULE_MODE_LABEL[effectiveScheduleMode(t, row.hasChildren)],
          status: STATUS_LABEL[t.status],
          progress: t.status === "na" ? "N/A" : row.progress,
          priority: PRIORITY_LABEL[t.priority],
          assignee: t.assignee_name ?? null,
          start: iso(row.span?.start),
          finish: iso(row.span?.end),
          deadline: deadlineFor(t)?.date ?? null,
          duration: row.span
            ? !row.hasChildren && t.elapsed_duration && elapsedHoursOf(t) != null
              ? formatElapsedDuration(elapsedHoursOf(t)!)
              : !row.hasChildren && hasTimes(t)
                ? formatDuration(cpmTaskDuration(t, workCalendar, calendarHpd), calendarHpd)
                : `${st.calendarDays}d`
            : null,
        };
        out.push({
          kind: "task",
          wbs: row.wbs,
          depth: row.depth,
          name: row.milestone ? `◆ ${t.title}` : t.title,
          columns: cells,
          fields: Object.fromEntries(shownFields.map((d) => [d.key, fieldExportValue(d, fieldValue(t.id, d.key))])),
        });
      }
    }
    const table = ganttExportTable({
      columns,
      fields: shownFields.map((d) => ({ key: d.key, label: d.label })),
      lines: out,
    });
    const file = ganttExportFile(table, format, ganttExportName(["Gantt", label], todayIso), label ?? "Gantt");
    const url = URL.createObjectURL(new Blob([file.data as BlobPart], { type: file.type }));
    const a = document.createElement("a");
    a.href = url;
    a.download = file.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice(`Exported ${table.rows.length} line${table.rows.length === 1 ? "" : "s"} to ${file.name}`);
  }

  function applyBrowserDefault() {
    setActiveViewId(null);
    applyViewSettings({
      ...defaultViewSettings(),
      ...(initialZoom ? { zoom: initialZoom } : {}),
      ...(readBrowserDefault() ?? {}),
    });
  }

  function toggleWhatIf() {
    start(async () => {
      if (whatIfOn) {
        setWhatIfOn(false);
        return;
      }
      const res = await ensureWhatIfAction(
        isMaster ? { masterId: projectId } : { projectId }
      );
      if (!res.ok) return;
      setWhatIfId(res.scenario.id);
      setWhatIfOverlay(res.overlay);
      setWhatIfOn(true);
    });
  }

  /** A recurring series was made or changed: its tasks in, removed ones out. */
  function mergeSeries(changed: Task[], removedIds: string[]) {
    const gone = new Set(removedIds);
    const byId = new Map(changed.map((t) => [t.id, t]));
    setTasks((list) => {
      const known = new Set(list.map((t) => t.id));
      return [
        ...list.filter((t) => !gone.has(t.id)).map((t) => byId.get(t.id) ?? t),
        ...changed.filter((t) => !known.has(t.id)),
      ];
    });
    refresh();
  }

  // ---- Schedule data: from the server, or from the other window (1.31).
  // The schedule page and its second screen share what either one fetched
  // (gantt-sync.ts snapshots), so one live change costs one fetch, not one
  // per window, and the pop-out opens without the server scheduling the
  // project again.

  /** When the data this window holds was fetched (ms; 0 = from the page). */
  const dataRevRef = useRef(0);
  /** Other windows on this channel: role, on screen, last heard. */
  const peersRef = useRef(new Map<string, { role: "main" | "popout"; visible: boolean }>());
  /** Another window said it is fetching: when it started, and until when to wait. */
  const peerFetchRef = useRef({ startedAt: 0, until: 0 });
  /** A live change arrived while this window was hidden. */
  const staleRef = useRef(false);
  /** A snapshot that arrived while hidden, applied on return. */
  const pendingSnapshotRef = useRef<{ rev: number; cid?: string; data: GanttSnapshot } | null>(null);
  /**
   * Which schedule this window last took in whole (1.32.1): `cid` names it
   * (the window that fetched or rendered it, and when; null when unknown)
   * and `snap` is it as applied. While the window still shows exactly that
   * (no edit since), a "fresh" message about the same `cid` keeps it
   * current without a fetch.
   */
  const cidRef = useRef<string | null>(null);
  const appliedRef = useRef<GanttSnapshot | null>(null);
  /** The data this window holds, as a snapshot (answered to "want"). */
  const holdingRef = useRef<GanttSnapshot | null>(null);
  const heldWire = overallocWireRef.current;
  holdingRef.current = {
    tasks,
    cpm,
    contractDeadlines,
    baselines,
    segments,
    overallocation: heldWire?.result === overallocation ? heldWire.wire : overallocation,
    atRiskReasons,
    linkWarnings,
    defaultScheduleMode,
    interfaceLinks,
    cpmOverlay,
  };
  /** Waiting for the first data (second screen opened from the schedule). */
  const [awaiting, setAwaiting] = useState(awaitSnapshot);
  /** Second screen: a schedule window for this project is open and talking. */
  const [mainLinked, setMainLinked] = useState(false);
  const awaitingRef = useRef(awaitSnapshot);

  const applySnapshot = useCallback(
    (d: GanttSnapshot, opts?: { resetCollapse?: boolean }) => {
      appliedRef.current = d;
      warnedFor.current = d.tasks;
      setTasks(d.tasks);
      setCpm(d.cpm);
      setContractDeadlines(d.contractDeadlines);
      // A schedule read before a save here must not take that baseline away (1.41).
      const kept = withRecentBaselines(d.baselines, recentBaselinesRef.current, Date.now());
      recentBaselinesRef.current = kept.recent;
      setBaselines(kept.list);
      if (d.overallocation) {
        const result = unpackOverallocation(d.overallocation);
        overallocWireRef.current = { wire: d.overallocation, result };
        setOverallocation(result);
      }
      if (d.atRiskReasons) setAtRiskReasons(d.atRiskReasons);
      setSegments(d.segments ?? {});
      if (d.linkWarnings) setLinkWarnings(d.linkWarnings);
      if (d.defaultScheduleMode !== undefined) {
        setDefaultScheduleMode(d.defaultScheduleMode === "auto" ? "auto" : "manual");
      }
      if (d.interfaceLinks) setInterfaceLinks(d.interfaceLinks);
      if (d.cpmOverlay) setCpmOverlay(d.cpmOverlay);
      if (opts?.resetCollapse) setCollapsed(new Set(defaultCollapsedParentIds(d.tasks)));
      if (awaitingRef.current) {
        awaitingRef.current = false;
        setAwaiting(false);
        pendingScrollRef.current = { kind: "focus" };
      }
    },
    // State setters only (warnedFor is a ref).
    [setTasks]
  );

  /**
   * Only the newest read may land: a reply that a later read (or the import
   * reload) superseded is dropped, and so is everything after unmount.
   * Reads do not pile up either: a refresh asked for while one runs makes one
   * more run after it, not a parallel one (each re-reads the whole plan).
   */
  const refreshSeq = useRef(0);
  const refreshRunning = useRef(false);
  const refreshAgain = useRef<{ resetCollapse?: boolean } | null>(null);
  const unmounted = useRef(false);
  useEffect(() => {
    unmounted.current = false;
    return () => {
      unmounted.current = true;
    };
  }, []);

  /**
   * Ask the server for the schedule; tell the other window first. Nothing
   * is applied here: the caller drops the reply if a newer read superseded it.
   */
  async function fetchSchedule(): Promise<{
    snap: GanttSnapshot;
    fields: Awaited<ReturnType<typeof getGanttAction>>["fields"] | null;
    startedAt: number;
  } | null> {
    countGantt("fetches");
    const startedAt = Date.now();
    if (peersRef.current.size) {
      channelRef.current?.postMessage(fetchingMessage(projectId, originRef.current));
    }
    if (isMaster) {
      const data = await getMasterGanttAction(projectId);
      if (!data) return null;
      return {
        snap: {
          tasks: data.tasks,
          cpm: data.cpm,
          contractDeadlines: data.contractDeadlines,
          baselines: data.baselines,
          interfaceLinks: data.interfaceLinks,
          cpmOverlay: data.overlay,
          overallocation: data.overallocation ?? undefined,
          segments: data.segments ?? {},
        },
        fields: null,
        startedAt,
      };
    }
    // The second screen has no table: skip working out custom field values.
    const data = await getGanttAction(projectId, chartOnly ? { fields: false } : undefined);
    return {
      snap: {
        tasks: data.tasks,
        cpm: data.cpm,
        contractDeadlines: data.contractDeadlines,
        baselines: data.baselines,
        overallocation: data.overallocation ?? undefined,
        atRiskReasons: data.atRiskReasons,
        segments: data.segments ?? {},
        linkWarnings: data.linkWarnings ?? {},
        defaultScheduleMode: data.defaultScheduleMode === "auto" ? "auto" : "manual",
      },
      fields: chartOnly ? null : data.fields,
      startedAt,
    };
  }

  /** Read the plan and, unless a newer read superseded it, show and share it. */
  async function readPlan(stale: () => boolean, opts?: { resetCollapse?: boolean }) {
    const r = await fetchSchedule();
    if (!r || stale()) return;
    if (r.fields) setFieldState(r.fields, r.snap.tasks);
    dataRevRef.current = r.startedAt;
    cidRef.current = `${originRef.current}:${r.startedAt}`;
    applySnapshot(r.snap, opts);
    shareSnapshot(r.snap);
  }

  /** Give the other window what this one just fetched (only if one is open). */
  function shareSnapshot(d: GanttSnapshot) {
    if (!peersRef.current.size || !channelRef.current) return;
    channelRef.current.postMessage(
      snapshotMessage(projectId, originRef.current, dataRevRef.current, d, cidRef.current)
    );
    countGantt("snapshotsSent");
  }

  function refresh(opts?: { resetCollapse?: boolean }) {
    staleRef.current = false;
    if (unmounted.current) return;
    if (refreshRunning.current) {
      refreshAgain.current = {
        resetCollapse: Boolean(refreshAgain.current?.resetCollapse || opts?.resetCollapse),
      };
      return;
    }
    refreshRunning.current = true;
    const seq = ++refreshSeq.current;
    const stale = () => unmounted.current || refreshAgain.current != null || seq !== refreshSeq.current;
    startRefresh(async () => {
      try {
        await readPlan(stale, opts);
      } finally {
        refreshRunning.current = false;
        const again = refreshAgain.current;
        if (again && !unmounted.current) {
          refreshAgain.current = null;
          refresh(again);
        }
      }
    });
  }

  // Tasks changed here (an edit, a drag): ask for the link warnings again.
  // A refresh above already brings them.
  const tasksHaveLinks = useMemo(() => tasks.some((t) => (t.dependencies?.length ?? 0) > 0), [tasks]);
  const warnedFor = useRef(tasks);
  useEffect(() => {
    if (isMaster || warnedFor.current === tasks) return;
    warnedFor.current = tasks;
    if (!tasksHaveLinks) {
      setLinkWarnings((w) => (Object.keys(w).length ? {} : w));
      return;
    }
    const t = window.setTimeout(() => {
      scheduleModeStateAction(projectId)
        .then((state) => {
          setLinkWarnings(state.linkWarnings);
          setDefaultScheduleMode(state.defaultScheduleMode);
        })
        .catch(() => {
          /* keep the last warnings; the next refresh brings new ones */
        });
    }, 700);
    return () => window.clearTimeout(t);
  }, [tasks, projectId, isMaster, tasksHaveLinks]);

  /** The project schedules some tasks automatically (or new ones will be). */
  const usesAuto = useMemo(
    () => defaultScheduleMode === "auto" || tasks.some((t) => t.schedule_mode === "auto"),
    [tasks, defaultScheduleMode]
  );
  const canManageSchedule = useMemo(() => roleHasPermission(role, "schedule.manage"), [role]);

  /** Respect links: a manual task moves to where its links allow (audited). */
  function respectLinks(task: Task) {
    start(async () => {
      const res = await respectLinksAction({ taskId: task.id, version: task.version, source: "gantt" });
      if (!res.ok) {
        if (res.error === "conflict") {
          setConflictLabel(task.title);
          setConflictOpen(true);
        }
        setNotice(`Could not move “${task.title}”: ${res.message}`);
        refresh();
        return;
      }
      takeSaved(res);
      setNotice(
        `Moved “${task.title}” to respect its links${
          res.rescheduled.length ? ` · ${res.rescheduled.length} automatic task${res.rescheduled.length === 1 ? "" : "s"} followed` : ""
        }`
      );
      refresh();
    });
  }

  // Tasks changed here (an edit, a drag): ask for the field values again,
  // so formula columns follow. A refresh above already brings them.
  // Custom fields only: built-in values have their own request below.
  const hasTaskFields = useMemo(() => fieldDefs.some((d) => scopeOf(d) === "task"), [fieldDefs]);
  useEffect(() => {
    if (isMaster || chartOnly || !hasTaskFields || fieldsForTasks.current === tasks) return;
    const forTasks = tasks;
    const t = window.setTimeout(() => {
      taskFieldValuesAction(projectId)
        .then((f) => setFieldState(f, forTasks))
        .catch(() => {
          /* keep the last values; the next refresh brings new ones */
        });
    }, 700);
    return () => window.clearTimeout(t);
  }, [tasks, projectId, isMaster, chartOnly, hasTaskFields, setFieldState]);

  // Built-in fields the view uses (1.37): asked for when one is added, and
  // again after tasks change (a refresh, an edit), so Total Float and Cost follow.
  const neededBuiltins = useMemo(
    () =>
      builtinsHere
        ? builtinKeysIn([...fieldCols, ...fieldFilter.rules.map((r) => r.key), fieldSort?.key, fieldGroup?.key])
        : [],
    [builtinsHere, fieldCols, fieldFilter, fieldSort, fieldGroup]
  );
  const neededBuiltinsKey = neededBuiltins.join(",");
  const builtinAsk = useRef(0);
  useEffect(() => {
    if (!neededBuiltinsKey) return;
    const keys = neededBuiltinsKey.split(",");
    const last = builtinFor.current;
    const haveKeys = Boolean(last && keys.every((k) => last.keys.split(",").includes(k)));
    if (last && haveKeys && last.tasks === tasks) return;
    const forTasks = tasks;
    const ask = ++builtinAsk.current;
    const t = window.setTimeout(
      () => {
        ganttBuiltinFieldsAction(projectId, keys)
          .then((v) => {
            if (ask !== builtinAsk.current) return;
            builtinFor.current = { tasks: forTasks, keys: keys.join(",") };
            setBuiltinValues(v);
          })
          .catch(() => {
            /* keep the last values; the next change asks again */
          });
      },
      haveKeys ? 700 : 0
    );
    return () => window.clearTimeout(t);
  }, [neededBuiltinsKey, tasks, projectId]);

  useEffect(() => {
    if (undoEpoch === 0) return;
    refresh();
    // Refresh CPM after an undo applied to the shared task list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [undoEpoch]);

  // Resources or a task's crew changed: the load heatmap must follow.
  useEffect(() => {
    function onResourcesChanged(ev: Event) {
      const id = (ev as CustomEvent<{ projectId?: string }>).detail?.projectId;
      if (isMaster) {
        if (id && !memberGroups.some((g) => g.projectId === id)) return;
      } else if (id && id !== projectId) return;
      refresh();
    }
    window.addEventListener(RESOURCES_CHANGED_EVENT, onResourcesChanged);
    return () =>
      window.removeEventListener(RESOURCES_CHANGED_EVENT, onResourcesChanged);
    // refresh reads latest projectId/setters from this render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  useEffect(() => {
    function onImportRefresh(ev: Event) {
      const id = (ev as CustomEvent<{ projectId?: string }>).detail?.projectId;
      if (isMaster) {
        if (id && !memberGroups.some((g) => g.projectId === id)) return;
      } else if (id && id !== projectId) return;
      // Supersedes any read in flight (its reply is dropped).
      staleRef.current = false;
      const seq = ++refreshSeq.current;
      const stale = () => unmounted.current || seq !== refreshSeq.current;
      startRefresh(async () => {
        await readPlan(stale, { resetCollapse: true });
      });
    }
    window.addEventListener("pm-tu:gantt-refresh", onImportRefresh);
    return () =>
      window.removeEventListener("pm-tu:gantt-refresh", onImportRefresh);
    // refresh reads latest projectId/setters from this render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  useEffect(() => {
    if (drag || pendingMove || pieceDrag) {
      document.documentElement.dataset.liveHold = "1";
    } else {
      delete document.documentElement.dataset.liveHold;
    }
    return () => {
      delete document.documentElement.dataset.liveHold;
    };
  }, [drag, pendingMove, pieceDrag]);

  // A live change (someone saved): work the schedule out once for both
  // windows. A page rendered with its schedule (the Schedule page, a master)
  // is re-rendered by the live refresh (useLiveRefresh → router.refresh),
  // which brings the new schedule in its props: take that, rather than ask
  // the server for the same schedule a second time (1.31). A second screen
  // opened from the schedule (rendered empty) leaves fetching to a schedule
  // window that is on screen and takes its snapshot. A hidden window waits
  // until it is shown again (1.25).
  const liveTimer = useRef<number | null>(null);
  const liveFallback = useRef<number | null>(null);
  const holdRef = useRef(false);
  holdRef.current = Boolean(drag || pendingMove || pieceDrag);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const memberGroupsRef = useRef(memberGroups);
  memberGroupsRef.current = memberGroups;
  /** This page's server render works the schedule out (not an empty pop-out). */
  const serverRenders = !awaitSnapshot;
  useEffect(() => {
    function leaderElsewhere() {
      // The second screen leaves fetching to a schedule page that is on screen.
      if (!chartOnly) return false;
      for (const p of peersRef.current.values()) if (p.role === "main" && p.visible) return true;
      return false;
    }
    /**
     * Wait for the schedule to arrive another way (the page's refresh, or
     * the other window's snapshot); fetch only if nothing newer than
     * `heardAt` came in time. While the other window says it is still
     * fetching (a slow server), keep waiting for it rather than asking the
     * server a second time.
     */
    function awaitFresh(heardAt: number, delay: number) {
      countGantt("refreshesSkipped");
      if (liveFallback.current != null) window.clearTimeout(liveFallback.current);
      const check = () => {
        liveFallback.current = null;
        if (dataRevRef.current >= heardAt - 250 || holdRef.current) return;
        const p = peerFetchRef.current;
        if (p.until > Date.now() && p.startedAt >= heardAt - 250) {
          liveFallback.current = window.setTimeout(check, Math.max(250, p.until - Date.now()));
          return;
        }
        refreshRef.current();
      };
      liveFallback.current = window.setTimeout(check, delay);
    }
    function onLive(ev: Event) {
      if (holdRef.current) return;
      // Only changes this chart shows (1.30.1): not other projects, not
      // people's sign-ins or notifications.
      const ids = new Set([projectId, ...memberGroupsRef.current.map((g) => g.projectId)]);
      if (!liveEventConcernsGantt((ev as CustomEvent<LiveEvent | undefined>).detail, ids)) return;
      if (document.visibilityState !== "visible") {
        staleRef.current = true;
        countGantt("refreshesSkipped");
        return;
      }
      const heardAt = Date.now();
      if (liveTimer.current != null) window.clearTimeout(liveTimer.current);
      liveTimer.current = window.setTimeout(() => {
        liveTimer.current = null;
        if (serverRenders) {
          awaitFresh(heardAt, SERVER_REFRESH_WAIT_MS);
          return;
        }
        const peer = peerFetchRef.current;
        const peerFresh = peer.until > Date.now() && peer.startedAt >= heardAt - 250;
        if (peerFresh || leaderElsewhere()) {
          awaitFresh(heardAt, peerFresh ? Math.max(1000, peer.until - Date.now()) : 8000);
          return;
        }
        refreshRef.current();
      }, 350);
    }
    function onVisible() {
      if (document.visibilityState !== "visible") return;
      const pending = pendingSnapshotRef.current;
      pendingSnapshotRef.current = null;
      if (pending && pending.rev > dataRevRef.current) {
        dataRevRef.current = pending.rev;
        cidRef.current = pending.cid ?? null;
        applySnapshot(pending.data);
        countGantt("snapshotsApplied");
        staleRef.current = false;
      }
      if (!staleRef.current || holdRef.current) return;
      // The page refreshes on return too (useLiveRefresh): wait for it.
      if (serverRenders) awaitFresh(Date.now(), SERVER_REFRESH_WAIT_MS);
      else refreshRef.current();
    }
    window.addEventListener(LIVE_EVENT_NAME, onLive);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener(LIVE_EVENT_NAME, onLive);
      document.removeEventListener("visibilitychange", onVisible);
      if (liveTimer.current != null) window.clearTimeout(liveTimer.current);
      if (liveFallback.current != null) window.clearTimeout(liveFallback.current);
    };
  }, [projectId, chartOnly, applySnapshot, serverRenders]);

  // The page re-rendered (the live refresh, a resync, a server action).
  // A schedule that changed is shown and passed to the other window. One
  // that did not (a change that does not touch this schedule's data, a
  // resync, this window's own save it already fetched) only marks this
  // window current and tells the other window so: rebuilding rows and
  // links for the same schedule took 200–430 ms at 5k–10k tasks and slowed
  // scrolling (1.32.1). The first render's data is already in state; a drag
  // in progress keeps its rows (the save after the drop reads the plan
  // again).
  function serverSnapshot(): GanttSnapshot {
    return {
      tasks: serverTasks,
      cpm: initialCpm,
      contractDeadlines: initialContractDeadlines,
      baselines: initialBaselines,
      segments: initialSegments ?? {},
      ...(initialOverallocation ? { overallocation: initialOverallocation } : {}),
      ...(initialAtRiskReasons ? { atRiskReasons: initialAtRiskReasons } : {}),
      ...(isMaster
        ? { interfaceLinks: initialInterfaceLinks, cpmOverlay: initialCpmOverlay }
        : {
            linkWarnings: initialLinkWarnings,
            defaultScheduleMode: initialDefaultScheduleMode === "auto" ? "auto" : "manual",
          }),
    };
  }
  // This page's first render: its state is that render's schedule.
  if (serverRenders && !appliedRef.current) {
    appliedRef.current = serverSnapshot();
    cidRef.current = `${originRef.current}:0`;
  }
  const serverSeenRef = useRef(serverTasks);
  useEffect(() => {
    if (!serverRenders || serverSeenRef.current === serverTasks) return;
    serverSeenRef.current = serverTasks;
    if (holdRef.current) return;
    const snap = serverSnapshot();
    const fields = initialFields && !chartOnly ? initialFields : null;
    dataRevRef.current = Date.now();
    staleRef.current = false;
    const held = holdingRef.current;
    const sameSchedule = held != null && sameScheduleData(held, snap);
    if (
      fields &&
      !(
        sameSchedule &&
        sameData(fieldDefs, fields.defs) &&
        sameData(fieldValues?.ids, fields.ids) &&
        sameData(fieldValues?.values, fields.values)
      )
    ) {
      setFieldState(fields, sameSchedule ? tasks : serverTasks);
    }
    if (sameSchedule) {
      countGantt("serverSnapshotsUnchanged");
      const cid = cidRef.current;
      if (cid && showsSnapshot(held, appliedRef.current)) {
        // The other window holds this same schedule if it holds `cid`.
        if (peersRef.current.size && channelRef.current) {
          channelRef.current.postMessage(freshMessage(projectId, originRef.current, dataRevRef.current, cid));
        }
      } else {
        // Edited here since (and saved: the server agrees): this is now
        // the schedule; pass it on, as taking the render would have.
        appliedRef.current = held;
        cidRef.current = `${originRef.current}:${dataRevRef.current}`;
        shareSnapshot(held);
      }
      return;
    }
    countGantt("serverSnapshots");
    cidRef.current = `${originRef.current}:${dataRevRef.current}`;
    applySnapshot(snap);
    shareSnapshot(snap);
    // Only a new server render (new props) matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverTasks, serverRenders]);

  useEffect(() => {
    setSplit(readGanttSplit(projectId));
  }, [projectId]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const data = await getWhatIfAction(
        isMaster ? { masterId: projectId } : { projectId }
      );
      if (cancelled || !data?.scenario) return;
      setWhatIfId(data.scenario.id);
      setWhatIfOverlay(data.overlay);
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId, isMaster]);

  // The draft changed elsewhere (levelling preview, apply, discard): reload
  // it and show the overlay while it moves anything.
  useEffect(() => {
    if (isMaster) return;
    function onWhatIf(ev: Event) {
      const id = (ev as CustomEvent<{ projectId?: string }>).detail?.projectId;
      if (id && id !== projectId) return;
      void getWhatIfAction({ projectId }).then((data) => {
        const moving = data?.scenario
          ? data.overlay.some((o) => o.wouldMove)
          : false;
        setWhatIfId(data?.scenario?.id ?? null);
        setWhatIfOverlay(data?.scenario ? data.overlay : []);
        setWhatIfOn(moving);
      });
    }
    window.addEventListener(WHATIF_REFRESH_EVENT, onWhatIf);
    return () => window.removeEventListener(WHATIF_REFRESH_EVENT, onWhatIf);
  }, [projectId, isMaster]);

  const linesLenRef = useRef(lines.length);
  linesLenRef.current = lines.length;
  const rowHRef = useRef(rowH);
  rowHRef.current = rowH;
  useEffect(() => {
    const panes = [tablePane.current, chartPane.current].filter(
      (el): el is HTMLDivElement => Boolean(el)
    );
    if (!panes.length) return;
    const ro = new ResizeObserver(() => noteVirt());
    for (const el of panes) ro.observe(el);
    noteVirt();
    return () => {
      ro.disconnect();
      if (virtRaf.current != null) {
        window.cancelAnimationFrame(virtRaf.current);
        virtRaf.current = null;
      }
    };
    // noteVirt reads the panes and refs, never render state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chartOnly, dockedToPopout, lines.length, rowH, timelineW]);

  function syncPaneScroll(
    source: HTMLDivElement,
    target: HTMLDivElement | null
  ) {
    if (!target || syncingScroll.current) return;
    syncingScroll.current = true;
    target.scrollTop = source.scrollTop;
    syncingScroll.current = false;
  }

  /**
   * Note the scroll position (once per frame). State changes only when the
   * drawn rows or timeline slice must move (bucketed, gantt-viewport.ts),
   * so most scroll frames cost React nothing.
   */
  function noteVirt() {
    if (virtRaf.current != null) return;
    virtRaf.current = window.requestAnimationFrame(() => {
      virtRaf.current = null;
      measureViewport();
    });
  }

  function measureViewport() {
    const v = tablePane.current ?? chartPane.current;
    if (!v) return;
    const rows = bucketedRowWindow({
      scrollTop: v.scrollTop,
      viewportHeight: v.clientHeight,
      rowCount: linesLenRef.current,
      rowHeight: rowHRef.current,
    });
    setRowWin((prev) => (prev.start === rows.start && prev.end === rows.end ? prev : rows));
    const c = chartPane.current;
    if (c) {
      // Snapped steps (gantt-virtual.ts), so most frames change nothing.
      const next = horizontalWindow(c.scrollLeft, c.clientWidth);
      setHWin((prev) => (prev.from === next.from && prev.to === next.to ? prev : next));
    }
  }

  /** Scroll the chart (and table) so a line shows, near the top third. */
  const revealLine = useCallback((taskId: string, opts?: { horizontal?: boolean; flash?: boolean }) => {
    requestAnimationFrame(() => {
      // Read after the frame: a folded summary just opened has its rows now.
      const idx = lineIndexRef.current.get(taskId);
      const pane = tablePane.current ?? chartPane.current;
      const h = rowHRef.current;
      if (pane && idx !== undefined) {
        const viewTop = pane.scrollTop;
        const viewBottom = viewTop + pane.clientHeight - HEAD_H;
        const y = idx * h;
        if (y < viewTop || y + h > viewBottom) {
          pane.scrollTop = scrollTopForIndex(idx, pane.clientHeight, h);
        }
      }
      if (opts?.horizontal) {
        const c = chartPane.current;
        const left = barLeftRef.current(taskId);
        if (c && left != null && (left < c.scrollLeft || left > c.scrollLeft + c.clientWidth - 80)) {
          c.scrollLeft = scrollLeftFor(left, c.clientWidth, 0.15);
        }
      }
      noteVirt();
      if (opts?.flash) setFlashId(taskId);
    });
    // noteVirt and the refs never change identity in a way that matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  /** The schedule window told this one how its outline is folded. */
  const gotCollapseRef = useRef(false);
  /** The line the studio just jumped to (a brief ring). */
  const [flashId, setFlashId] = useState<string | null>(null);
  useEffect(() => {
    if (!flashId) return;
    const t = window.setTimeout(() => setFlashId(null), 1700);
    return () => window.clearTimeout(t);
  }, [flashId]);

  useEffect(() => {
    const origin = originRef.current;
    const ch = openGanttChannel(projectId, popoutKind);
    channelRef.current = ch;
    if (!ch) {
      if (awaitingRef.current) refreshRef.current({ resetCollapse: true });
      return;
    }
    const role = chartOnly ? "popout" : "main";
    const anyMain = () => [...peersRef.current.values()].some((p) => p.role === "main");
    const sayPresence = () =>
      ch.postMessage(presenceMessage(projectId, origin, role, document.visibilityState === "visible"));
    const onMessage = (ev: MessageEvent) => {
      const msg = parseGanttSync(ev.data, projectId);
      if (!msg || msg.origin === origin) return;
      if (msg.type === "hello") {
        peersRef.current.set(msg.origin, { role: "popout", visible: true });
        if (!chartOnly) {
          setPopoutLive(true);
          sayPresence();
          ch.postMessage(selectMessage(projectId, origin, selectedRef.current));
          ch.postMessage(
            collapseMessage(projectId, origin, collapsedRef.current)
          );
        }
        return;
      }
      if (msg.type === "bye") {
        const was = peersRef.current.get(msg.origin);
        peersRef.current.delete(msg.origin);
        if (chartOnly) setMainLinked(anyMain());
        else if (was?.role !== "main") setPopoutLive(false);
        return;
      }
      if (msg.type === "presence") {
        const known = peersRef.current.has(msg.origin);
        peersRef.current.set(msg.origin, { role: msg.role, visible: msg.visible });
        if (chartOnly && msg.role === "main") setMainLinked(true);
        // A schedule window that just appeared hears that this second screen is open.
        if (!known && chartOnly && msg.role === "main") sayPresence();
        return;
      }
      if (msg.type === "want") {
        peersRef.current.set(msg.origin, peersRef.current.get(msg.origin) ?? { role: "popout", visible: true });
        // Only a window that holds the schedule answers (not one still waiting).
        if (awaitingRef.current || !holdingRef.current) return;
        // Named only while this window shows that schedule unedited.
        const cid = showsSnapshot(holdingRef.current, appliedRef.current) ? cidRef.current : null;
        ch.postMessage(snapshotMessage(projectId, origin, dataRevRef.current, holdingRef.current, cid));
        countGantt("snapshotsSent");
        return;
      }
      if (msg.type === "fetching") {
        peerFetchRef.current = { startedAt: Date.now(), until: msg.until };
        return;
      }
      if (msg.type === "snapshot") {
        peerFetchRef.current = { startedAt: 0, until: 0 };
        // The first snapshot always lands; later ones only when newer.
        if (!awaitingRef.current && msg.rev <= dataRevRef.current) return;
        if (document.visibilityState !== "visible" && !awaitingRef.current) {
          pendingSnapshotRef.current = { rev: msg.rev, cid: msg.cid, data: msg.data };
          return;
        }
        const first = awaitingRef.current;
        dataRevRef.current = Math.max(dataRevRef.current, msg.rev);
        cidRef.current = msg.cid ?? null;
        applySnapshot(msg.data, { resetCollapse: first && !gotCollapseRef.current });
        staleRef.current = false;
        countGantt("snapshotsApplied");
        return;
      }
      if (msg.type === "fresh") {
        // The other window's page re-rendered with the schedule it already
        // showed. If this window shows that same schedule, unedited, it is
        // current too: no fetch. Otherwise it waits for a snapshot or
        // fetches as before.
        if (awaitingRef.current || !cidRef.current || cidRef.current !== msg.cid) return;
        if (!showsSnapshot(holdingRef.current, appliedRef.current)) return;
        if (msg.rev > dataRevRef.current) dataRevRef.current = msg.rev;
        staleRef.current = false;
        countGantt("freshApplied");
        return;
      }
      if (msg.type === "collapse") {
        gotCollapseRef.current = true;
        setCollapsed((prev) =>
          collapseIdsEqual(prev, msg.ids) ? prev : new Set(msg.ids)
        );
        return;
      }
      if (chartOnly && !followMainRef.current) return;
      const taskId = msg.taskId;
      setSelected(taskId);
      if (taskId) revealLine(taskId, { horizontal: chartOnly });
    };
    ch.addEventListener("message", onMessage);
    const onVisibility = () => sayPresence();
    document.addEventListener("visibilitychange", onVisibility);
    sayPresence();
    let waitTimer: number | null = null;
    if (chartOnly) {
      ch.postMessage(helloMessage(projectId, origin));
      if (awaitingRef.current) {
        ch.postMessage(wantMessage(projectId, origin));
        // No schedule window answered: fetch from the server instead.
        waitTimer = window.setTimeout(() => {
          waitTimer = null;
          if (awaitingRef.current) refreshRef.current({ resetCollapse: true });
        }, 1500);
      }
      const onPageHide = () => ch.postMessage(byeMessage(projectId, origin));
      window.addEventListener("pagehide", onPageHide);
      window.addEventListener("beforeunload", onPageHide);
      return () => {
        onPageHide();
        if (waitTimer != null) window.clearTimeout(waitTimer);
        window.removeEventListener("pagehide", onPageHide);
        window.removeEventListener("beforeunload", onPageHide);
        document.removeEventListener("visibilitychange", onVisibility);
        ch.removeEventListener("message", onMessage);
        ch.close();
        if (channelRef.current === ch) channelRef.current = null;
      };
    }
    // The schedule window says goodbye too, so the second screen knows it
    // fetches its own updates from now on.
    const onMainHide = () => ch.postMessage(byeMessage(projectId, origin));
    window.addEventListener("pagehide", onMainHide);
    return () => {
      onMainHide();
      window.removeEventListener("pagehide", onMainHide);
      document.removeEventListener("visibilitychange", onVisibility);
      ch.removeEventListener("message", onMessage);
      ch.close();
      if (channelRef.current === ch) channelRef.current = null;
    };
    // applySnapshot / revealLine are stable; the rest is read through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, chartOnly, popoutKind]);

  useEffect(() => {
    selectedRef.current = selected;
    channelRef.current?.postMessage(
      selectMessage(projectId, originRef.current, selected)
    );
  }, [selected, projectId]);

  useEffect(() => {
    collapsedRef.current = collapsed;
    if (chartOnly) return;
    channelRef.current?.postMessage(
      collapseMessage(projectId, originRef.current, collapsed)
    );
  }, [collapsed, projectId, chartOnly]);

  useEffect(() => {
    if (chartOnly) return;
    const tick = window.setInterval(() => {
      if (heldGanttPopout(projectId, popoutKind) === null) setPopoutLive(false);
    }, 400);
    return () => window.clearInterval(tick);
  }, [projectId, chartOnly, popoutKind]);

  useEffect(() => {
    if (chartOnly) return;
    publishGanttDocked(dockedToPopout);
    return () => publishGanttDocked(false);
  }, [dockedToPopout, chartOnly]);

  // ---- Planning studio (second screen, 1.25): zoom, fit, find, baseline.
  // View only: nothing here changes a date, a link or a calculation.

  /** Apply a scroll a studio zoom / fit asked for, once the new layout is in. */
  useLayoutEffect(() => {
    const p = pendingScrollRef.current;
    const el = chartPane.current;
    if (!p || !el) return;
    pendingScrollRef.current = null;
    if (p.kind === "focus") scrollToFocus();
    else if (p.kind === "anchor") {
      el.scrollLeft = anchoredScrollLeft({ anchorDay: p.day, anchorOffset: p.offset, rangeStart: range.start, px });
    } else {
      el.scrollLeft = scrollLeftFor((p.day - range.start) * px, el.clientWidth, p.margin);
    }
    // Move the drawn slice now, so the new scroll never paints empty.
    measureViewport();
  });

  /** Zoom to any px per day, keeping the day under the pointer (or the centre) still. */
  const zoomTo = useCallback(
    (nextPx: number, anchorClientX?: number) => {
      const target = clampPxPerDay(nextPx);
      if (Math.abs(target - px) < 1e-4) return;
      const el = chartPane.current;
      if (el) {
        const offset =
          anchorClientX != null ? anchorClientX - el.getBoundingClientRect().left : el.clientWidth / 2;
        pendingScrollRef.current = { kind: "anchor", day: range.start + (el.scrollLeft + offset) / px, offset };
      }
      setCustomPx(target);
    },
    [px, range.start]
  );
  const zoomPreset = useCallback(
    (z: GanttZoom) => {
      const el = chartPane.current;
      if (customPx == null && z === zoom) return;
      if (el) {
        const offset = el.clientWidth / 2;
        pendingScrollRef.current = { kind: "anchor", day: range.start + (el.scrollLeft + offset) / px, offset };
      }
      if (z !== zoom) skipFocusRef.current = true;
      setCustomPx(null);
      setZoom(z);
    },
    [customPx, zoom, range.start, px]
  );

  /** Fit a span of days across the chart (a little room each side). */
  const fitSpan = useCallback(
    (span: Span | null, margin = 0.04) => {
      const el = chartPane.current;
      if (!span || !el) return;
      const next = fitPxPerDay(span.end - span.start + 1, el.clientWidth, margin);
      if (Math.abs(next - px) < 1e-4) {
        el.scrollLeft = scrollLeftFor(x(span.start), el.clientWidth, margin);
        return;
      }
      pendingScrollRef.current = { kind: "fit", day: span.start, margin };
      setCustomPx(next);
    },
    [px, x]
  );
  /** The selected task's top-level summary (its phase), or the task itself. */
  const phaseOf = useCallback(
    (taskId: string) => {
      let cur = taskId;
      const seen = new Set<string>();
      for (;;) {
        const parent = taskById.get(cur)?.parent_id ?? null;
        if (!parent || seen.has(parent) || !taskById.has(parent)) return cur;
        seen.add(parent);
        cur = parent;
      }
    },
    [taskById]
  );
  const studioFit = useCallback(
    (kind: StudioFit) => {
      if (kind === "project") {
        if (stats.start === null || stats.end === null) return;
        fitSpan({ start: stats.start, end: stats.end });
        return;
      }
      if (!selected) return;
      const id = kind === "phase" ? phaseOf(selected) : selected;
      const span = rowById.get(id)?.span ?? null;
      fitSpan(span, kind === "task" ? 0.2 : 0.04);
      revealLine(id);
    },
    [stats.start, stats.end, fitSpan, selected, phaseOf, rowById, revealLine]
  );

  /** Select a task anywhere in the outline: open folded summaries above it, scroll to it. */
  const revealTask = useCallback(
    (taskId: string, opts?: { select?: boolean }) => {
      const above: string[] = [];
      const seen = new Set<string>();
      let cur = taskById.get(taskId)?.parent_id ?? null;
      while (cur && !seen.has(cur)) {
        seen.add(cur);
        above.push(cur);
        cur = taskById.get(cur)?.parent_id ?? null;
      }
      const t = taskById.get(taskId);
      if (isMaster && t?.project_id) above.push(masterProjectGroupId(t.project_id));
      if (above.some((id) => collapsed.has(id))) {
        setCollapsed((prev) => {
          const next = new Set(prev);
          for (const id of above) next.delete(id);
          return next;
        });
      }
      // Selecting opens the task's panel over the chart.
      if (opts?.select !== false) setSelected(taskId);
      revealLine(taskId, { horizontal: true, flash: true });
    },
    [taskById, isMaster, collapsed, revealLine]
  );

  // "Look at the Gantt" in a planning dialog: the changes can be months from
  // today, so go to the first task the overlay moves (1.57).
  useEffect(() => {
    if (isMaster) return;
    const onShow = (ev: Event) => {
      const id = (ev as CustomEvent<{ projectId?: string }>).detail?.projectId;
      if (id && id !== projectId) return;
      const first = whatIfOverlay
        .filter((o) => o.wouldMove && taskById.has(o.task_id))
        .map((o) => ({ id: o.task_id, at: taskById.get(o.task_id)!.start_date ?? o.start }))
        .sort((a, b) => a.at.localeCompare(b.at))[0];
      if (first) revealTask(first.id, { select: false });
    };
    window.addEventListener(WHATIF_SHOW_EVENT, onShow);
    return () => window.removeEventListener(WHATIF_SHOW_EVENT, onShow);
  }, [isMaster, projectId, whatIfOverlay, taskById, revealTask]);

  /** Find by WBS (from its start) or name; WBS matches first. Second screen only. */
  const searchIndex = useMemo(
    () =>
      chartOnly
        ? allRows.map((r) => ({ row: r, wbs: r.wbs.toLowerCase(), name: r.task.title.toLowerCase() }))
        : [],
    [chartOnly, allRows]
  );
  const studioSearch = useCallback(
    (q: string): StudioSearchHit[] => {
      const needle = q.toLowerCase();
      const byWbs: GanttRow[] = [];
      const byName: GanttRow[] = [];
      for (const { row, wbs, name } of searchIndex) {
        if (wbs.startsWith(needle)) byWbs.push(row);
        else if (byName.length < 60 && name.includes(needle)) byName.push(row);
        if (byWbs.length >= 60) break;
      }
      return [...byWbs, ...byName].slice(0, 60).map((r) => ({
        id: r.task.id,
        wbs: r.wbs,
        title: r.task.title,
        start: r.span ? dayToIso(r.span.start) : null,
        end: r.span ? dayToIso(r.span.end) : null,
        critical: isCritical(r.task.id),
        summary: r.hasChildren,
      }));
    },
    [searchIndex, isCritical]
  );
  const studioPick = useCallback((hit: StudioSearchHit) => revealTask(hit.id), [revealTask]);

  /** Activities finishing after the baseline compared against, in outline order. */
  const slippedIds = useMemo(() => {
    if (!chartOnly || !showBaseline) return [];
    const out: string[] = [];
    for (const r of allRows) {
      if (r.hasChildren) continue;
      const t = r.task;
      const base = baselineById.get(t.id);
      if (!base?.end_date || !t.end_date || !baselineDatesMoved(t, base)) continue;
      if (isoToDay(t.end_date) > isoToDay(base.end_date)) out.push(t.id);
    }
    return out;
  }, [chartOnly, showBaseline, allRows, baselineById]);
  const nextSlip = useCallback(() => {
    if (!slippedIds.length) return;
    const at = selected ? slippedIds.indexOf(selected) : -1;
    revealTask(slippedIds[(at + 1) % slippedIds.length]!);
  }, [slippedIds, selected, revealTask]);

  /** One bar per line for the overview strip (second screen, while it is open). */
  const minimapBars = useMemo<(MinimapBar | null)[] | null>(() => {
    if (!chartOnly || !minimapOpen) return null;
    return lines.map((l): MinimapBar | null => {
      if (l.kind === "task") {
        const sp = l.row.span;
        if (!sp) return null;
        const t = l.row.task;
        const tone: MinimapBar["tone"] = l.row.hasChildren
          ? "summary"
          : l.row.milestone
            ? "milestone"
            : showCritical && isCritical(t.id)
              ? "critical"
              : t.status === "done"
                ? "done"
                : "task";
        return { start: sp.start, end: sp.end, tone };
      }
      if (l.kind === "package" && l.span) return { start: l.span.start, end: l.span.end, tone: "summary" };
      return null;
    });
  }, [chartOnly, minimapOpen, lines, showCritical, isCritical]);

  // Ctrl / ⌘ + wheel zooms about the pointer (one zoom per frame).
  const zoomToRef = useRef(zoomTo);
  zoomToRef.current = zoomTo;
  useEffect(() => {
    if (!chartOnly) return;
    const el = chartPane.current;
    if (!el) return;
    let factor = 1;
    let atX = 0;
    let raf: number | null = null;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      factor *= Math.exp(-Math.max(-120, Math.min(120, e.deltaY)) * 0.0025);
      atX = e.clientX;
      if (raf != null) return;
      raf = window.requestAnimationFrame(() => {
        raf = null;
        const f = factor;
        factor = 1;
        flushSync(() => zoomToRef.current(pxRef.current * f, atX));
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
      if (raf != null) window.cancelAnimationFrame(raf);
    };
  }, [chartOnly, dockedToPopout]);

  // Keys on the second screen: / find, + / − zoom, 0 fit project, F fit task, T today.
  const [searchFocusKey, setSearchFocusKey] = useState(0);
  const studioKeysRef = useRef({ zoomTo, studioFit, scrollToToday });
  studioKeysRef.current = { zoomTo, studioFit, scrollToToday };
  useEffect(() => {
    if (!chartOnly) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, select, [contenteditable='true'], [role='menu'], [role='dialog'], [role='listbox']")) {
        return;
      }
      const k = studioKeysRef.current;
      switch (e.key) {
        case "/":
          setSearchFocusKey((n) => n + 1);
          break;
        case "+":
        case "=":
          k.zoomTo(pxRef.current * 1.5);
          break;
        case "-":
        case "_":
          k.zoomTo(pxRef.current / 1.5);
          break;
        case "0":
          k.studioFit("project");
          break;
        case "f":
        case "F":
          k.studioFit("task");
          break;
        case "t":
        case "T":
          k.scrollToToday();
          break;
        default:
          return;
      }
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [chartOnly]);

  // The second screen keeps its own view per browser (zoom, density, links,
  // baseline, overview), apart from the schedule page's.
  const studioKey = `pm-tu:gantt-studio-view:${variant}:${projectId}`;
  const [studioReadyFor, setStudioReadyFor] = useState<string | null>(null);
  useEffect(() => {
    if (!chartOnly) return;
    try {
      const raw = window.localStorage.getItem(studioKey);
      if (raw) {
        const p = JSON.parse(raw) as Record<string, unknown>;
        const v = parseViewSettings(p);
        if (typeof p.zoom === "string" && p.zoom in ZOOM_DAY_PX) setZoom(v.zoom);
        if (typeof p.px === "number" && Number.isFinite(p.px)) {
          setCustomPx(clampPxPerDay(p.px));
          pendingScrollRef.current = { kind: "focus" };
        }
        if (isGanttDensity(p.density)) setDensity(p.density);
        if (typeof p.deps === "boolean") setShowDeps(p.deps);
        if (typeof p.links === "string") setLinkMode(v.links);
        if (typeof p.trace === "string") setLinkTrace(v.trace);
        if (typeof p.linkStyle === "string") setLinkStyle(v.linkStyle);
        if (typeof p.critical === "boolean") setShowCritical(p.critical);
        if (typeof p.baseline === "boolean") setShowBaseline(p.baseline);
        if (typeof p.baselinePick === "string") setBaselinePick(p.baselinePick);
        if (typeof p.packageLevel === "number") setPackageLevel(Math.min(3, Math.max(1, Math.round(p.packageLevel))));
        if (typeof p.minimap === "boolean") setMinimapOpen(p.minimap);
        if (typeof p.follow === "boolean") setFollowMain(p.follow);
      }
    } catch {
      /* private window / blocked storage: defaults are fine */
    }
    setStudioReadyFor(studioKey);
  }, [chartOnly, studioKey]);
  useEffect(() => {
    if (!chartOnly || studioReadyFor !== studioKey) return;
    try {
      window.localStorage.setItem(
        studioKey,
        JSON.stringify({
          zoom,
          px: customPx,
          density,
          deps: showDeps,
          links: linkMode,
          trace: linkTrace,
          linkStyle,
          critical: showCritical,
          baseline: showBaseline,
          baselinePick,
          packageLevel,
          minimap: minimapOpen,
          follow: followMain,
        })
      );
    } catch {
      /* ignore */
    }
  }, [
    chartOnly,
    studioReadyFor,
    studioKey,
    zoom,
    customPx,
    density,
    showDeps,
    linkMode,
    linkTrace,
    linkStyle,
    showCritical,
    showBaseline,
    baselinePick,
    packageLevel,
    minimapOpen,
    followMain,
  ]);

  function onSplitPointerDown(e: ReactPointerEvent<HTMLButtonElement>) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setSplitDragging(true);
  }

  function onSplitPointerMove(e: ReactPointerEvent<HTMLButtonElement>) {
    if (!splitDragging && e.buttons === 0) return;
    const el = splitRoot.current;
    if (!el) return;
    setSplit(
      splitFromPointer(
        e.clientX,
        el.getBoundingClientRect().left,
        el.clientWidth
      )
    );
  }

  function onSplitPointerUp(e: ReactPointerEvent<HTMLButtonElement>) {
    const el = splitRoot.current;
    const next = el
      ? splitFromPointer(
          e.clientX,
          el.getBoundingClientRect().left,
          el.clientWidth
        )
      : split;
    setSplit(next);
    writeGanttSplit(projectId, next);
    setSplitDragging(false);
  }

  function resetSplit() {
    setSplit(GANTT_SPLIT_DEFAULT);
    writeGanttSplit(projectId, GANTT_SPLIT_DEFAULT);
  }

  function toggle(id: string) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function overlayShift(task: Task, deltaDays: number, mode: DragMode = "move") {
    const scenarioId = whatIfIdRef.current ?? whatIfId;
    if (!scenarioId || !task.start_date || !deltaDays) return;
    const next = draggedDates(task, deltaDays, mode);
    if (!next) return;
    const startDate = next.start;
    const endDate = next.end;
    start(async () => {
      const res = await setWhatIfDateAction({
        scenarioId,
        taskId: task.id,
        start_date: startDate,
        end_date: endDate,
      });
      if (res.ok) {
        setWhatIfOverlay(res.overlay);
        setNotice(
          `What-if overlay on “${task.title}” → ${formatDay(isoToDay(startDate))} (stored dates unchanged)`
        );
      } else {
        setNotice(`Could not overlay “${task.title}”`);
      }
    });
  }

  /** What automatic scheduling did after a date change, for the notice. */
  function autoWords(res: { held?: string | null; rescheduled?: readonly Task[] }) {
    const parts: string[] = [];
    if (res.held) parts.push(`automatic, so it now starts no earlier than ${formatDay(isoToDay(res.held))}`);
    const n = res.rescheduled?.length ?? 0;
    if (n) parts.push(`${n} automatic task${n === 1 ? "" : "s"} followed`);
    return parts.length ? ` · ${parts.join(" · ")}` : "";
  }

  /**
   * The tasks as just saved, with their new versions. The refresh that follows
   * can take a moment; until it landed, a second drag of the same bar was
   * refused as someone else's change (1.57.1).
   */
  function takeSaved(res: { task: Task; rescheduled?: readonly Task[] }) {
    setTasks((list) =>
      applyTaskUndoResult(list, { upsert: [...(res.rescheduled ?? []), res.task], removeIds: [] })
    );
  }

  /** Edge drag: new start or new finish only, same reason/undo/shift flow. */
  function resizeDates(task: Task, deltaDays: number, mode: "start" | "end", reason: string) {
    const next = draggedDates(task, deltaDays, mode);
    if (!next || !task.start_date || !task.end_date) return;
    setTasks((list) =>
      list.map((t) =>
        t.id === task.id ? { ...t, start_date: next.start, end_date: next.end } : t
      )
    );
    start(async () => {
      const res = await resizeTaskDatesAction({
        taskId: task.id,
        start_date: next.start,
        end_date: next.end!,
        version: task.version,
        reason,
      });
      if (res.ok) {
        takeSaved(res);
        recordUndo({
          kind: "dates",
          label: `Dates · ${task.title}`,
          source: "gantt",
          items: [{ taskId: task.id, start_date: task.start_date, end_date: task.end_date }],
        });
      } else if (isConflictResult(res)) {
        setConflictLabel(task.title);
        setConflictOpen(true);
      }
      setNotice(
        res.ok
          ? `${mode === "start" ? "Start" : "Finish"} of “${task.title}” → ${formatDay(isoToDay(mode === "start" ? next.start : next.end!))}${autoWords(res)}`
          : `Could not change “${task.title}” (${res.message})`
      );
      if (res.ok && res.successorShifts.length) {
        setShiftOffer({ taskId: task.id, title: task.title, reason, shifts: res.successorShifts });
      }
      refresh();
    });
  }

  function reschedule(task: Task, deltaDays: number, reason: string) {
    if (!task.start_date || !deltaDays) return;
    const startDate = dayToIso(isoToDay(task.start_date) + deltaDays);
    const endDate = task.end_date
      ? dayToIso(isoToDay(task.end_date) + deltaDays)
      : null;
    setTasks((list) =>
      list.map((t) =>
        t.id === task.id
          ? { ...t, start_date: startDate, end_date: endDate }
          : t
      )
    );
    start(async () => {
      const res = await rescheduleTaskAction({
        taskId: task.id,
        start_date: startDate,
        version: task.version,
        reason,
      });
      if (res.ok) {
        takeSaved(res);
        recordUndo({
          kind: "dates",
          label: `Dates · ${task.title}`,
          source: "gantt",
          items: [
            {
              taskId: task.id,
              start_date: task.start_date,
              end_date: task.end_date,
            },
          ],
        });
      } else if (isConflictResult(res)) {
        setConflictLabel(task.title);
        setConflictOpen(true);
      }
      setNotice(
        res.ok
          ? `Moved “${task.title}” to ${formatDay(isoToDay(startDate))}${autoWords(res)}`
          : `Could not move “${task.title}” (${res.message})`
      );
      if (res.ok && res.successorShifts.length) {
        setShiftOffer({
          taskId: task.id,
          title: task.title,
          reason,
          shifts: res.successorShifts,
        });
      }
      refresh();
    });
  }

  function onBarPointerDown(e: ReactPointerEvent<HTMLElement>, row: GanttRow) {
    if (e.button !== 0) return;
    const draggable =
      canEdit &&
      !row.hasChildren &&
      !!row.task.start_date &&
      !row.task.date_locked;
    if (!draggable) return;
    const target = e.target as HTMLElement;
    const handle = target
      .closest("[data-gantt-handle]")
      ?.getAttribute("data-gantt-handle");
    // A later piece of a split task: drag it to widen (or close) the pause before it.
    const piece = Number(
      target.closest("[data-gantt-piece]")?.getAttribute("data-gantt-piece") ?? -1
    );
    if (!handle && piece >= 1 && !whatIfOn && segments[row.task.id]?.[piece]) {
      e.currentTarget.setPointerCapture(e.pointerId);
      setPieceDrag({ id: row.task.id, index: piece, originX: e.clientX, delta: 0 });
      return;
    }
    const mode: DragMode =
      (handle === "start" || handle === "end") && row.task.end_date ? handle : "move";
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ id: row.task.id, originX: e.clientX, delta: 0, mode });
  }

  function onBarPointerMove(e: ReactPointerEvent<HTMLElement>) {
    if (pieceDrag) {
      const delta = Math.round((e.clientX - pieceDrag.originX) / px);
      if (delta !== pieceDrag.delta) setPieceDrag({ ...pieceDrag, delta });
      if (Math.abs(e.clientX - pieceDrag.originX) > 3) setHover(null);
      return;
    }
    if (!drag) return;
    const delta = Math.round((e.clientX - drag.originX) / px);
    if (delta !== drag.delta) setDrag({ ...drag, delta });
    if (Math.abs(e.clientX - drag.originX) > 3) setHover(null);
  }

  function onBarPointerUp(e: ReactPointerEvent<HTMLElement>, row: GanttRow) {
    if (pieceDrag && pieceDrag.id === row.task.id) {
      const moved = Math.abs(e.clientX - pieceDrag.originX) > 3;
      const { index, delta } = pieceDrag;
      setPieceDrag(null);
      if (moved) {
        const segs = segments[row.task.id];
        const piece = segs?.[index];
        const prev = segs?.[index - 1];
        if (delta && piece && prev) {
          // Dropped against (or past) the piece before: the two join.
          const to = Math.max(isoToDay(piece.start) + delta, isoToDay(prev.finish) + 1);
          const joins = to === isoToDay(prev.finish) + 1;
          runSegmentOp(
            row.task,
            { kind: "move", index, to: dayToIso(to) },
            joins
              ? `Joined two pieces of “${row.task.title}”`
              : `Moved piece ${index + 1} of “${row.task.title}” to ${formatDay(to)}`
          );
        }
        return;
      }
    }
    if (drag && drag.id === row.task.id) {
      const moved = Math.abs(e.clientX - drag.originX) > 3;
      const delta = drag.delta;
      const mode = drag.mode;
      setDrag(null);
      if (moved) {
        if (delta && draggedDates(row.task, delta, mode)) {
          if (!whatIfOn && !reasonRequired) {
            // No baseline yet (1.33): the move needs no reason.
            if (mode === "move") reschedule(row.task, delta, "");
            else resizeDates(row.task, delta, mode, "");
            return;
          }
          setMoveReason("");
          setPendingMove({ task: row.task, delta, mode });
        }
        return;
      }
    }
    setSelected(row.task.id);
  }

  /** Right-click (or the menu key) on a bar: open its menu at the pointer. */
  function openBarMenu(e: ReactMouseEvent<HTMLElement>, row: GanttRow, barStart: number) {
    if (row.hasChildren || row.milestone) return;
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const keyboard = e.clientX === 0 && e.clientY === 0;
    const cx = keyboard ? rect.left + Math.min(rect.width / 2, 24) : e.clientX;
    const cy = keyboard ? rect.bottom : e.clientY;
    const gap = (e.target as HTMLElement)
      .closest("[data-gantt-gap]")
      ?.getAttribute("data-gantt-gap");
    setHover(null);
    setBarMenu({
      taskId: row.task.id,
      x: cx,
      y: cy,
      day: barStart + Math.floor((cx - rect.left) / px),
      gap: gap ? Number(gap) : null,
    });
  }

  /** The bar's right-click menu: "Split here", "Join pieces", "Open task". */
  function renderBarMenu() {
    const menu = barMenu;
    const task = menu ? taskById.get(menu.taskId) : undefined;
    if (!menu || !task) return null;
    const split = (segments[task.id]?.length ?? 0) >= 2;
    const editable =
      canEdit && !task.date_locked && !task.milestone && !!task.start_date && !!task.end_date;
    const inside =
      !!task.start_date &&
      !!task.end_date &&
      menu.day > isoToDay(task.start_date) &&
      menu.day <= isoToDay(task.end_date);
    const splitWhy = !canEdit
      ? "You can view this schedule but not change it."
      : task.date_locked
        ? "This task's dates are locked."
        : whatIfOn
          ? "Turn what-if off to split tasks."
          : menu.gap != null
            ? "This is a pause already."
            : !inside
              ? "Pick a day after the task's first day."
              : null;
    const item =
      "hover:bg-muted focus-visible:bg-muted flex w-full items-center px-3 py-1.5 text-left text-xs disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none";
    const close = () => setBarMenu(null);
    return (
      <>
        <div
          aria-hidden
          className="fixed inset-0 z-40"
          onPointerDown={close}
          onContextMenu={(e) => {
            e.preventDefault();
            close();
          }}
        />
        <div
          role="menu"
          aria-label={`Actions for ${task.title}`}
          data-testid="gantt-bar-menu"
          className="bg-popover text-popover-foreground border-border fixed z-50 min-w-48 rounded-sm border py-1 shadow-md"
          style={{
            left: Math.min(menu.x, window.innerWidth - 220),
            top: Math.min(menu.y, window.innerHeight - 170),
          }}
          ref={(el) => {
            if (el && !el.contains(document.activeElement)) {
              el.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
            }
          }}
        >
          <button
            type="button"
            role="menuitem"
            className={item}
            data-testid="gantt-menu-split"
            disabled={!editable || !!splitWhy || busy}
            title={splitWhy ?? `The task pauses on ${formatDay(menu.day)} and its later work moves one working day`}
            onClick={() => {
              close();
              runSegmentOp(
                task,
                { kind: "pause", from: dayToIso(menu.day), days: 1, reason: null },
                `Split “${task.title}”: paused on ${formatDay(menu.day)}`
              );
            }}
          >
            Split here
            <span className="text-muted-foreground ml-auto pl-3 tabular-nums">
              {formatDay(menu.day)}
            </span>
          </button>
          {split && menu.gap != null ? (
            <button
              type="button"
              role="menuitem"
              className={item}
              data-testid="gantt-menu-join"
              disabled={!editable || whatIfOn || busy}
              title={whatIfOn ? "Turn what-if off to join pieces." : "Remove this pause; the later work moves in"}
              onClick={() => {
                close();
                runSegmentOp(
                  task,
                  { kind: "join", index: menu.gap! },
                  `Joined two pieces of “${task.title}”`
                );
              }}
            >
              Join pieces
            </button>
          ) : null}
          {linkWarnings[task.id]?.fixable ? (
            <button
              type="button"
              role="menuitem"
              className={item}
              data-testid="gantt-menu-respect-links"
              disabled={!editable || whatIfOn || busy}
              title={
                whatIfOn
                  ? "Turn what-if off to move tasks."
                  : `Move it to ${formatDay(isoToDay(linkWarnings[task.id]!.start))} – ${formatDay(isoToDay(linkWarnings[task.id]!.finish))}, where its links allow`
              }
              onClick={() => {
                close();
                respectLinks(task);
              }}
            >
              Respect links
            </button>
          ) : null}
          <button
            type="button"
            role="menuitem"
            className={item}
            data-testid="gantt-menu-open"
            onClick={() => {
              close();
              setSelected(task.id);
            }}
          >
            Open task
          </button>
        </div>
      </>
    );
  }

  /** One split edit through the audited action; the chart follows. */
  function runSegmentOp(task: Task, op: SegmentOp, done: string) {
    start(async () => {
      const res = await editTaskSegmentsAction({
        taskId: task.id,
        version: task.version,
        op,
      });
      if (!res.ok) {
        if (res.task && res.task.version !== task.version) {
          setConflictLabel(task.title);
          setConflictOpen(true);
        }
        setNotice(`Could not change “${task.title}” (${res.error})`);
        refresh();
        return;
      }
      setTasks((list) => list.map((t) => (t.id === res.task.id ? res.task : t)));
      setSegments((prev) => {
        const next = { ...prev };
        if (res.view.segments.length >= 2) next[task.id] = res.view.segments;
        else delete next[task.id];
        return next;
      });
      setNotice(done);
      if (res.successorShifts.length) {
        setShiftOffer({
          taskId: task.id,
          title: task.title,
          reason: done,
          shifts: res.successorShifts,
        });
      }
      refresh();
    });
  }

  useEffect(() => {
    if (!barMenu) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape") setBarMenu(null);
    };
    const away = () => setBarMenu(null);
    // Close when the person scrolls (wheel, touch) or the page itself moves,
    // not when the Gantt's own panes move. Just after a load, a late layout
    // change (saved views, the what-if state) can narrow the timeline, and
    // the browser then moves the chart by itself: that closed a menu opened a
    // moment before (1.45.1). The menu keeps the task and day it opened on.
    const pageScroll = (e: Event) => {
      const t = e.target;
      if (t === document || t === document.documentElement || t === document.body) away();
    };
    window.addEventListener("keydown", close);
    window.addEventListener("resize", away);
    window.addEventListener("wheel", away, { capture: true, passive: true });
    window.addEventListener("touchmove", away, { capture: true, passive: true });
    window.addEventListener("scroll", pageScroll, true);
    return () => {
      window.removeEventListener("keydown", close);
      window.removeEventListener("resize", away);
      window.removeEventListener("wheel", away, true);
      window.removeEventListener("touchmove", away, true);
      window.removeEventListener("scroll", pageScroll, true);
    };
  }, [barMenu]);

  const lineIndex = useMemo(() => {
    const m = new Map<string, number>();
    lines.forEach((l, i) => {
      if (l.kind === "task") m.set(l.row.task.id, i);
    });
    return m;
  }, [lines]);
  lineIndexRef.current = lineIndex;

  /**
   * Every link: task dependencies, plus interface links on a master. Built
   * from all tasks (not just visible rows) so a chain runs through
   * collapsed or filtered tasks.
   */
  const linkEdges = useMemo(() => {
    const out: GanttLinkEdge[] = [];
    for (const t of tasks) {
      for (const link of dependencyList(t)) {
        out.push({
          key: `${link.depends_on_task_id}>${t.id}`,
          pred: link.depends_on_task_id,
          succ: t.id,
          type: linkType(link),
          lag: linkLag(link),
          lagHours: linkLagHours(link),
          elapsed: linkElapsed(link),
          iface: false,
        });
      }
    }
    for (const l of interfaceLinks) {
      out.push({
        key: `if:${l.pred_task_id}>${l.succ_task_id}`,
        pred: l.pred_task_id,
        succ: l.succ_task_id,
        type: linkType(l),
        lag: linkLag(l),
        iface: true,
      });
    }
    return out;
  }, [tasks, interfaceLinks]);
  const linkGraph = useMemo(() => buildLinkGraph(linkEdges), [linkEdges]);
  const linkByKey = useMemo(
    () => new Map(linkEdges.map((e) => [e.key, e])),
    [linkEdges]
  );
  /** Task → its work package (outline ancestor at `packageLevel`). */
  const packageOf = useMemo(
    () => workPackageResolver((id) => taskById.get(id)?.parent_id ?? null, packageLevel),
    [taskById, packageLevel]
  );

  /**
   * Where every drawable link sits (rows, x extent, critical, between
   * packages), as plain numbers: rebuilt on layout changes (rows, zoom,
   * density, data), never on scroll or hover. Path strings are worked out
   * later, only for links near the viewport. Nothing while the chart is on
   * the second screen.
   */
  const linkIndex = useMemo<LinkSlot[]>(() => {
    if (!showDeps || !chartShown) return [];
    countGantt("linkIndexBuilt");
    const box = (row: GanttRow, idx: number): BarBox => {
      const span = row.span!;
      const y = idx * rowH + rowH / 2;
      if (row.milestone) {
        const cx = x(span.start) + px / 2;
        return { left: cx - 8, right: cx + 8, y };
      }
      const fr = barFrac(row.task, row.hasChildren, (segments[row.task.id]?.length ?? 0) >= 2);
      if (fr) {
        const l = x(span.start + fr.start);
        return { left: l, right: l + Math.max(4, (span.end + fr.end - span.start - fr.start) * px), y };
      }
      const left = x(span.start);
      return { left, right: left + Math.max(px, (span.end - span.start + 1) * px), y };
    };
    const out: LinkSlot[] = [];
    for (const e of linkEdges) {
      const pi = lineIndex.get(e.pred);
      const si = lineIndex.get(e.succ);
      if (pi === undefined || si === undefined || pi === si) continue;
      const pred = rowById.get(e.pred);
      const succ = rowById.get(e.succ);
      if (!pred?.span || !succ?.span) continue;
      const pb = box(pred, pi);
      const sb = box(succ, si);
      const ext = linkXExtent(e.type, pb, sb);
      out.push({
        edge: e,
        pb,
        sb,
        lo: Math.min(pi, si),
        hi: Math.max(pi, si),
        fromRow: pi,
        toRow: si,
        xMin: ext.xMin,
        xMax: ext.xMax,
        critical: !!cpmMap.get(e.pred)?.critical && !!cpmMap.get(e.succ)?.critical,
        cross: isCrossPackage(e, packageOf),
      });
    }
    return out;
  }, [showDeps, chartShown, linkEdges, lineIndex, rowById, x, px, rowH, cpmMap, packageOf, barFrac, segments]);

  /** Tooltip words for a connector: type, lag, both ends' WBS and names. */
  const describeLink = useCallback(
    (key: string): LinkTip | null => {
      const e = linkByKey.get(key);
      if (!e) return null;
      const view = e.iface
        ? interfaceLinks.find((l) => `if:${l.pred_task_id}>${l.succ_task_id}` === e.key)
        : undefined;
      const end = (id: string, other?: { project_code: string; title: string }) => ({
        wbs: rowById.get(id)?.wbs ?? null,
        name: other ? `${other.project_code} · ${other.title}` : (taskById.get(id)?.title ?? "Unknown task"),
      });
      const pred = end(e.pred, view?.pred);
      const succ = end(e.succ, view?.succ);
      const critical =
        showCritical && !!cpmMap.get(e.pred)?.critical && !!cpmMap.get(e.succ)?.critical;
      const cross = !e.iface && isCrossPackage(e, packageOf);
      return {
        key: e.key,
        type: e.type,
        lag: e.lag,
        lagHours: e.lagHours ?? null,
        elapsed: e.elapsed ?? null,
        iface: e.iface,
        critical,
        cross,
        pred,
        succ,
        slack: cpmMap.get(e.succ)?.slack ?? null,
        sentence: relationshipSentence(e.type, e.lag, pred.name, e.lagHours, e.elapsed),
      };
    },
    [linkByKey, interfaceLinks, rowById, taskById, showCritical, cpmMap, packageOf]
  );

  /** Hit test for bundled links (set by the link block; null when none). */
  const linkHitRef = useRef<((x: number, y: number, clientX: number, clientY: number) => void) | null>(null);
  const linkHitRaf = useRef<number | null>(null);
  /** Pointer over the chart rows: find a bundled link under it (rAF-throttled). */
  function onRowsPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    if (!linkHitRef.current || drag || pieceDrag) return;
    if ((e.target as HTMLElement).closest('[role="button"], button')) {
      if (hoverStore.get().link) hoverStore.setLink(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const lx = e.clientX - rect.left;
    const ly = e.clientY - rect.top;
    const cx = e.clientX;
    const cy = e.clientY;
    if (linkHitRaf.current != null) window.cancelAnimationFrame(linkHitRaf.current);
    linkHitRaf.current = window.requestAnimationFrame(() => {
      linkHitRaf.current = null;
      linkHitRef.current?.(lx, ly, cx, cy);
    });
  }

  function renderHover(h: Hover) {
    if (h.kind === "task") {
      const row = rowById.get(h.id);
      if (!row) return null;
      const t = row.task;
      const meta = cpmMap.get(t.id);
      const tone = barTone(t.status, row.span, row.progress, today, t.inactive);
      const st = spanStatsOf(row.span);
      const hoverPauses = pauseLabels(t.id);
      const hoverWork = splitWorkDays(t.id) ?? st.workingDays;
      const preds = (t.dependencies ?? [])
        .map((d) => {
          const title = taskById.get(d.depends_on_task_id)?.title;
          return title ? `${title} (${formatLink(d)})` : null;
        })
        .filter(Boolean) as string[];
      const ifacePreds = interfaceLinks
        .filter((l) => l.succ_task_id === t.id)
        .map(
          (l) =>
            `${l.pred.project_code} ${l.pred.title} (${l.label})`
        );
      const overlay = overlayById.get(t.id);
      const parent = t.parent_id ? taskById.get(t.parent_id) : null;
      const base = baselineById.get(t.id);
      const slip =
        base?.end_date && row.span && t.end_date
          ? row.span.end - isoToDay(base.end_date)
          : null;
      const hoverDeadline = deadlineFor(t);
      const hoverDeadlineStatus = hoverDeadline
        ? deadlineStatus({
            deadline: hoverDeadline.date,
            finish: row.span ? dayToIso(row.span.end) : t.end_date,
            actualFinish: t.actual_finish ?? null,
            done: t.status === "done" || t.progress >= 100,
            calendar: workCalendar,
          })
        : null;
      return (
        <>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-muted-foreground text-[10px] font-semibold tracking-wide uppercase">
                {row.wbs} ·{" "}
                {row.milestone
                  ? "Milestone"
                  : row.hasChildren
                    ? "Summary"
                    : "Task"}
              </p>
              <p className="truncate text-sm font-semibold">{t.title}</p>
            </div>
            <span className={cn("mt-1 size-2.5 shrink-0", TONE_FILL[tone])} />
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
            <dt className="text-muted-foreground">Status</dt>
            <dd>
              {STATUS_LABEL[t.status]}
              {tone === "overdue" ? " · overdue" : ""}
            </dd>
            <dt className="text-muted-foreground">Priority</dt>
            <dd className="capitalize">{t.priority}</dd>
            {isAtRisk(t) ? (
              <>
                <dt className="text-muted-foreground">Risk</dt>
                <dd data-testid="gantt-hover-at-risk">
                  At risk ·{" "}
                  {atRiskReasons[t.id] ?? "late delivery or status pulse"}{" "}
                  (dates unchanged)
                </dd>
              </>
            ) : null}
            <dt className="text-muted-foreground">Assignee</dt>
            <dd>{t.assignee_name ?? "Unassigned"}</dd>
            <dt className="text-muted-foreground">Dates</dt>
            <dd>
              {row.span
                ? `${formatDay(row.span.start)}${!row.hasChildren && t.start_time ? ` ${t.start_time}` : ""} → ${formatDay(row.span.end)}${!row.hasChildren && t.end_time ? ` ${t.end_time}` : ""}`
                : "Not scheduled"}
            </dd>
            <dt className="text-muted-foreground">Duration</dt>
            <dd>
              {st.calendarDays} days · {hoverWork} working
            </dd>
            {hoverPauses.length ? (
              <>
                <dt className="text-muted-foreground">Split</dt>
                <dd data-testid="gantt-hover-pauses">
                  {hoverPauses.map((w, i) => (
                    <span key={i} className="block">
                      {w}
                    </span>
                  ))}
                </dd>
              </>
            ) : null}
            {hoverDeadline ? (
              <>
                <dt className="text-muted-foreground">Deadline</dt>
                <dd data-testid="gantt-hover-deadline">
                  {formatDay(isoToDay(hoverDeadline.date))}
                  {hoverDeadline.source === "contract" ? " (from contract)" : ""}
                  {hoverDeadlineStatus ? ` · ${hoverDeadlineStatus.text}` : ""}
                </dd>
              </>
            ) : null}
            {parent ? (
              <>
                <dt className="text-muted-foreground">Parent</dt>
                <dd className="truncate">{parent.title}</dd>
              </>
            ) : null}
            {preds.length ? (
              <>
                <dt className="text-muted-foreground">Depends on</dt>
                <dd className="truncate">{preds.join(", ")}</dd>
              </>
            ) : null}
            {ifacePreds.length ? (
              <>
                <dt className="text-muted-foreground">Interface</dt>
                <dd className="truncate" data-testid="gantt-hover-interface">
                  {ifacePreds.join(", ")}
                </dd>
              </>
            ) : null}
            {meta ? (
              <>
                <dt className="text-muted-foreground">CPM</dt>
                <dd data-free-float={meta.freeFloat}>
                  {meta.critical
                    ? meta.slack < 0
                      ? `Critical path · ${meta.slack}d total slack`
                      : "Critical path"
                    : `${meta.slack}d total slack`}
                  {` · ${meta.freeFloat}d free float`}
                </dd>
              </>
            ) : null}
            {overlay?.wouldMove && showOverlay ? (
              <>
                <dt className="text-muted-foreground">CPM overlay</dt>
                <dd data-testid="gantt-hover-overlay">
                  {formatDay(isoToDay(overlay.start))} →{" "}
                  {formatDay(isoToDay(overlay.finish))} (stored dates unchanged)
                </dd>
              </>
            ) : null}
            {slip !== null && showBaseline && baselineDatesMoved(t, base) ? (
              <>
                <dt className="text-muted-foreground">Vs baseline</dt>
                <dd>{slip > 0 ? `+${slip}d late` : `${-slip}d early`}</dd>
              </>
            ) : null}
          </dl>
          <ProgressFill
            value={row.progress}
            tone={TONE_PROGRESS[tone]}
            layout="inline"
            label={row.hasChildren ? "Rolled-up progress" : "Progress"}
          />
          <p className="text-muted-foreground text-[10px]">
            Click to open
            {canEdit && !row.hasChildren ? " · drag to move · drag an end to change start or finish" : ""}
          </p>
        </>
      );
    }
    const pkg = packages.find((p) => p.id === h.pkgId);
    if (!pkg) return null;
    if (h.kind === "package") {
      const s = pkgSummaries.get(pkg.id)!;
      return (
        <>
          <div>
            <p className="text-muted-foreground text-[10px] font-semibold tracking-wide uppercase">
              Procurement package · {pkg.method}
            </p>
            <p className="text-sm font-semibold">{pkg.title}</p>
          </div>
          <p className="text-xs">
            {s.span
              ? `${formatDay(s.span.start)} → ${formatDay(s.span.end)}`
              : "Not scheduled"}
            {" · "}
            <StatusChip status={pkg.status} />
          </p>
          <div className="grid grid-cols-8 gap-1">
            {pkg.phases.map((p) => (
              <div key={p.id} className="flex flex-col items-center gap-0.5">
                <span className={cn("h-1.5 w-full", PHASE_FILL[p.status])} />
                <span className="text-[10px] font-bold">{p.id}</span>
              </div>
            ))}
          </div>
          <ProgressFill
            value={s.pct}
            layout="inline"
            label="Package progress"
          />
        </>
      );
    }
    const phase = pkg.phases.find((p) => p.id === h.phaseId);
    if (!phase) return null;
    const span = phaseSpan(phase);
    const st = spanStats(span);
    return (
      <>
        <div>
          <p className="text-muted-foreground text-[10px] font-semibold tracking-wide uppercase">
            {pkg.title} · Phase {phase.id}
          </p>
          <p className="text-sm font-semibold">{phase.name}</p>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
          <dt className="text-muted-foreground">Status</dt>
          <dd className="capitalize">{statusLabel(phase.status)}</dd>
          <dt className="text-muted-foreground">Planned</dt>
          <dd>
            {span ? `${formatDay(span.start)} → ${formatDay(span.end)}` : "—"}
          </dd>
          <dt className="text-muted-foreground">Duration</dt>
          <dd>
            {st.calendarDays} days · {st.workingDays} working
          </dd>
          <dt className="text-muted-foreground">Steps</dt>
          <dd>{phase.steps}</dd>
        </dl>
        <ProgressFill
          value={phase.pct}
          tone={phase.status === "done" ? "success" : "default"}
          layout="inline"
          label="Phase progress"
        />
      </>
    );
  }

  function hoverAt(e: ReactMouseEvent, h: HoverTarget) {
    if (drag) return;
    setHover({ ...h, x: e.clientX, y: e.clientY });
  }

  /** Working days of work of a split task (its pieces); null when unsplit. */
  function splitWorkDays(taskId: string): number | null {
    const segs = segments[taskId];
    return segs && segs.length >= 2 ? segmentWorkDays(segs, segDayTest) : null;
  }

  /** "Paused 12–14 Jan: Rain" for each pause of a split task, in order. */
  function pauseLabels(taskId: string): string[] {
    const segs = segments[taskId];
    if (!segs || segs.length < 2) return [];
    const gaps = segmentGaps(segs, segDayTest);
    const out: string[] = [];
    for (let i = 1; i < segs.length; i++) {
      const g = gaps.find((x) => x.index === i);
      out.push(
        g
          ? pauseLabel(g)
          : pauseLabel({
              start: dayToIso(isoToDay(segs[i - 1]!.finish) + 1),
              finish: dayToIso(isoToDay(segs[i]!.start) - 1),
              reason: segs[i]!.reason ?? null,
            })
      );
    }
    return out;
  }

  /**
   * A split bar's insides: each piece as a bar (progress fills the pieces in
   * order), each pause as a dotted line that names why on hover. Positions
   * are relative to the bar, which spans first start to last finish.
   */
  function splitBarParts(
    pieces: { s: number; e: number }[],
    barStart: number,
    o: {
      taskId: string;
      tone: ReturnType<typeof barTone>;
      live: boolean;
      critical: boolean;
      pct: number;
      pauseWords: string[];
      draggable: boolean;
    }
  ) {
    const total = pieces.reduce((n, p) => n + (p.e - p.s + 1), 0);
    let done = (Math.max(0, Math.min(100, o.pct)) / 100) * total;
    return (
      <>
        {pieces.map((p, i) => {
          const len = p.e - p.s + 1;
          const fill = Math.max(0, Math.min(len, done));
          done -= fill;
          const prev = i > 0 ? pieces[i - 1]! : null;
          const words = o.pauseWords[i - 1] ?? "Paused";
          return (
            <Fragment key={i}>
              {prev && p.s > prev.e + 1 ? (
                <span
                  data-gantt-gap={i}
                  data-testid={`gantt-pause-${o.taskId}-${i}`}
                  title={words}
                  className="absolute inset-y-0"
                  style={{ left: (prev.e + 1 - barStart) * px, width: (p.s - prev.e - 1) * px }}
                >
                  <span
                    aria-hidden
                    className="border-foreground/50 absolute inset-x-0 top-1/2 -translate-y-1/2 border-t-2 border-dotted"
                  />
                </span>
              ) : null}
              <span
                data-gantt-piece={i}
                data-testid={`gantt-piece-${o.taskId}-${i}`}
                title={
                  i > 0 && o.draggable
                    ? `${words}. Drag this piece to widen the pause, or back to join it`
                    : undefined
                }
                className={cn(
                  "border-border bg-muted absolute inset-y-0 overflow-hidden rounded-sm border",
                  o.critical && "border-health-delayed/70",
                  i > 0 && o.draggable && "cursor-ew-resize"
                )}
                style={{ left: (p.s - barStart) * px, width: Math.max(px, len * px) }}
              >
                <span
                  className={cn(
                    "absolute inset-y-0 left-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]",
                    TONE_FILL[o.tone],
                    o.live && styles.fillPulse
                  )}
                  style={{ width: `${(fill / len) * 100}%` }}
                />
              </span>
            </Fragment>
          );
        })}
      </>
    );
  }

  function renderTaskBar(row: GanttRow) {
    if (!row.span) {
      return (
        <span
          className="text-muted-foreground absolute top-1/2 -translate-y-1/2 text-[11px] italic"
          style={{ left: 8 }}
        >
          No dates
        </span>
      );
    }
    const t = row.task;
    const meta = cpmMap.get(t.id);
    const tone = barTone(t.status, row.span, row.progress, today, t.inactive);
    const dragging =
      drag?.id === t.id
        ? { delta: drag.delta, mode: drag.mode }
        : pendingMove?.task.id === t.id
          ? { delta: pendingMove.delta, mode: pendingMove.mode }
          : null;
    const dragDelta = dragging?.delta ?? 0;
    let barStart = row.span.start;
    let barEnd = row.span.end;
    if (dragging?.mode === "start") barStart = Math.min(barStart + dragDelta, barEnd);
    else if (dragging?.mode === "end") barEnd = Math.max(barEnd + dragDelta, barStart);
    else {
      barStart += dragDelta;
      barEnd += dragDelta;
    }
    // A split task: its pieces as chart days, following any drag.
    const storedPieces =
      !row.milestone && !row.hasChildren ? segments[t.id] : undefined;
    let pieces =
      storedPieces && storedPieces.length >= 2
        ? storedPieces.map((p) => ({ s: isoToDay(p.start), e: isoToDay(p.finish) }))
        : null;
    if (pieces) {
      const last = pieces.length - 1;
      if (dragging?.mode === "start") {
        pieces[0] = { ...pieces[0]!, s: Math.min(barStart, pieces[0]!.e) };
      } else if (dragging?.mode === "end") {
        pieces[last] = { ...pieces[last]!, e: Math.max(barEnd, pieces[last]!.s) };
      } else if (dragDelta) {
        pieces = pieces.map((p) => ({ s: p.s + dragDelta, e: p.e + dragDelta }));
      }
      const pd = pieceDrag?.id === t.id ? pieceDrag : null;
      if (pd && pd.index >= 1 && pd.index <= last) {
        const from = pd.index;
        // Never past the piece before: dragged against it, the two join.
        const k = Math.max(pd.delta, pieces[from - 1]!.e + 1 - pieces[from]!.s);
        pieces = pieces.map((p, i) => (i >= from ? { s: p.s + k, e: p.e + k } : p));
      }
      barStart = pieces[0]!.s;
      barEnd = pieces[last]!.e;
    }
    // Part-day bars (1.25): partial first and last days.
    const fr = barFrac(t, row.hasChildren, Boolean(pieces));
    const left = x(barStart + (fr?.start ?? 0));
    const width = fr
      ? Math.max(4, (barEnd + fr.end - barStart - fr.start) * px)
      : Math.max(px, (barEnd - barStart + 1) * px);
    // Off-screen sideways (a wide timeline): draw nothing for this row now.
    // Its baseline and deadline count too, so a slipped bar's ghost still shows.
    if (hwin.on && !drag && !pendingMove && !pieceDrag) {
      let lo = left - 24;
      let hi = left + width + LABEL_ROOM;
      const b = showBaseline ? baselineById.get(t.id) : undefined;
      if (b?.start_date) lo = Math.min(lo, x(isoToDay(b.start_date)));
      if (b?.end_date) hi = Math.max(hi, x(isoToDay(b.end_date) + 1));
      const dlIso = deadlineFor(t)?.date;
      if (dlIso) {
        lo = Math.min(lo, x(isoToDay(dlIso)));
        hi = Math.max(hi, x(isoToDay(dlIso) + 1));
      }
      const ov = whatIfById.get(t.id) ?? (showOverlay ? overlayById.get(t.id) : undefined);
      if (ov?.start) lo = Math.min(lo, x(isoToDay(ov.start)));
      if (ov && "finish" in ov && ov.finish) hi = Math.max(hi, x(isoToDay(ov.finish) + 1));
      if (!inPxWindow(hwin, lo, hi)) return null;
    }
    const pauseWords = storedPieces && pieces ? pauseLabels(t.id) : [];
    // Deadline: a down-arrow at the end of its day, red once the bar
    // (as dragged) finishes after it.
    const dl = deadlineFor(t);
    const dlDay = dl ? isoToDay(dl.date) : null;
    const dlMissed =
      dlDay != null && barEnd > dlDay && t.status !== "cancelled" && t.status !== "na";
    const deadlineMark =
      dl && dlDay != null ? (
        <span
          role="img"
          data-testid={`gantt-deadline-${t.id}`}
          data-missed={dlMissed ? "true" : "false"}
          aria-label={`Deadline ${formatDay(dlDay)}${dl.source === "contract" ? " (from contract)" : ""}${dlMissed ? ": finishes after it" : ""}`}
          title={`Deadline ${formatDay(dlDay)}${dl.source === "contract" ? " (from contract)" : ""}${dlMissed ? " · finishes after it" : ""}`}
          className={cn(
            "absolute top-0 z-20 -translate-x-1/2",
            dlMissed ? "text-status-delayed" : "text-status-complete"
          )}
          style={{ left: x(dlDay + 1) }}
        >
          <svg width="10" height="7" viewBox="0 0 10 7" aria-hidden className="block">
            <path d="M0 0h10L5 7z" fill="currentColor" />
          </svg>
        </span>
      ) : null;
    // A link these dates break: a warning just before the bar (Respect links
    // is on its right-click menu and in the drawer).
    const linkFix = linkWarnings[t.id];
    const linkMark = linkFix ? (
      <button
        type="button"
        data-testid={`gantt-link-warning-${t.id}`}
        aria-label={`${t.title}: ${linkFix.warnings.map((w) => w.text).join("; ")}`}
        title={`${linkFix.warnings.map((w) => w.text).join("\n")}${
          linkFix.fixable ? "\nRight-click the bar (or open the task) to respect its links." : ""
        }`}
        className="text-status-delayed hover:bg-muted absolute top-1/2 z-20 flex size-4 -translate-x-full -translate-y-1/2 items-center justify-center rounded-sm"
        style={{ left: (row.milestone ? left + px / 2 - 8 : left) - 2 }}
        onClick={() => setSelected(t.id)}
      >
        <TriangleAlert className="size-3" aria-hidden />
      </button>
    ) : null;
    // Edit table (1.33): a dot after the bar or diamond; drag it to the task
    // that comes after this one.
    const linkHandle = (x: number) =>
      entryOn ? (
        <span
          role="button"
          tabIndex={-1}
          data-gantt-handle="link"
          data-testid={`gantt-link-handle-${t.id}`}
          aria-label={`Link from ${t.title}: drag to the task that comes after it`}
          title="Drag to another bar: that task will come after this one"
          className="bg-background border-primary hover:bg-primary absolute top-1/2 z-20 size-3 -translate-y-1/2 cursor-crosshair rounded-full border-2"
          style={{ left: x, touchAction: "none" }}
          onPointerDown={(e) => startLinkDrag(e, t.id)}
          onPointerMove={moveLinkDrag}
          onPointerUp={endLinkDrag}
          onPointerCancel={() => setLinkFrom(null)}
        />
      ) : null;
    const mode = effectiveScheduleMode(t, row.hasChildren);
    // Manual tasks get square ends once the project schedules any task automatically.
    const manualEnds = usesAuto && mode === "manual" && !row.hasChildren;
    const resizable =
      canEdit && !row.hasChildren && !!t.start_date && !!t.end_date && !t.date_locked;
    const pieceDraggable = resizable && !whatIfOn;
    const live = t.status === "in_progress";
    const handlers = {
      onMouseMove: (e: ReactMouseEvent) =>
        hoverAt(e, { kind: "task", id: t.id }),
      onMouseLeave: () => setHover(null),
      onPointerDown: (e: ReactPointerEvent<HTMLElement>) =>
        onBarPointerDown(e, row),
      onPointerMove: onBarPointerMove,
      onPointerUp: (e: ReactPointerEvent<HTMLElement>) =>
        onBarPointerUp(e, row),
      onKeyDown: (e: ReactKeyboardEvent) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          setSelected(t.id);
        }
      },
    };
    const pctLabel = t.status === "na" ? "N/A" : `${row.progress}%`;
    const aria = `${t.title}: ${STATUS_LABEL[t.status]}, ${
      t.status === "na" ? "not applicable" : `${row.progress}% complete`
    }, ${formatDay(row.span.start)}${!row.hasChildren && t.start_time ? ` ${t.start_time}` : ""} to ${formatDay(row.span.end)}${!row.hasChildren && t.end_time ? ` ${t.end_time}` : ""}${
      pieces ? `, split in ${pieces.length} pieces (${pauseWords.join("; ")})` : ""
    }${isAtRisk(t) ? ", at risk" : ""}`;
    const base = showBaseline ? baselineById.get(t.id) : undefined;
    // A summary is compared where it is drawn, not by the dates stored on it.
    const moved = baselineDatesMoved(
      row.hasChildren ? { start_date: dayToIso(row.span.start), end_date: dayToIso(row.span.end) } : t,
      base
    );
    const slipDays =
      moved && base?.end_date && t.end_date
        ? row.span.end - isoToDay(base.end_date)
        : null;
    const slipTag =
      slipDays && slipDays > 0 ? (
        <span className="text-destructive font-extrabold">
          {" "}
          · +{slipDays}d slip
        </span>
      ) : null;
    const baseBar =
      base?.start_date && base.end_date ? (
        <span
          aria-hidden
          className="bg-muted-foreground/60 pointer-events-none absolute bottom-[2px] h-[4px]"
          style={{
            left: x(isoToDay(base.start_date)),
            width: Math.max(
              px,
              (isoToDay(base.end_date) - isoToDay(base.start_date) + 1) * px
            ),
          }}
        />
      ) : null;
    const over = showOverlay ? overlayById.get(t.id) : undefined;
    const whatIf = whatIfById.get(t.id);
    const overlayBar =
      over?.wouldMove ? (
        <span
          aria-hidden
          data-testid={`gantt-cpm-overlay-${t.id}`}
          title={`CPM overlay ${over.start} → ${over.finish} (stored dates unchanged)`}
          className="bg-info pointer-events-none absolute top-[2px] h-[4px]"
          style={{
            left: x(isoToDay(over.start)),
            width: Math.max(
              px,
              (isoToDay(over.finish) - isoToDay(over.start) + 1) * px
            ),
          }}
        />
      ) : null;
    // The what-if draft's dates; a draft split (levelling) shows its pieces.
    const whatIfPieces =
      whatIf?.wouldMove && whatIf.finish
        ? whatIf.segments && whatIf.segments.length >= 2
          ? whatIf.segments
          : [{ start: whatIf.start, finish: whatIf.finish }]
        : null;
    const whatIfBar = whatIfPieces ? (
      <>
        {whatIfPieces.map((p, i) => (
          <span
            key={`${p.start}-${i}`}
            aria-hidden
            data-testid={
              i === 0 ? `gantt-whatif-overlay-${t.id}` : `gantt-whatif-piece-${t.id}-${i}`
            }
            title={`What-if ${withTime(whatIf!.start, whatIf!.timesSet ? whatIf!.startTime : null)} → ${withTime(
              whatIf!.finish,
              whatIf!.timesSet ? whatIf!.finishTime : null
            )}${
              whatIfPieces.length > 1 ? `, in ${whatIfPieces.length} pieces` : ""
            } (stored dates unchanged)`}
            className="bg-health-at-risk pointer-events-none absolute top-[7px] h-[4px]"
            style={{
              left: x(isoToDay(p.start)),
              width: Math.max(px, (isoToDay(p.finish) - isoToDay(p.start) + 1) * px),
            }}
          />
        ))}
      </>
    ) : null;
    const label = (
      <span className="text-muted-foreground pointer-events-none absolute top-1/2 ml-2 -translate-y-1/2 truncate text-[11px] whitespace-nowrap">
        {!isCoarseZoom(scaleZoom) ? t.title : null}
        {t.assignee_name ? (
          <span className="text-foreground/70"> · {t.assignee_name}</span>
        ) : null}
        {slipTag}
      </span>
    );

    if (row.milestone) {
      return (
        <>
          {baseBar}
          {overlayBar}
          {whatIfBar}
          {deadlineMark}
          {linkMark}
          <div
            role="button"
            tabIndex={0}
            aria-label={`Milestone ${aria}`}
            data-schedule-mode={mode}
            className={cn(
              "border-foreground/40 focus-visible:ring-ring absolute top-1/2 z-10 size-3.5 -translate-x-1/2 -translate-y-1/2 rotate-45 cursor-pointer border focus-visible:ring-2 focus-visible:outline-none",
              TONE_FILL[tone],
              showCritical && meta?.critical && "ring-health-delayed ring-1",
              isAtRisk(t) && "outline-health-at-risk outline outline-1"
            )}
            style={{ left: left + px / 2 }}
            {...handlers}
          />
          {linkHandle(left + px / 2 + 10)}
          <span
            className="absolute top-0 h-full"
            style={{ left: left + px / 2 + (entryOn ? 24 : 8) }}
          >
            <span className="relative block h-full">{label}</span>
          </span>
        </>
      );
    }

    if (row.hasChildren) {
      // A manual summary keeps its own dates: its tasks' span is a thin bar
      // under it, with a warning when they run outside its dates.
      const rollup = row.rollup ?? null;
      const outside =
        rollup != null && (rollup.start < row.span.start || rollup.end > row.span.end);
      const rollupWords = rollup
        ? `Its tasks run ${formatDay(rollup.start)} – ${formatDay(rollup.end)}${
            outside ? ", outside its own dates (a manual summary keeps the dates you set)" : ""
          }`
        : "";
      return (
        <>
          {baseBar}
          {overlayBar}
          {whatIfBar}
          {deadlineMark}
          {rollup ? (
            <span
              data-testid={`gantt-rollup-${t.id}`}
              title={rollupWords}
              className={cn(
                "pointer-events-none absolute bottom-[3px] h-[3px]",
                outside ? "bg-status-delayed/70" : "bg-foreground/40"
              )}
              style={{ left: x(rollup.start), width: Math.max(px, (rollup.end - rollup.start + 1) * px) }}
            />
          ) : null}
          {outside ? (
            <span
              role="img"
              data-testid={`gantt-summary-warning-${t.id}`}
              aria-label={`${t.title}: ${rollupWords}`}
              title={rollupWords}
              className="text-status-delayed absolute top-1/2 z-20 flex size-4 -translate-x-full -translate-y-1/2 items-center justify-center"
              style={{ left: left - 2 }}
            >
              <TriangleAlert className="size-3" aria-hidden />
            </span>
          ) : null}
          <div
            role="button"
            tabIndex={0}
            aria-label={`Summary ${aria}`}
            data-schedule-mode={mode}
            className="focus-visible:ring-ring absolute top-1/2 z-10 h-1.5 -translate-y-1/2 cursor-pointer focus-visible:ring-2 focus-visible:outline-none"
            style={{ left, width }}
            {...handlers}
          >
            <span className="bg-foreground/35 absolute inset-0 rounded-full" />
            <span
              className="bg-foreground/75 absolute inset-y-0 left-0 rounded-full"
              style={{ width: `${row.progress}%` }}
            />
          </div>
          <span
            className="absolute top-0 h-full"
            style={{ left: left + width }}
          >
            <span className="relative block h-full">
              <span className="pointer-events-none absolute top-1/2 ml-2 -translate-y-1/2 text-[11px] font-extrabold whitespace-nowrap tabular-nums">
                {row.progress}%
                <span className="text-muted-foreground font-normal">
                  {!isCoarseZoom(scaleZoom) ? ` · ${t.title}` : ""}
                </span>
              </span>
            </span>
          </span>
        </>
      );
    }

    const labelInside = width >= 46 && detail !== "minimal";
    const bar = barMetrics(rowH);
    // Edge handles need room left over to grab the bar itself.
    const handles = resizable && width >= 24;
    return (
      <>
        {baseBar}
        {overlayBar}
        {whatIfBar}
        {deadlineMark}
        {linkMark}
        <div
          role="button"
          tabIndex={0}
          aria-label={aria}
          data-split={pieces ? "true" : undefined}
          data-schedule-mode={mode}
          className={cn(
            "absolute z-10",
            pieces
              ? "rounded-sm"
              : cn("overflow-hidden rounded-[5px] border border-transparent", TONE_TRACK[tone]),
            "soft-hover focus-visible:ring-ring hover:shadow-[var(--elevation-float-hover)] focus-visible:ring-2 focus-visible:outline-none",
            canEdit ? "cursor-grab active:cursor-grabbing" : "cursor-pointer",
            !pieces && showCritical && meta?.critical && "border-status-blocked",
            isAtRisk(t) && "ring-health-at-risk ring-1",
            (tone === "cancelled" || tone === "na") && "opacity-50",
            // Inactive (1.45): a hollow, dashed bar, as Project draws it.
            tone === "inactive" && "border-muted-foreground/60 bg-transparent border-dashed opacity-70",
            live && styles.barPulse,
            dragDelta !== 0 && "ring-primary ring-2"
          )}
          style={{
            left,
            width,
            top: bar.top,
            height: bar.height,
            touchAction: "none",
            // Glow colour per canvas: --gantt-glow / --gantt-glow-risk (globals.css).
            ["--gantt-pulse" as string]: `var(--${tone === "overdue" ? "gantt-glow-risk" : "gantt-glow"})`,
          }}
          {...handlers}
          onContextMenu={(e: ReactMouseEvent<HTMLElement>) => openBarMenu(e, row, barStart)}
        >
          {pieces ? (
            splitBarParts(pieces, barStart, {
              taskId: t.id,
              tone,
              live,
              critical: showCritical && !!meta?.critical,
              pct: t.status === "na" ? 100 : row.progress,
              pauseWords,
              draggable: pieceDraggable,
            })
          ) : (
            <span
              className={cn(
                "absolute inset-y-0 left-0",
                "transition-[width] duration-[var(--motion-duration)] ease-[var(--motion-ease)]",
                TONE_FILL[tone],
                live && styles.fillPulse
              )}
              style={{ width: `${t.status === "na" ? 100 : row.progress}%` }}
            />
          )}
          {manualEnds ? (
            <>
              <span
                aria-hidden
                data-testid={`gantt-manual-end-${t.id}`}
                className="bg-foreground/60 pointer-events-none absolute inset-y-0 left-0 z-10 w-[3px]"
              />
              <span
                aria-hidden
                className="bg-foreground/60 pointer-events-none absolute inset-y-0 right-0 z-10 w-[3px]"
              />
            </>
          ) : null}
          {handles ? (
            <>
              <span
                data-gantt-handle="start"
                data-testid={`gantt-handle-start-${t.id}`}
                title="Drag to change the start date"
                className="hover:bg-primary/50 absolute inset-y-0 left-0 z-20 w-2 cursor-ew-resize"
              />
              <span
                data-gantt-handle="end"
                data-testid={`gantt-handle-end-${t.id}`}
                title="Drag to change the finish date"
                className="hover:bg-primary/50 absolute inset-y-0 right-0 z-20 w-2 cursor-ew-resize"
              />
            </>
          ) : null}
          {labelInside ? (
            <span className="text-foreground pointer-events-none absolute inset-y-0 left-1.5 flex items-center text-[11px] font-extrabold tracking-tight tabular-nums [text-shadow:0_1px_1px_rgba(0,0,0,0.35)]">
              {pctLabel}
            </span>
          ) : null}
        </div>
        {linkHandle(left + width + 3)}
        {detail === "minimal" && !slipTag ? null : (
          <span className="absolute top-0 h-full" style={{ left: left + width }}>
            <span className="relative block h-full">
              {labelInside ? (
                label
              ) : detail === "minimal" ? (
                <span className="pointer-events-none absolute top-1/2 ml-2 -translate-y-1/2 text-[11px] whitespace-nowrap">
                  {slipTag}
                </span>
              ) : (
                <span className="pointer-events-none absolute top-1/2 ml-2 -translate-y-1/2 text-[11px] whitespace-nowrap">
                  <span className="font-extrabold tabular-nums">{pctLabel}</span>
                  <span className="text-muted-foreground">
                    {!isCoarseZoom(scaleZoom) ? ` · ${t.title}` : ""}
                  </span>
                  {slipTag}
                </span>
              )}
            </span>
          </span>
        )}
      </>
    );
  }

  /** One table row: the task cell, then the view's optional columns in order. */
  function gridRow(
    task: ReactNode,
    cells: Record<GanttColumn, ReactNode>,
    taskId?: string,
    /** A Group by header's totals by field key (1.37). */
    totals?: (key: string) => string
  ) {
    return (
      <div
        className="grid h-full items-center text-xs"
        style={{ gridTemplateColumns: tableLayout.template }}
      >
        {task}
        {tableLayout.columns.map((c) => (
          <Fragment key={c}>{cells[c]}</Fragment>
        ))}
        {chartOnly
          ? null
          : shownFields.map((d) =>
              taskId ? (
                <span key={d.key} className="min-w-0 truncate pr-2" data-gantt-field={d.key}>
                  <FieldCell
                    view={fieldCellView(d, fieldValue(taskId, d.key), todayIso)}
                    testId={`gantt-field-${d.key}-${taskId}`}
                  />
                </span>
              ) : totals ? (
                <span key={d.key} className="min-w-0 truncate pr-2 font-semibold tabular-nums" data-gantt-field={d.key}>
                  {totals(d.key)}
                </span>
              ) : (
                <span key={d.key} />
              )
            )}
      </div>
    );
  }

  // ------------------------------------------------------------ Edit table (1.33)

  /** Working days ("5d"), part-day lengths ("4h", "1.5d"), "0d" for a milestone. */
  function entryDuration(row: GanttRow): string {
    if (!row.span) return "";
    if (row.milestone) return "0d";
    const t = row.task;
    const elapsedHours = !row.hasChildren && t.elapsed_duration ? elapsedHoursOf(t) : null;
    if (elapsedHours != null) return formatElapsedDuration(elapsedHours);
    const days =
      !row.hasChildren && hasTimes(t)
        ? cpmTaskDuration(t, workCalendar, calendarHpd)
        : (splitWorkDays(t.id) ?? spanStatsOf(row.span).workingDays);
    const whole = Math.round(days);
    return Math.abs(days - whole) < 1e-6 ? `${whole}d` : formatDuration(days, calendarHpd);
  }

  function entryRowData(row: GanttRow, done: boolean): EntryRowData {
    const t = row.task;
    const texts = {
      duration: entryDuration(row),
      start: row.span ? formatDay(row.span.start) : "",
      finish: row.span ? formatDay(row.span.end) : "",
      predecessors: formatPredecessorsCell(t.dependencies ?? [], (id) => entryWbs?.get(id)),
    };
    const lockWhy = row.hasChildren
      ? "A summary's dates come from its subtasks"
      : t.date_locked
        ? "The dates of this task are locked"
        : null;
    const critical = Boolean(showCritical && cpmMap.get(t.id)?.critical);
    // The number predecessors are typed with, even while a filter hides rows.
    const wbs = entryWbs?.get(t.id) ?? row.wbs;
    return {
      rowId: t.id,
      title: t.title,
      wbs,
      depth: row.depth,
      hasChildren: row.hasChildren,
      collapsed: row.collapsed,
      milestone: row.milestone,
      critical,
      texts,
      lockWhy,
      done,
      sig: [
        t.title,
        wbs,
        row.depth,
        row.hasChildren,
        row.collapsed,
        row.milestone,
        critical,
        texts.duration,
        texts.start,
        texts.finish,
        texts.predecessors,
        lockWhy,
        done,
      ].join("\u0001"),
    };
  }

  function entryText(rowId: string, col: EntryCol): string {
    const row = rowById.get(rowId);
    if (!row) return "";
    if (col === "name") return row.task.title;
    return entryRowData(row, false).texts[col];
  }

  /** Scroll the table so a row shows between the header and the new-task row. */
  function entryReveal(rowId: string) {
    const pane = tablePane.current;
    const i = entryNavRef.current.lineAt.get(rowId);
    if (!pane || i == null) return;
    const HEAD = 52;
    const FOOT = 34;
    const top = i * rowH;
    if (top < pane.scrollTop) pane.scrollTop = top;
    else if (HEAD + top + rowH > pane.scrollTop + pane.clientHeight - FOOT) {
      pane.scrollTop = HEAD + top + rowH - pane.clientHeight + FOOT;
    }
  }

  function entryGo(rowId: string, col: number, opts?: { extend?: boolean }) {
    const c = Math.max(0, Math.min(ENTRY_COLS.length - 1, col));
    const ids = entryNavRef.current.ids;
    let range: Set<string> | null = null;
    if (opts?.extend) {
      const anchor = entryAnchor.current ?? entryStore.get().rowId ?? rowId;
      entryAnchor.current = anchor;
      const a = ids.indexOf(anchor);
      const b = ids.indexOf(rowId);
      if (a >= 0 && b >= 0 && a !== b) range = new Set(ids.slice(Math.min(a, b), Math.max(a, b) + 1));
    } else {
      entryAnchor.current = rowId;
    }
    entryStore.set({ rowId, col: c, range, editing: false, draft: "" });
    entryReveal(rowId);
  }

  function entryStep(d: number, extend = false) {
    const s = entryStore.get();
    const ids = entryNav.ids;
    if (!ids.length) return;
    const i = s.rowId ? ids.indexOf(s.rowId) : -1;
    const j = Math.max(0, Math.min(ids.length - 1, i < 0 ? 0 : i + d));
    entryGo(ids[j]!, s.col, { extend });
  }

  /** Tab / Shift+Tab: across, then on to the next row. False at either end of the grid. */
  function entryTab(d: 1 | -1): boolean {
    const s = entryStore.get();
    const ids = entryNav.ids;
    if (!s.rowId) return false;
    let col = s.col + d;
    let i = ids.indexOf(s.rowId);
    if (col >= ENTRY_COLS.length) {
      if (i >= ids.length - 1) return false;
      col = 0;
      i += 1;
    } else if (col < 0) {
      if (i <= 0) return false;
      col = ENTRY_COLS.length - 1;
      i -= 1;
    }
    entryGo(ids[i]!, col);
    return true;
  }

  function entryEdit(draft?: string) {
    const s = entryStore.get();
    if (!s.rowId) return;
    const col = ENTRY_COLS[s.col]!;
    const row = rowById.get(s.rowId);
    if (!row) return;
    if (col !== "name" && col !== "predecessors") {
      const d = entryRowData(row, false);
      if (d.lockWhy) {
        setEntryMsg({ text: `${d.lockWhy}.`, error: true });
        return;
      }
    }
    entryStore.set({ editing: true, draft: draft ?? entryText(s.rowId, col) });
  }

  function entryOpFor(id: string, col: EntryCol, text: string): GridOp {
    return col === "name" ? { op: "title", taskId: id, title: text } : { op: col, taskId: id, text };
  }

  function entryCommitCell(rowId: string, col: EntryCol, text: string, move: "down" | "right" | "left" | "none") {
    entryStore.set({ editing: false });
    if (move === "down") entryStep(1);
    else if (move === "right") entryTab(1);
    else if (move === "left") entryTab(-1);
    if (move !== "none") tablePane.current?.focus({ preventScroll: true });
    const next = text.trim();
    // An empty name, duration or date keeps what was there.
    if (!next && col !== "predecessors") return;
    if (next === entryText(rowId, col).trim()) return;
    const t = taskById.get(rowId);
    if (!t) return;
    void saveGrid([entryOpFor(rowId, col, next)], `${ENTRY_COL_LABEL[col].toLowerCase()} of “${t.title}”`);
  }

  /** Bring a row's bar into the chart sideways (a click on its row), as the drawer's links do. */
  function entryShowBar(rowId: string) {
    requestAnimationFrame(() => {
      const c = chartPane.current;
      const left = barLeftRef.current(rowId);
      if (c && left != null && (left < c.scrollLeft || left > c.scrollLeft + c.clientWidth - 80)) {
        c.scrollLeft = scrollLeftFor(left, c.clientWidth, 0.15);
        noteVirt();
      }
    });
  }

  function entryPoint(rowId: string, col: number, edit: boolean) {
    entryGo(rowId, col);
    entryShowBar(rowId);
    if (edit) requestAnimationFrame(() => entryLatest.current.edit());
    else tablePane.current?.focus({ preventScroll: true });
  }

  function askReason(label: string) {
    setReasonText("");
    return new Promise<string | null>((resolve) => setReasonAsk({ label, resolve }));
  }

  /**
   * One save of grid edits. Saves queue, so a fast typist's edits land in
   * order; a baseline's reason is asked once for the batch.
   */
  function saveGrid(ops: GridOp[], label: string): Promise<GridEditResult | null> {
    const run = async (): Promise<GridEditResult | null> => {
      setEntrySaving((n) => n + 1);
      try {
        let reason: string | undefined;
        for (;;) {
          const res = await applyGridEditsAction({ projectId, ops, ...(reason ? { reason } : {}) });
          if (!res.ok && res.error === "reason_required") {
            const given = await askReason(label);
            if (given == null) {
              setEntryMsg({ text: "Not saved: once there is a baseline, date changes need a reason.", error: true });
              return res;
            }
            reason = given;
            continue;
          }
          const undoOps = res.ok ? res.undo : (res.undo ?? []);
          if (undoOps.length) recordUndo({ kind: "grid", label, projectId, ops: undoOps });
          if (res.ok) {
            const removeIds = ops.flatMap((o) => (o.op === "delete" ? [o.taskId] : []));
            setTasks((list) => applyTaskUndoResult(list, { upsert: res.tasks, removeIds }));
          }
          setEntryMsg({ text: res.message, error: !res.ok });
          if (res.ok || res.applied) refresh();
          return res;
        }
      } catch {
        setEntryMsg({ text: "Could not save. Check the connection and try again.", error: true });
        return null;
      } finally {
        setEntrySaving((n) => n - 1);
      }
    };
    const p = entryQueue.current.then(run, run);
    entryQueue.current = p;
    return p;
  }

  /** Update Project (1.35) saved: one Undo entry, the new status date, the tasks as saved. */
  function onUpdateProjectApplied(done: UpdateProjectApplied) {
    setStatusDate(done.statusDate);
    const res = done.result;
    if (res) {
      const undoOps = res.ok ? res.undo : (res.undo ?? []);
      if (undoOps.length) recordUndo({ kind: "grid", label: done.label ?? "Update Project", projectId, ops: undoOps });
      if (res.ok) setTasks((list) => applyTaskUndoResult(list, { upsert: res.tasks, removeIds: [] }));
      setNotice(res.ok ? `${done.label}: ${res.message}` : res.message);
    } else {
      setNotice(
        done.statusDate
          ? `Status date set to ${formatDay(isoToDay(done.statusDate))}`
          : "Status date cleared: today is used"
      );
    }
    refresh();
  }

  function entryPicked(): string[] {
    const s = entryStore.get();
    return entryNav.ids.filter((id) => (s.range ? s.range.has(id) : id === s.rowId));
  }

  function entryFillDown() {
    const s = entryStore.get();
    const col = ENTRY_COLS[s.col]!;
    const ids = s.range ? entryNav.ids.filter((id) => s.range!.has(id)) : [];
    if (ids.length < 2) {
      setEntryMsg({ text: "Pick the rows first: Shift+Down from the row to copy, then Ctrl+D.", error: true });
      return;
    }
    const text = entryText(ids[0]!, col);
    if (!text.trim() && col !== "predecessors") return;
    const ops: GridOp[] = [];
    for (const id of ids.slice(1)) {
      if (entryText(id, col) === text) continue;
      if (col !== "name" && col !== "predecessors" && rowById.get(id)?.hasChildren) continue;
      ops.push(entryOpFor(id, col, text));
    }
    if (ops.length) void saveGrid(ops, `fill down (${ops.length} row${ops.length === 1 ? "" : "s"})`);
  }

  function entryOutline(kind: "indent" | "outdent") {
    const picked = entryPicked();
    const set = new Set(picked);
    // A row moves with its summary: leave out rows whose summary is picked too.
    const top = picked.filter((id) => {
      let p = taskById.get(id)?.parent_id ?? null;
      for (let guard = 0; p && guard < 200; guard++) {
        if (set.has(p)) return false;
        p = taskById.get(p)?.parent_id ?? null;
      }
      return true;
    });
    const order = kind === "indent" ? top : [...top].reverse();
    const first = order[0] ? taskById.get(order[0]) : undefined;
    if (!first) return;
    void saveGrid(
      order.map((id) => ({ op: kind, taskId: id })),
      `${kind} “${first.title}”${order.length > 1 ? ` and ${order.length - 1} more` : ""}`
    );
  }

  async function entryInsert() {
    const s = entryStore.get();
    const at = s.rowId ? taskById.get(s.rowId) : undefined;
    const key = `n${++entryKeySeq.current}`;
    const res = await saveGrid(
      [{ op: "create", key, title: "New task", parentId: at?.parent_id ?? null, beforeId: at?.id ?? null }],
      "insert a task"
    );
    const id = res?.ok ? res.created[key] : undefined;
    if (!id) return;
    entryStore.set({ rowId: id, col: 0, range: null, editing: true, draft: "" });
    requestAnimationFrame(() => entryReveal(id));
  }

  function entryDeleteRows() {
    const picked = entryPicked();
    const leaves = picked.filter((id) => !rowById.get(id)?.hasChildren);
    if (!leaves.length) {
      setEntryMsg({ text: "A summary can't be deleted here: delete or move its subtasks first.", error: true });
      return;
    }
    const gone = new Set(leaves);
    const ids = entryNav.ids;
    const lastAt = ids.indexOf(leaves[leaves.length - 1]!);
    const after = ids.slice(lastAt + 1).find((id) => !gone.has(id));
    const before = [...ids.slice(0, lastAt)].reverse().find((id) => !gone.has(id));
    const title = taskById.get(leaves[0]!)?.title ?? "task";
    void saveGrid(
      [...leaves].reverse().map((id) => ({ op: "delete" as const, taskId: id })),
      leaves.length === 1 ? `delete “${title}”` : `delete ${leaves.length} tasks`
    ).then((res) => {
      const next = after ?? before;
      if (res?.ok && next) entryLatest.current.go(next, entryStore.get().col);
    });
  }

  function entryClear(key: "Delete" | "Backspace") {
    const s = entryStore.get();
    const col = ENTRY_COLS[s.col]!;
    if (col === "predecessors" && key === "Delete") {
      const ops = entryPicked()
        .filter((id) => entryText(id, "predecessors"))
        .map((id) => entryOpFor(id, "predecessors", ""));
      if (ops.length) void saveGrid(ops, ops.length === 1 ? "clear predecessors" : `clear ${ops.length} rows' predecessors`);
      return;
    }
    entryEdit("");
  }

  /** The level new rows go in at: the last row's, as in Project. */
  function entryNewParent(): string | null {
    const ids = entryNav.ids;
    const last = ids.length ? taskById.get(ids[ids.length - 1]!) : undefined;
    return last?.parent_id && taskById.has(last.parent_id) ? last.parent_id : null;
  }

  function entryCreateOp(key: string, cells: readonly (string | undefined)[]): GridOp {
    const at = (k: number) => cells[k]?.trim() || "";
    return {
      op: "create",
      key,
      title: at(0),
      parentId: entryNewParent(),
      beforeId: null,
      ...(at(1) ? { duration: at(1) } : {}),
      ...(at(2) ? { start: at(2) } : {}),
      ...(at(3) ? { finish: at(3) } : {}),
      ...(at(4) ? { predecessors: at(4) } : {}),
    };
  }

  async function entryAddRow(cells: Record<EntryCol, string>): Promise<boolean> {
    const key = `f${++entryKeySeq.current}`;
    const title = cells.name.trim();
    const res = await saveGrid(
      [entryCreateOp(key, [title, cells.duration, cells.start, cells.finish, cells.predecessors])],
      `add “${title}”`
    );
    if (!res?.ok) return false;
    requestAnimationFrame(() => {
      const pane = tablePane.current;
      if (pane) pane.scrollTop = pane.scrollHeight;
    });
    return true;
  }

  function entryIsOwnKey(e: { target: EventTarget; currentTarget: EventTarget }) {
    const el = e.target as HTMLElement;
    return el === e.currentTarget || !el.closest("input, textarea, select, button, a, [role='dialog']");
  }

  function entryKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (!entryOn || !entryIsOwnKey(e)) return;
    const s = entryStore.get();
    const k = e.key;
    const ctrl = e.ctrlKey || e.metaKey;
    if (!s.rowId) {
      const first = entryNav.ids[0];
      if (first && ["ArrowDown", "ArrowUp", "Enter", "F2", "Home"].includes(k)) {
        e.preventDefault();
        entryGo(first, 0);
      }
      return;
    }
    if (e.altKey && e.shiftKey && (k === "ArrowRight" || k === "ArrowLeft")) {
      e.preventDefault();
      entryOutline(k === "ArrowRight" ? "indent" : "outdent");
      return;
    }
    if (e.altKey) return;
    if (ctrl) {
      if (k.toLowerCase() === "d") {
        e.preventDefault();
        entryFillDown();
      } else if (k === "Delete") {
        e.preventDefault();
        entryDeleteRows();
      }
      // Ctrl+Z / Ctrl+Y go on to the undo bar.
      return;
    }
    switch (k) {
      case "ArrowDown":
      case "ArrowUp":
        e.preventDefault();
        entryStep(k === "ArrowDown" ? 1 : -1, e.shiftKey);
        return;
      case "ArrowRight":
      case "ArrowLeft":
        e.preventDefault();
        entryGo(s.rowId, s.col + (k === "ArrowRight" ? 1 : -1));
        return;
      case "Tab":
        // At either end of the grid Tab leaves it, so the keyboard is never stuck.
        if (entryTab(e.shiftKey ? -1 : 1)) e.preventDefault();
        return;
      case "Home":
      case "End":
        e.preventDefault();
        entryGo(s.rowId, k === "Home" ? 0 : ENTRY_COLS.length - 1);
        return;
      case "PageDown":
      case "PageUp": {
        e.preventDefault();
        const n = Math.max(1, Math.floor((tablePane.current?.clientHeight ?? 400) / rowH) - 2);
        entryStep(k === "PageDown" ? n : -n, e.shiftKey);
        return;
      }
      case "Enter":
      case "F2":
        e.preventDefault();
        entryEdit();
        return;
      case "Escape":
        if (s.range) {
          e.preventDefault();
          entryStore.set({ range: null });
        }
        return;
      case "Insert":
        e.preventDefault();
        void entryInsert();
        return;
      case "Delete":
      case "Backspace":
        e.preventDefault();
        entryClear(k);
        return;
    }
    if (k.length === 1 && !e.repeat) {
      e.preventDefault();
      entryEdit(k);
    }
  }

  /** A block from Excel or Sheets fills cells from the active one; rows past the end become tasks. */
  function entryPaste(e: ReactClipboardEvent<HTMLDivElement>) {
    if (!entryOn || !entryIsOwnKey(e)) return;
    const raw = e.clipboardData.getData("text/plain");
    if (!raw) return;
    e.preventDefault();
    const s = entryStore.get();
    const ids = entryNav.ids;
    const at = s.rowId ? ids.indexOf(s.rowId) : -1;
    entryPasteBlock(raw, at < 0 ? ids.length : at, s.rowId ? s.col : 0);
  }

  function entryPasteBlock(raw: string, startRow: number, col0: number) {
    const block = parsePasteBlock(raw);
    if (!block.length) return;
    const ids = entryNav.ids;
    let i = startRow;
    const ops: GridOp[] = [];
    let created = 0;
    let skipped = 0;
    for (const cells of block) {
      const id = i < ids.length ? ids[i] : undefined;
      i += 1;
      if (id) {
        cells.forEach((text, j) => {
          const col = ENTRY_COLS[col0 + j];
          if (!col) return;
          const next = text.trim();
          if (!next && col !== "predecessors") return;
          if (next === entryText(id, col).trim()) return;
          if (col !== "name" && col !== "predecessors" && rowById.get(id)?.hasChildren) return;
          ops.push(entryOpFor(id, col, next));
        });
        continue;
      }
      // Past the last row: a new task, when the block starts at the name.
      const padded = [...Array(col0).fill(""), ...cells];
      if (!padded[0]?.trim()) {
        skipped += 1;
        continue;
      }
      ops.push(entryCreateOp(`p${++entryKeySeq.current}`, padded));
      created += 1;
    }
    if (!ops.length) {
      if (skipped) setEntryMsg({ text: "New rows need a task name in the first column pasted.", error: true });
      return;
    }
    if (ops.length > 2000) {
      setEntryMsg({ text: "Paste at most 2,000 cells at a time.", error: true });
      return;
    }
    void saveGrid(ops, created ? `paste (${created} new task${created === 1 ? "" : "s"})` : "paste");
  }

  function entryCopy(e: ReactClipboardEvent<HTMLDivElement>) {
    if (!entryOn || !entryIsOwnKey(e)) return;
    const s = entryStore.get();
    if (!s.rowId) return;
    const col = ENTRY_COLS[s.col]!;
    const ids = s.range ? entryNav.ids.filter((id) => s.range!.has(id)) : [s.rowId];
    e.clipboardData.setData("text/plain", ids.map((id) => entryText(id, col)).join("\n"));
    e.preventDefault();
  }

  function toggleEntry() {
    const on = !entryOn;
    setEntryMode(on);
    setEntryMsg(null);
    entryStore.set({ rowId: null, range: null, editing: false, draft: "" });
    if (on) {
      requestAnimationFrame(() => {
        const first = entryNavRef.current.ids[0];
        if (first) entryLatest.current.go(first, 0);
        tablePane.current?.focus({ preventScroll: true });
      });
    }
  }

  function startLinkDrag(e: ReactPointerEvent<HTMLElement>, fromId: string) {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const r = e.currentTarget.getBoundingClientRect();
    e.currentTarget.setPointerCapture(e.pointerId);
    setHover(null);
    setLinkFrom({ fromId, x0: r.left + r.width / 2, y0: r.top + r.height / 2 });
  }

  function moveLinkDrag(e: ReactPointerEvent<HTMLElement>) {
    const line = linkLine.current;
    if (!line) return;
    line.setAttribute("x2", String(e.clientX));
    line.setAttribute("y2", String(e.clientY));
  }

  function endLinkDrag(e: ReactPointerEvent<HTMLElement>) {
    const from = linkFrom;
    setLinkFrom(null);
    if (!from) return;
    // The row under the pointer, through any layer drawn over the rows (links, today line).
    let toId = "";
    for (const el of document.elementsFromPoint(e.clientX, e.clientY)) {
      const rowEl = el.closest<HTMLElement>('[data-testid^="gantt-bar-"], [data-testid^="gantt-row-"]');
      const id = (rowEl?.getAttribute("data-testid") ?? "").replace(/^gantt-(bar|row)-/, "");
      if (id && taskById.has(id)) {
        toId = id;
        break;
      }
    }
    const a = taskById.get(from.fromId);
    const b = taskById.get(toId);
    if (!a || !b || a.id === b.id) return;
    void saveGrid([{ op: "add-link", taskId: b.id, predId: a.id }], `link “${a.title}” → “${b.title}”`);
  }

  entryLatest.current = {
    commit: entryCommitCell,
    pointer: entryPoint,
    toggle,
    go: (rowId, col) => {
      entryGo(rowId, col);
      tablePane.current?.focus({ preventScroll: true });
    },
    edit: () => entryEdit(),
  };

  function renderLeft(line: Line) {
    if (line.kind === "group" && line.field) {
      const g = line.field;
      const st = g.span ? spanStatsOf(g.span) : null;
      return gridRow(
        <button
          type="button"
          className="hover:bg-muted/60 flex h-full min-w-0 items-center gap-2 px-3 text-left text-xs font-semibold"
          aria-expanded={!line.collapsed}
          data-testid="gantt-group-row"
          data-group={line.label}
          onClick={() => toggle(line.id)}
        >
          <Caret open={!line.collapsed} />
          <span className="truncate">{line.label}</span>
          <span className="text-muted-foreground font-normal">({line.count})</span>
        </button>,
        {
          mode: <span />,
          status: <span />,
          progress: (
            <div className="min-w-0 overflow-hidden pr-2">
              <ProgressFill value={g.progress} layout="inline" compact label={`${line.label} progress`} />
            </div>
          ),
          priority: <span />,
          assignee: <span />,
          start: <DateCell day={g.span?.start} />,
          finish: <DateCell day={g.span?.end} />,
          deadline: <span />,
          duration: (
            <span className="text-muted-foreground pr-3 text-right font-semibold tabular-nums" data-testid="gantt-group-duration">
              {st ? `${st.workingDays}d` : "—"}
            </span>
          ),
        },
        undefined,
        (key) => groupTotalText(g, key)
      );
    }
    if (line.kind === "group") {
      return (
        <button
          type="button"
          className={cn(
            "hover:bg-muted/60 flex h-full w-full items-center gap-2 px-3 text-left text-sm font-semibold",
            line.completed && "text-muted-foreground opacity-60"
          )}
          aria-expanded={!line.collapsed}
          onClick={() => toggle(line.id)}
        >
          <Caret open={!line.collapsed} />
          {line.label}
          <span className="text-muted-foreground font-normal normal-case">
            ({line.count})
          </span>
        </button>
      );
    }
    if (line.kind === "package") {
      const key = `pkg:${line.pkg.id}`;
      return gridRow(
        <div className="flex min-w-0 items-center gap-1.5 pl-6">
          <button
            type="button"
            aria-label={
              line.collapsed ? "Expand package" : "Collapse package"
            }
            aria-expanded={!line.collapsed}
            className="hover:bg-muted flex size-5 items-center justify-center"
            onClick={() => toggle(key)}
          >
            <Caret open={!line.collapsed} />
          </button>
          {line.pkg.task_id && taskById.has(line.pkg.task_id) ? (
            <button
              type="button"
              className="truncate text-left font-semibold hover:underline"
              onClick={() => setSelected(line.pkg.task_id)}
            >
              {line.pkg.title}
            </button>
          ) : (
            <Link
              href={`/projects/${projectId}/procurement`}
              className="truncate font-semibold hover:underline"
            >
              {line.pkg.title}
            </Link>
          )}
        </div>,
        {
          status: (
            <span className="text-muted-foreground capitalize">
              {statusLabel(line.pkg.status)}
            </span>
          ),
          progress: (
            <div className="min-w-0 overflow-hidden pr-2">
              <ProgressFill
                value={line.pct}
                layout="inline"
                compact
                label={`${line.pkg.title} progress`}
              />
            </div>
          ),
          mode: <span />,
          priority: <span className="text-muted-foreground">{line.pkg.method}</span>,
          assignee: <span />,
          start: <DateCell day={line.span?.start} />,
          finish: <DateCell day={line.span?.end} />,
          deadline: <span />,
          duration: (
            <span className="text-muted-foreground pr-3 text-right tabular-nums">
              {line.pct}%
            </span>
          ),
        }
      );
    }
    if (line.kind === "phase") {
      const span = phaseSpan(line.phase);
      const st = spanStatsOf(span);
      return gridRow(
        <div className="flex min-w-0 items-center gap-2 pl-[3.25rem]">
          <span
            className={cn(
              "flex size-4 shrink-0 items-center justify-center text-[10px] font-extrabold text-white",
              PHASE_FILL[line.phase.status]
            )}
          >
            {line.phase.id}
          </span>
          <span className="truncate">{line.phase.name}</span>
        </div>,
        {
          status: (
            <span className="text-muted-foreground capitalize">
              {statusLabel(line.phase.status)}
            </span>
          ),
          progress: (
            <div className="min-w-0 overflow-hidden pr-2">
              <ProgressFill
                value={line.phase.pct}
                layout="inline"
                compact
                label={`${line.phase.name} progress`}
              />
            </div>
          ),
          mode: <span />,
          priority: <span />,
          assignee: <span />,
          start: <DateCell day={span?.start} />,
          finish: <DateCell day={span?.end} />,
          deadline: <span />,
          duration: (
            <span
              className="text-muted-foreground pr-3 text-right tabular-nums"
              title={
                span
                  ? `${st.calendarDays} calendar days · ${st.workingDays} working`
                  : undefined
              }
            >
              {span ? `${st.calendarDays}d` : "—"}
            </span>
          ),
        }
      );
    }
    const row = line.row;
    const t = row.task;
    const tone = barTone(t.status, row.span, row.progress, today, t.inactive);
    const critical = cpmMap.get(t.id)?.critical;
    const st = spanStatsOf(row.span);
    return gridRow(
      <div
        className="flex min-w-0 items-center gap-1.5"
        style={{ paddingLeft: 8 + row.depth * 18 }}
      >
        {row.hasChildren ? (
          <button
            type="button"
            aria-label={
              row.collapsed ? `Expand ${t.title}` : `Collapse ${t.title}`
            }
            aria-expanded={!row.collapsed}
            className="hover:bg-muted flex size-5 shrink-0 items-center justify-center"
            onClick={() => toggle(t.id)}
          >
            <Caret open={!row.collapsed} />
          </button>
        ) : (
          <span className="size-5 shrink-0" />
        )}
        <ChangedDot taskId={t.id} />
        <span
          className="text-muted-foreground shrink-0 tabular-nums"
          data-wbs={row.wbs}
        >
          {row.wbs}
        </span>
        <button
          type="button"
          title={t.title}
          className={cn(
            "min-w-0 truncate text-left hover:underline",
            row.hasChildren ? "font-semibold" : "font-medium",
            (t.status === "cancelled" || t.inactive) && "text-muted-foreground line-through",
            t.status === "na" && "text-muted-foreground"
          )}
          onClick={() => setSelected(t.id)}
        >
          {row.milestone ? (
            <span aria-hidden className="mr-1">
              ◆
            </span>
          ) : null}
          {t.title}
        </button>
        {t.recurrence_id ? (
          <RecurringMark occurrence={t.occurrence_index != null} />
        ) : null}
        {showCritical && critical ? (
          <span
            title="Critical path"
            className="text-health-delayed shrink-0 text-[10px] font-bold"
          >
            ★
          </span>
        ) : null}
      </div>,
      {
        mode: <ModeCell taskId={t.id} mode={effectiveScheduleMode(t, row.hasChildren)} summary={row.hasChildren} />,
        status: (
          <span className="flex items-center gap-1.5">
            <span className={cn("size-2 shrink-0", TONE_FILL[tone])} />
            {dueInfo(t, todayIso).state === "overdue" ||
            dueInfo(t, todayIso).state === "seriously_overdue" ? (
              <DueBadge
                info={dueInfo(t, todayIso)}
                compact
                className="px-1 text-[10px]"
              />
            ) : (
              <span className="truncate">{STATUS_LABEL[t.status]}</span>
            )}
            {isAtRisk(t) ? (
              <AtRiskBadge
                compact
                reason={atRiskReasons[t.id]}
                className="px-1 text-[10px]"
              />
            ) : null}
          </span>
        ),
        progress: (
          <div className="min-w-0 overflow-hidden pr-2" data-testid={`gantt-pct-${t.id}`}>
            {t.status === "na" ? (
              <span className="text-muted-foreground text-[11px]">N/A</span>
            ) : (
              <ProgressFill
                value={row.progress}
                tone={TONE_PROGRESS[tone]}
                layout="inline"
                compact
                label={`${t.title} progress`}
              />
            )}
          </div>
        ),
        priority: (
          <span
            className="flex items-center gap-1"
            title={`Priority: ${t.priority}`}
          >
            <span
              className={cn("h-3 w-1 shrink-0", PRIORITY_CLASS[t.priority])}
            />
            <span className="text-muted-foreground">
              {PRIORITY_LABEL[t.priority]}
            </span>
          </span>
        ),
        assignee: (
          <span
            title={t.assignee_name ?? "Unassigned"}
            className={cn(
              "flex size-6 items-center justify-center border text-[10px] font-bold",
              t.assignee_name ? "bg-muted" : "text-muted-foreground border-dashed"
            )}
          >
            {initials(t.assignee_name) || "–"}
          </span>
        ),
        start: <DateCell day={row.span?.start} time={row.hasChildren ? null : t.start_time} />,
        finish: <DateCell day={row.span?.end} time={row.hasChildren ? null : t.end_time} />,
        deadline: (
          <DeadlineCell
            taskId={t.id}
            deadline={deadlineFor(t)}
            missed={isMissedDeadlineRow(row, (task) => deadlineFor(task)?.date ?? null)}
          />
        ),
        duration: (
          <span
            className="text-muted-foreground pr-3 text-right tabular-nums"
            data-testid={`gantt-dur-${t.id}`}
            title={
              row.span
                ? `${st.calendarDays} calendar days · ${splitWorkDays(t.id) ?? st.workingDays} working${
                    splitWorkDays(t.id) != null ? " (split)" : ""
                  }`
                : undefined
            }
          >
            {row.span
              ? !row.hasChildren && t.elapsed_duration && elapsedHoursOf(t) != null
                ? formatElapsedDuration(elapsedHoursOf(t)!)
                : !row.hasChildren && hasTimes(t)
                ? formatDuration(cpmTaskDuration(t, workCalendar, calendarHpd), calendarHpd)
                : `${st.calendarDays}d`
              : "—"}
          </span>
        ),
      },
      t.id
    );
  }

  function renderTimeline(line: Line) {
    if (line.kind === "task") return renderTaskBar(line.row);
    if (line.kind === "group" && line.field?.span) {
      const s = line.field.span;
      return (
        <div
          className="absolute top-1/2 z-10 h-2 -translate-y-1/2"
          style={{ left: x(s.start), width: (s.end - s.start + 1) * px }}
          title={`${line.label}: ${line.count} task${line.count === 1 ? "" : "s"}, ${line.field.progress}% complete`}
          data-testid="gantt-group-bar"
        >
          <span className="bg-foreground/25 absolute inset-0" />
          <span className="bg-foreground/70 absolute inset-y-0 left-0" style={{ width: `${line.field.progress}%` }} />
        </div>
      );
    }
    if (line.kind === "group") return null;
    if (line.kind === "package") {
      return (
        <>
          {line.span ? (
            <div
              className="absolute top-1/2 z-10 h-2 -translate-y-1/2 cursor-pointer"
              style={{
                left: x(line.span.start),
                width: (line.span.end - line.span.start + 1) * px,
              }}
              onMouseMove={(e) =>
                hoverAt(e, { kind: "package", pkgId: line.pkg.id })
              }
              onMouseLeave={() => setHover(null)}
            >
              <span className="bg-foreground/20 absolute inset-0" />
              <span
                className="bg-foreground/75 absolute inset-y-0 left-0"
                style={{ width: `${line.pct}%` }}
              />
            </div>
          ) : null}
          {line.pkg.phases.map((p) => {
            const s = phaseSpan(p);
            if (!s) return null;
            return (
              <div
                key={p.id}
                className="absolute top-1/2 z-20 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center"
                style={{ left: x(s.end + 1) }}
                onMouseMove={(e) =>
                  hoverAt(e, {
                    kind: "phase",
                    pkgId: line.pkg.id,
                    phaseId: p.id,
                  })
                }
                onMouseLeave={() => setHover(null)}
              >
                <span
                  aria-label={`Phase ${p.id} milestone ${formatDay(s.end)}`}
                  className={cn(
                    "border-background flex size-3 rotate-45 border",
                    PHASE_FILL[p.status]
                  )}
                />
                <span className="absolute top-3 text-[9px] leading-none font-extrabold">
                  {p.id}
                </span>
              </div>
            );
          })}
        </>
      );
    }
    const s = phaseSpan(line.phase);
    if (!s) return null;
    const left = x(s.start);
    const width = Math.max(px, (s.end - s.start + 1) * px);
    const live = line.phase.status === "in_progress";
    return (
      <>
        <div
          className={cn(
            "border-border bg-muted absolute top-[9px] z-10 h-4 overflow-hidden border",
            live && styles.barPulse
          )}
          style={{ left, width, ["--gantt-pulse" as string]: "var(--gantt-glow)" }}
          onMouseMove={(e) =>
            hoverAt(e, {
              kind: "phase",
              pkgId: line.pkg.id,
              phaseId: line.phase.id,
            })
          }
          onMouseLeave={() => setHover(null)}
        >
          <span
            className={cn(
              "absolute inset-y-0 left-0",
              line.phase.status === "done"
                ? "bg-health-on-track"
                : "bg-primary",
              live && styles.fillPulse
            )}
            style={{ width: `${line.phase.pct}%` }}
          />
          {width >= 40 ? (
            <span className="text-foreground absolute inset-y-0 left-1 flex items-center text-[10px] font-extrabold tabular-nums [text-shadow:0_1px_1px_rgba(0,0,0,0.35)]">
              {line.phase.pct}%
            </span>
          ) : null}
        </div>
        <span
          aria-hidden
          className={cn(
            "border-background absolute top-1/2 z-20 size-3 -translate-x-1/2 -translate-y-1/2 rotate-45 border",
            PHASE_FILL[line.phase.status]
          )}
          style={{ left: x(s.end + 1) }}
        />
      </>
    );
  }

  const lineKey = (l: Line) =>
    l.kind === "task"
      ? l.row.task.id
      : l.kind === "group"
        ? l.id
        : l.kind === "package"
          ? `pkg:${l.pkg.id}`
          : `ph:${l.pkg.id}:${l.phase.id}`;

  function lineCompleted(line: Line): boolean {
    if (line.kind === "group") return Boolean(line.completed);
    if (line.kind === "task")
      return completedProjectIds.has(line.row.task.project_id);
    return memberGroups.some(
      (g) =>
        g.status === "completed" && g.packages.some((p) => p.id === line.pkg.id)
    );
  }

  function lineAttrs(line: Line) {
    return {
      "data-completed": lineCompleted(line) ? "1" : undefined,
      "data-highlight": line.kind === "task" && highlightIds?.has(line.row.task.id) ? "1" : undefined,
      "data-progress":
        line.kind === "task"
          ? String(line.row.progress)
          : line.kind === "phase"
            ? String(line.phase.pct)
            : line.kind === "package"
              ? String(line.pct)
              : undefined,
      "data-status":
        line.kind === "task"
          ? line.row.task.status
          : line.kind === "phase"
            ? line.phase.status
            : undefined,
      "data-at-risk":
        line.kind === "task" && isAtRisk(line.row.task) ? "1" : undefined,
      "data-gantt-has-children":
        line.kind === "task" && line.row.hasChildren ? "1" : undefined,
      "data-gantt-leaf":
        line.kind === "task" && !line.row.hasChildren ? "1" : undefined,
      "data-title":
        line.kind === "task"
          ? line.row.task.title
          : line.kind === "phase"
            ? line.phase.name
            : line.kind === "package"
              ? line.pkg.title
              : line.kind === "group"
                ? line.label
                : undefined,
    };
  }

  function lineTestId(line: Line, pane: "table" | "chart") {
    const primary = pane === "table" || chartOnly;
    if (line.kind === "task") {
      if (pane === "chart" && !chartOnly)
        return `gantt-bar-${line.row.task.id}`;
      if (primary) return `gantt-row-${line.row.task.id}`;
      return undefined;
    }
    if (!primary) return undefined;
    if (line.kind === "phase")
      return `gantt-phase-${line.pkg.id}-${line.phase.id}`;
    if (line.kind === "package") return `gantt-package-${line.pkg.id}`;
    if (line.kind === "group") return `gantt-group-${line.id}`;
    return undefined;
  }

  // The task drawer changes with the selected task and the task list, not
  // with scrolling or hovering: memoised so scroll frames on a long plan do
  // not re-render it (and its successor lists) every time.
  const drawer = useMemo(
    () =>
      selected && !chartOnly && !isMaster ? (
        <TaskDrawer
          key={selected}
          taskId={selected}
          role={role}
          actorId={actorId}
          today={todayIso}
          projectTasks={tasks}
          onClose={() => setSelected(null)}
          onUpdated={(task) => {
            setTasks((list) => list.map((t) => (t.id === task.id ? task : t)));
            refresh();
          }}
          onCreated={(task) => {
            setTasks((list) => [...list, task]);
            refresh();
          }}
          onDeleted={(task) => {
            setTasks((list) => list.filter((t) => t.id !== task.id));
            setSelected(null);
            setNotice(`Deleted ${task.title}`);
            refresh();
          }}
          onSeriesChanged={mergeSeries}
          onOpenTask={(id) => setSelected(id)}
        />
      ) : null,
    // Callbacks only use state setters and refresh(), whose inputs are stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selected, chartOnly, isMaster, role, actorId, todayIso, tasks]
  );

  /** Under a project the chart runs edge to edge beneath the toolbar. */
  const bleed = !chartOnly && !isMaster;
  function openSecondScreen() {
    if (!openGanttPopout(projectId, popoutKind)) {
      setNotice("Pop-out was blocked. Allow pop-ups for this site.");
      return;
    }
    setPopoutLive(true);
  }

  return (
    <div
      className={
        chartOnly
          ? "flex h-dvh flex-col gap-0 overflow-hidden"
          : bleed
            ? "flex flex-col"
            : "flex flex-col gap-4"
      }
      data-gantt-variant={variant}
      data-gantt-popout-kind={popoutKind}
      data-gantt-horizon={horizon}
      data-gantt-source-count={tasks.length}
      data-gantt-view-count={displayTasks.length}
      data-gantt-docked={dockedToPopout ? "true" : undefined}
    >
      {isMaster && !chartOnly && !dockedToPopout ? (
        <InterfaceLinksPanel
          masterId={projectId}
          links={interfaceLinks}
          picker={interfacePicker}
          canManage={canManageLinks}
          selectedTaskId={selected}
          overlayCount={cpmOverlay.filter((o) => o.wouldMove).length}
          onChanged={refresh}
        />
      ) : null}

      {chartOnly ? null : (
        <ProjectToolbar>
          <div className="contents" data-testid="gantt-toolbar">
            {dockedToPopout ? null : (
              <>
                <Popover>
                  <PopoverTrigger
                    render={
                      <Button type="button" size="sm" variant="outline" data-testid="gantt-filter-menu" />
                    }
                  >
                    <ListFilter className="size-3.5" aria-hidden />
                    Filter
                  </PopoverTrigger>
                  <PopoverContent align="start" keepMounted className="grid w-80 gap-3">
                    <div
                      className="flex flex-wrap items-center gap-1.5"
                      role="group"
                      aria-label="Filter tasks"
                      data-testid="gantt-filters"
                    >
              {FILTER_CHIPS.filter((c) => c.key !== "mine" || !isMaster).map((c) => {
                const on = quickFilter === c.key;
                return (
                  <button
                    key={c.key}
                    type="button"
                    aria-pressed={on}
                    data-gantt-chip={c.key}
                    onClick={() => setQuickFilter(on ? null : c.key)}
                    className={cn(
                      "h-8 rounded-lg border px-3 text-sm transition-colors",
                      on
                        ? "border-primary bg-primary/10 text-foreground font-medium"
                        : "bg-background hover:bg-muted"
                    )}
                  >
                    {c.label}
                  </button>
                );
              })}
                    </div>
            {dockedToPopout || isMaster || !fieldValues ? null : (
              <GanttFieldControls
                defs={[...fieldDefByKey.values()].filter((d) => !isBuiltinKey(d.key))}
                builtins={builtinsHere ? [...BUILTIN_DEFS] : []}
                columns={fieldCols.filter((k) => fieldDefByKey.has(k))}
                onColumns={setFieldCols}
                filter={activeFieldFilter ?? NO_FIELD_FILTER}
                onFilter={setFieldFilter}
                sort={activeSort}
                onSort={setFieldSort}
                group={activeGroup}
                onGroup={setFieldGroup}
                canManage={canEdit}
              />
            )}
                  </PopoverContent>
                </Popover>
              {quickFilter && !FILTER_CHIPS.some((c) => c.key === quickFilter) ? (
                <span
                  className="bg-primary text-primary-foreground flex h-8 items-center rounded-lg px-2.5 text-xs"
                  data-gantt-chip="active"
                >
                  {filterLabel(quickFilter, filterResourceName ?? undefined)}
                </span>
              ) : null}
              {activeFieldFilter ? (
                <button
                  type="button"
                  className={cn(
                    "flex h-8 items-center rounded-lg gap-1.5 px-2.5 text-xs",
                    activeFieldFilter.highlight
                      ? "bg-amber-200 text-amber-950 dark:bg-amber-400/30 dark:text-amber-50"
                      : "bg-primary text-primary-foreground"
                  )}
                  data-testid="gantt-field-filter-chip"
                  title="Clear the field filter"
                  onClick={() => setFieldFilter(NO_FIELD_FILTER)}
                >
                  {activeFieldFilter.rules.length === 1 && activeFieldFilter.rules[0]!.op === "icon" ? (
                    <IndicatorIconGlyph icon={activeFieldFilter.rules[0]!.value} />
                  ) : null}
                  {filterSpecLabel(activeFieldFilter, (k) => fieldDefByKey.get(k))}
                  <span aria-hidden>×</span>
                </button>
              ) : null}
              {activeGroup ? (
                <button
                  type="button"
                  className="bg-primary text-primary-foreground flex h-8 items-center rounded-lg gap-1.5 px-2.5 text-xs"
                  data-testid="gantt-group-chip"
                  title="Stop grouping"
                  onClick={() => setFieldGroup(null)}
                >
                  Grouped by {fieldDefByKey.get(activeGroup.key)?.label ?? activeGroup.key}
                  <span aria-hidden>×</span>
                </button>
              ) : null}
              {quickFilter || activeFieldFilter ? (
                <>
                  <span
                    className="text-muted-foreground text-xs tabular-nums"
                    data-testid="gantt-filter-count"
                  >
                    {filtered.matches} task
                    {filtered.matches === 1 ? "" : "s"}
                  </span>
                  <button
                    type="button"
                    className="text-primary text-xs hover:underline"
                    data-testid="gantt-filter-clear"
                    onClick={() => {
                      setQuickFilter(null);
                      setFieldFilter(NO_FIELD_FILTER);
                    }}
                  >
                    Clear
                  </button>
                </>
              ) : null}
                <div role="group" aria-label="Zoom" className="bg-muted flex gap-0.5 rounded-lg p-0.5">
                  {ZOOMS.filter((z) => z.key !== "hours" || showHoursZoom).map((z) => (
                    <button
                      key={z.key}
                      type="button"
                      aria-pressed={zoom === z.key}
                      className={segmentClass(zoom === z.key)}
                      onClick={() => setZoom(z.key)}
                    >
                      {z.label}
                    </button>
                  ))}
                </div>
                <Button type="button" size="sm" variant="outline" onClick={scrollToToday}>
                  Today
                </Button>
                <Popover>
                  <PopoverTrigger
                    render={
                      <Button type="button" size="sm" variant="outline" data-testid="gantt-display" />
                    }
                  >
                    Display
                    {horizon === "lookahead" || usageView !== "gantt" || windowOn ? (
                      <span className="bg-primary size-1.5 rounded-full" aria-label="changed" role="img" />
                    ) : null}
                  </PopoverTrigger>
                  <PopoverContent align="start" keepMounted className="grid w-auto gap-4 p-4">
                    {isMaster ? null : (
                  <div className="grid gap-1.5">
                    <span className="text-muted-foreground text-xs">Saved views and reports</span>
<div className="flex">            {dockedToPopout || isMaster ? null : (
              <GanttViewsMenu
                projectId={projectId}
                settings={viewSettings}
                activeViewId={activeViewId}
                onPick={(v) => {
                  setActiveViewId(v.id);
                  applyViewSettings(v.settings);
                }}
                onDefault={applyBrowserDefault}
                onReport={(r) => {
                  setActiveViewId(null);
                  applyViewSettings(reportViewSettings(r, viewSettings));
                }}
                onExport={exportTable}
              />
            )}
</div>
                  </div>
                    )}
                  <div className="grid gap-1.5">
                    <span className="text-muted-foreground text-xs">Range</span>
<div className="flex">                <div
                  role="group"
                  aria-label="Programme view"
                  data-testid="gantt-horizon"
                  className="bg-muted flex gap-0.5 rounded-lg p-0.5"
                >
                  <button
                    type="button"
                    data-testid="gantt-horizon-lookahead"
                    aria-pressed={horizon === "lookahead"}
                    className={segmentClass(horizon === "lookahead")}
                    onClick={() => applyHorizon("lookahead")}
                  >
                    Lookahead
                  </button>
                  <button
                    type="button"
                    data-testid="gantt-horizon-full"
                    aria-pressed={horizon === "full"}
                    className={segmentClass(horizon === "full")}
                    onClick={() => applyHorizon("full")}
                  >
                    Full programme
                  </button>
                </div>
</div>
                    {horizon === "lookahead" ? (
                      <span className="text-muted-foreground text-xs" data-testid="gantt-horizon-caption">
                        Next {LOOKAHEAD_DAYS} days · {formatDay(today)} –{" "}
                        {formatDay(today + LOOKAHEAD_DAYS - 1)}
                      </span>
                    ) : null}
                  </div>
                    {isMaster ? null : (
                  <div className="grid gap-1.5">
                    <span className="text-muted-foreground text-xs">Chart</span>
<div className="flex">                {isMaster ? null : (
                  <div
                    role="group"
                    aria-label="Chart"
                    data-testid="gantt-usage-switch"
                    className="bg-muted flex gap-0.5 rounded-lg p-0.5"
                  >
                    {(
                      [
                        ["gantt", "Gantt"],
                        ["task", "Task usage"],
                        ["resource", "Resource usage"],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        data-testid={`gantt-usage-${key}`}
                        aria-pressed={usageView === key}
                        className={segmentClass(usageView === key)}
                        onClick={() => setUsageView(key)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                )}
</div>
                  </div>
                    )}
                    <div className="flex flex-wrap gap-2">
                <GanttDateWindowButton
                  value={dateWindow}
                  onChange={setDateWindow}
                  disabled={horizon === "lookahead"}
                  format={(iso) => formatDay(isoToDay(iso))}
                />
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <button
                    type="button"
                    className={cn(
                      buttonVariants({ variant: "outline", size: "sm" }),
                      "rounded-sm"
                    )}
                    data-testid="gantt-outline-menu"
                    disabled={
                      !parents.length && !allPackages.length && !memberGroups.length
                    }
                  />
                }
              >
                Outline
                <ChevronDown className="size-3.5" aria-hidden />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="min-w-44 rounded-sm">
                <DropdownMenuItem
                  className="rounded-sm"
                  onClick={() => setCollapsed(new Set())}
                >
                  Expand all
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="rounded-sm"
                  onClick={() =>
                    setCollapsed(
                      new Set([
                        ...parents,
                        ...memberGroups.map((g) => masterProjectGroupId(g.projectId)),
                        ...allPackages.map((p) => `pkg:${p.id}`),
                      ])
                    )
                  }
                >
                  Collapse all
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="rounded-sm"
                  data-gantt-wbs-level-2
                  disabled={!level2Collapsed.length && !memberGroups.length}
                  onClick={() =>
                    setCollapsed(
                      new Set([
                        ...level2Collapsed,
                        ...allPackages.map((p) => `pkg:${p.id}`),
                      ])
                    )
                  }
                >
                  WBS level 2
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            {dockedToPopout ? null : (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <button
                      type="button"
                      className={cn(
                        buttonVariants({ variant: "outline", size: "sm" }),
                        "rounded-sm"
                      )}
                      data-testid="gantt-show-menu"
                    />
                  }
                >
                  Show
                  <ChevronDown className="size-3.5" aria-hidden />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="min-w-56 rounded-sm">
                  <DropdownMenuCheckboxItem
                    className="rounded-sm"
                    checked={showDeps}
                    onCheckedChange={(v) => setShowDeps(Boolean(v))}
                  >
                    Dependency arrows
                  </DropdownMenuCheckboxItem>
                  <DropdownMenuRadioGroup
                    value={linkMode}
                    onValueChange={(v) => {
                      const next = GANTT_LINK_VIEW_MODES.find((m) => m === v);
                      if (next) setLinkMode(next);
                    }}
                  >
                    {GANTT_LINK_VIEW_MODES.map((m) => (
                      <DropdownMenuRadioItem
                        key={m}
                        className="rounded-sm pl-5"
                        value={m}
                        disabled={!showDeps}
                        data-testid={`gantt-links-${m}`}
                      >
                        {m === "selected" ? "Selected only (full chain)" : LINK_MODE_LABEL[m]}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                  {showDeps && (modeNeedsFocus(linkMode) || linkMode === "all") ? (
                    <>
                    <DropdownMenuLabel className="pl-5 text-[11px] font-normal">Trace</DropdownMenuLabel>
                    <DropdownMenuRadioGroup
                      value={linkTrace}
                      onValueChange={(v) => {
                        const next = TRACE_DIRECTIONS.find((d) => d === v);
                        if (next) setLinkTrace(next);
                      }}
                    >
                      {TRACE_DIRECTIONS.map((d) => (
                        <DropdownMenuRadioItem
                          key={d}
                          className="rounded-sm pl-8 text-xs"
                          value={d}
                          data-testid={`gantt-trace-${d}`}
                        >
                          {TRACE_LABEL[d]}
                        </DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuRadioGroup>
                    </>
                  ) : null}
                  {showDeps && linkMode === "cross" ? (
                    <>
                    <DropdownMenuLabel className="pl-5 text-[11px] font-normal">Work package = outline level</DropdownMenuLabel>
                    <DropdownMenuRadioGroup
                      value={String(packageLevel)}
                      onValueChange={(v) => setPackageLevel(Math.min(3, Math.max(1, Number(v) || 1)))}
                    >
                      {WORK_PACKAGE_LEVELS.map((l) => (
                        <DropdownMenuRadioItem key={l} className="rounded-sm pl-8 text-xs" value={String(l)}>
                          Level {l}
                        </DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuRadioGroup>
                    </>
                  ) : null}
                  <DropdownMenuCheckboxItem
                    className="rounded-sm pl-5"
                    checked={linkStyle === "clean"}
                    disabled={!showDeps}
                    data-testid="gantt-links-clean"
                    onCheckedChange={(v) => setLinkStyle(v ? "clean" : "standard")}
                  >
                    Clean links (presenting)
                  </DropdownMenuCheckboxItem>
                  <DropdownMenuCheckboxItem
                    className="rounded-sm"
                    checked={showCritical}
                    onCheckedChange={(v) => setShowCritical(Boolean(v))}
                    data-testid="gantt-critical-toggle"
                  >
                    Critical path
                  </DropdownMenuCheckboxItem>
                  <DropdownMenuCheckboxItem
                    className="rounded-sm"
                    checked={showBaseline}
                    disabled={!hasBaseline}
                    onCheckedChange={(v) => setShowBaseline(Boolean(v))}
                  >
                    Baseline vs current
                    {hasBaseline && !anyBaselineMoved ? (
                      <span className="text-muted-foreground ml-auto pl-2 text-[10px]">
                        no slips
                      </span>
                    ) : null}
                  </DropdownMenuCheckboxItem>
                  {isMaster ? null : (
                    <DropdownMenuCheckboxItem
                      className="rounded-sm"
                      checked={showProgressLine}
                      onCheckedChange={(v) => setShowProgressLine(Boolean(v))}
                      data-testid="gantt-progress-line-toggle"
                    >
                      Progress line
                      <span className="text-muted-foreground ml-auto pl-2 text-[10px]">
                        {statusDate ? `at ${formatDay(isoToDay(statusDate))}` : "at today"}
                      </span>
                    </DropdownMenuCheckboxItem>
                  )}
                  {isMaster ? (
                    <DropdownMenuCheckboxItem
                      className="rounded-sm"
                      checked={showOverlay}
                      disabled={!cpmOverlay.length}
                      onCheckedChange={(v) => setShowOverlay(Boolean(v))}
                      data-testid="gantt-overlay-toggle"
                    >
                      CPM overlay
                    </DropdownMenuCheckboxItem>
                  ) : null}
                  {loadCellCount(overallocation) ? (
                    <DropdownMenuCheckboxItem
                      className="rounded-sm"
                      checked={loadStripOpen}
                      onCheckedChange={(v) => setLoadStripOpen(Boolean(v))}
                    >
                      Resource load
                    </DropdownMenuCheckboxItem>
                  ) : null}
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel>Columns</DropdownMenuLabel>
                  {GANTT_COLUMNS.map((c) => (
                    <DropdownMenuCheckboxItem
                      key={c}
                      className="rounded-sm"
                      checked={tableCols.includes(c)}
                      data-gantt-column-toggle={c}
                      onCheckedChange={(v) =>
                        setTableCols((cols) =>
                          normalizeColumns(
                            v ? [...cols, c] : cols.filter((x) => x !== c)
                          )
                        )
                      }
                    >
                      {GANTT_COLUMN_LABEL[c]}
                    </DropdownMenuCheckboxItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
                    </div>
                  </PopoverContent>
                </Popover>
              </>
            )}
            {dockedToPopout ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <button
                    type="button"
                    className={cn(
                      buttonVariants({ variant: "outline", size: "sm" }),
                      "rounded-sm"
                    )}
                    data-testid="gantt-outline-menu"
                    disabled={
                      !parents.length && !allPackages.length && !memberGroups.length
                    }
                  />
                }
              >
                Outline
                <ChevronDown className="size-3.5" aria-hidden />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="min-w-44 rounded-sm">
                <DropdownMenuItem
                  className="rounded-sm"
                  onClick={() => setCollapsed(new Set())}
                >
                  Expand all
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="rounded-sm"
                  onClick={() =>
                    setCollapsed(
                      new Set([
                        ...parents,
                        ...memberGroups.map((g) => masterProjectGroupId(g.projectId)),
                        ...allPackages.map((p) => `pkg:${p.id}`),
                      ])
                    )
                  }
                >
                  Collapse all
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="rounded-sm"
                  data-gantt-wbs-level-2
                  disabled={!level2Collapsed.length && !memberGroups.length}
                  onClick={() =>
                    setCollapsed(
                      new Set([
                        ...level2Collapsed,
                        ...allPackages.map((p) => `pkg:${p.id}`),
                      ])
                    )
                  }
                >
                  WBS level 2
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            ) : null}
            {showDeps && modeNeedsFocus(linkMode) && !selected && !dockedToPopout ? (
              <span className="text-muted-foreground hidden text-xs xl:inline">
                Select a task to see its links
              </span>
            ) : null}
            <div className="ml-auto flex flex-wrap items-center gap-2">
              {pending ? (
                <span className="text-muted-foreground text-xs">Saving…</span>
              ) : refreshing ? (
                <span className="text-muted-foreground text-xs" data-testid="gantt-updating">
                  Updating…
                </span>
              ) : null}
              {dockedToPopout || isMaster ? null : <TaskUndoControls />}
              {canEdit && !isMaster && !chartOnly && !dockedToPopout ? (
                <Button
                  type="button"
                  size="sm"
                  variant={entryOn ? "default" : "outline"}
                  className="rounded-sm"
                  data-testid="entry-toggle"
                  aria-pressed={entryOn}
                  disabled={whatIfOn}
                  title={
                    whatIfOn
                      ? "Turn What-if off to type into the table"
                      : "Type tasks, durations, dates and predecessors straight into the table"
                  }
                  onClick={toggleEntry}
                >
                  <TableProperties className="size-3.5" aria-hidden />
                  {entryOn ? "Edit table: on" : "Edit table"}
                </Button>
              ) : null}
              {entryOn ? (
                <span
                  role="status"
                  data-testid="entry-status"
                  className={cn("max-w-[28rem] truncate text-xs", entryMsg?.error ? "text-destructive" : "text-muted-foreground")}
                  title={entryMsg?.text}
                >
                  {entrySaving > 0 ? "Saving…" : (entryMsg?.text ?? "")}
                </span>
              ) : null}
              {dockedToPopout ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-testid="gantt-open-popout"
                  aria-label="Open Gantt on second screen"
                  onClick={openSecondScreen}
                >
                  <Monitor className="size-3.5" aria-hidden />
                  Second screen
                </Button>
              ) : (
                <ScheduleToolsMenu
                  improve={
                    <>
                      {canEdit && !isMaster ? (
                        <ToolItem
                          label="Recover the finish"
                          hint="Win days back with overtime"
                          data-testid="gantt-recover-finish"
                          disabled={busy}
                          onClick={() => {
                            setRecoverLoaded(true);
                            setRecoverOpen(true);
                          }}
                        />
                      ) : null}
                      <ToolItem
                        label={whatIfOn ? "Stop the what-if" : "Try a what-if"}
                        hint="Test changes, dates stay put"
                        data-testid="whatif-toggle"
                        aria-pressed={whatIfOn}
                        disabled={!(canEdit || canManageLinks) || busy}
                        onClick={toggleWhatIf}
                      />
                      {isMaster ? null : (
                        <ToolItem
                          label="Check schedule"
                          hint="14 quality checks"
                          data-testid="gantt-check-schedule"
                          onClick={() => {
                            setCheckLoaded(true);
                            setCheckOpen(true);
                          }}
                        />
                      )}
                      {canEdit && !isMaster ? (
                        <>
                          <ToolItem
                            label="Save baseline"
                            hint="Freeze today's plan to compare against"
                            data-testid="gantt-save-baseline"
                            disabled={busy}
                            onClick={() => setSaveBaselineOpen(true)}
                          />
                          <ToolItem
                            label="Switch to automatic"
                            hint="Let links and calendars set the dates"
                            data-testid="gantt-switch-auto"
                            disabled={busy}
                            onClick={() => {
                              setSwitchLoaded(true);
                              setSwitchOpen(true);
                            }}
                          />
                          <ToolItem
                            label="New recurring task"
                            hint="Meetings, walks and inspections"
                            data-testid="gantt-new-recurring"
                            onClick={() => setNewRecurringOpen(true)}
                          />
                        </>
                      ) : null}
                    </>
                  }
                >
                  {canUpdateProject ? (
                    <ToolItem
                      label="Update project"
                      hint={statusDate ? `Last brought up to ${formatDay(isoToDay(statusDate))}` : "Bring progress up to a date"}
                      data-testid="gantt-update-project"
                      onClick={() => setUpdateProjectOpen(true)}
                    />
                  ) : null}
                  <ToolItem
                    label="Second screen"
                    hint="Chart on another monitor"
                    data-testid="gantt-open-popout"
                    aria-label="Open Gantt on second screen"
                    onClick={openSecondScreen}
                  />
                </ScheduleToolsMenu>
              )}
              {canEdit && !isMaster && !dockedToPopout ? (
                <Button type="button" size="sm" data-testid="gantt-add-task" onClick={() => setAddTaskOpen(true)}>
                  <Plus className="size-3.5" aria-hidden />
                  Add task
                </Button>
              ) : null}
            </div>
          </div>
        </ProjectToolbar>
      )}

      {canEdit && !isMaster && !dockedToPopout && !chartOnly ? (
        <>
                <SaveBaselineDialog
                  open={saveBaselineOpen}
                  onOpenChange={setSaveBaselineOpen}
                  projectId={projectId}
                  baselines={baselines}
                  onSaved={(saved) => {
                    // A read that left before this save would bring the list
                    // back without it (1.40): drop that reply and read again.
                    if (refreshRunning.current) refresh();
                    // So does the page's own refresh: keep it until a schedule includes it (1.41).
                    recentBaselinesRef.current = [
                      ...recentBaselinesRef.current,
                      { baseline: saved, at: Date.now() },
                    ];
                    // A number this one took is no longer the older baseline's.
                    setBaselines((b) => [
                      ...b.map((x) => (saved.slot != null && x.slot === saved.slot ? { ...x, slot: null } : x)),
                      saved,
                    ]);
                    setNotice(`Saved ${saved.name}`);
                  }}
                />
          <Dialog open={addTaskOpen} onOpenChange={setAddTaskOpen}>
            <DialogContent scrollable className="sm:max-w-2xl" data-testid="gantt-add-task-dialog">
              <DialogHeader>
                <DialogTitle>Add a task</DialogTitle>
              </DialogHeader>
              <DialogBody>
                <NewTaskForm
                  projectId={projectId}
                  tasks={tasks}
                  onCreated={(task) => {
                    setAddTaskOpen(false);
                    setTasks((list) => [...list, task]);
                    setSelected(task.id);
                    refresh();
                  }}
                  onCancel={() => setAddTaskOpen(false)}
                />
              </DialogBody>
            </DialogContent>
          </Dialog>
        </>
      ) : null}

      {chartOnly || dockedToPopout || !whatIfOn ? null : (
        <div className={cn(bleed && "border-b px-4 py-2 sm:px-6")}>
        <WhatIfPanel
          active={whatIfOn}
          scenarioId={whatIfId}
          overlayCount={whatIfOverlay.filter((o) => o.wouldMove).length}
          canManage={canEdit || canManageLinks}
          hideToggle
          onToggle={toggleWhatIf}
          onDiscarded={() => {
            setWhatIfId(null);
            setWhatIfOverlay([]);
            setWhatIfOn(false);
            setNotice("What-if overlay discarded. Stored dates unchanged.");
          }}
          onPromoted={() => {
            setWhatIfId(null);
            setWhatIfOverlay([]);
            setWhatIfOn(false);
            refresh();
          }}
          extra={
            selected ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="rounded-sm"
                data-testid="whatif-plus-7"
                disabled={busy || !whatIfId}
                onClick={() => {
                  const task = tasks.find((t) => t.id === selected);
                  if (task) overlayShift(task, 7);
                }}
              >
                +7d on selected task
              </Button>
            ) : null
          }
        />
        </div>
      )}

      {notice && !chartOnly ? (
        <p role="status" className={cn("text-sm", bleed && "border-b px-4 py-2 sm:px-6")}>
          {notice}
        </p>
      ) : null}

      <ConflictDialog
        open={conflictOpen}
        onOpenChange={setConflictOpen}
        entityLabel={conflictLabel}
        onReload={() => refresh()}
      />

      <Dialog
        open={pendingMove !== null}
        onOpenChange={(open) => {
          if (!open) setPendingMove(null);
        }}
      >
        <DialogContent className="rounded-sm">
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!pendingMove) return;
              if (whatIfOn) {
                overlayShift(pendingMove.task, pendingMove.delta, pendingMove.mode);
                setPendingMove(null);
                return;
              }
              if (!moveReason.trim()) return;
              if (pendingMove.mode === "move") {
                reschedule(pendingMove.task, pendingMove.delta, moveReason.trim());
              } else {
                resizeDates(
                  pendingMove.task,
                  pendingMove.delta,
                  pendingMove.mode,
                  moveReason.trim()
                );
              }
              setPendingMove(null);
            }}
          >
            <DialogHeader>
              <DialogTitle>
                {whatIfOn ? "What-if overlay" : "Reason for date change"}
              </DialogTitle>
              <DialogDescription>
                {pendingMove
                  ? whatIfOn
                    ? `Overlay “${pendingMove.task.title}” ${pendingMove.delta > 0 ? "later" : "earlier"} by ${Math.abs(pendingMove.delta)} day(s). Stored dates stay until Promote.`
                    : pendingMove.mode === "move"
                      ? `Move “${pendingMove.task.title}” ${pendingMove.delta > 0 ? "later" : "earlier"} by ${Math.abs(pendingMove.delta)} day(s). The baseline is kept.`
                      : (() => {
                          const next = draggedDates(pendingMove.task, pendingMove.delta, pendingMove.mode);
                          const which = pendingMove.mode === "start" ? "start" : "finish";
                          const day = pendingMove.mode === "start" ? next?.start : next?.end;
                          return `Change the ${which} of “${pendingMove.task.title}” to ${day ? formatDay(isoToDay(day)) : "—"}. The other date stays; the baseline is kept.`;
                        })()
                  : null}
              </DialogDescription>
            </DialogHeader>
            {whatIfOn ? null : (
              <input
                type="text"
                aria-label="Reason for date change"
                autoFocus
                required
                maxLength={500}
                value={moveReason}
                onChange={(e) => setMoveReason(e.target.value)}
                placeholder="e.g. Crane availability pushed this a week"
                className="border-input bg-background h-8 rounded-sm border px-2 text-sm"
              />
            )}
            <DialogFooter>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="rounded-sm"
                onClick={() => setPendingMove(null)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                className="rounded-sm"
                disabled={busy || (!whatIfOn && !moveReason.trim())}
              >
                {whatIfOn
                  ? "Overlay dates"
                  : pendingMove?.mode === "start"
                    ? "Change start"
                    : pendingMove?.mode === "end"
                      ? "Change finish"
                      : "Move task"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {barMenu ? renderBarMenu() : null}

      {linkFrom ? (
        <svg aria-hidden className="pointer-events-none fixed inset-0 z-[70] h-full w-full">
          <line
            ref={linkLine}
            x1={linkFrom.x0}
            y1={linkFrom.y0}
            x2={linkFrom.x0}
            y2={linkFrom.y0}
            className="stroke-primary"
            strokeWidth={2}
            strokeDasharray="5 3"
          />
        </svg>
      ) : null}
      <Dialog
        open={reasonAsk !== null}
        onOpenChange={(open) => {
          if (!open && reasonAsk) {
            reasonAsk.resolve(null);
            setReasonAsk(null);
          }
        }}
      >
        <DialogContent className="rounded-sm" data-testid="entry-reason-dialog">
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              const r = reasonText.trim();
              if (!reasonAsk || !r) return;
              reasonAsk.resolve(r);
              setReasonAsk(null);
            }}
          >
            <DialogHeader>
              <DialogTitle>Why are the dates changing?</DialogTitle>
              <DialogDescription>
                This project has a baseline, so date changes are kept with a reason
                {reasonAsk ? ` (${reasonAsk.label})` : ""}.
              </DialogDescription>
            </DialogHeader>
            <Input
              autoFocus
              aria-label="Reason"
              data-testid="entry-reason"
              value={reasonText}
              maxLength={500}
              placeholder="e.g. Client moved the handover"
              onChange={(e) => setReasonText(e.target.value)}
            />
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                className="rounded-sm"
                onClick={() => {
                  reasonAsk?.resolve(null);
                  setReasonAsk(null);
                }}
              >
                Don&apos;t save
              </Button>
              <Button type="submit" className="rounded-sm" disabled={!reasonText.trim()} data-testid="entry-reason-save">
                Save
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog
        open={shiftOffer !== null}
        onOpenChange={(open) => {
          if (!open) setShiftOffer(null);
        }}
      >
        <DialogContent className="rounded-sm sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Shift successors?</DialogTitle>
            <DialogDescription>
              {shiftOffer
                ? `“${shiftOffer.title}” moved later. Preview of dependent tasks:`
                : null}
            </DialogDescription>
          </DialogHeader>
          {shiftOffer ? (
            <SuccessorShiftPrompt
              taskId={shiftOffer.taskId}
              reasonRequired={reasonRequired}
              shifts={shiftOffer.shifts}
              defaultReason={shiftOffer.reason}
              onDone={(moved) => {
                setShiftOffer(null);
                if (moved.length) {
                  const movedIds = new Set(moved.map((m) => m.id));
                  recordUndo({
                    kind: "dates",
                    label: `Dates · ${moved.length} successor(s)`,
                    source: "dependency",
                    items: shiftOffer.shifts
                      .filter((s) => movedIds.has(s.id))
                      .map((s) => ({
                        taskId: s.id,
                        start_date: s.from.start,
                        end_date: s.from.end,
                      })),
                  });
                  setNotice(
                    `Shifted ${moved.length} successor(s) after “${shiftOffer.title}”`
                  );
                  refresh();
                }
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>

      {usageView !== "gantt" && !chartOnly && !dockedToPopout ? (
        <UsageGrid
          projectId={projectId}
          tasks={tasks}
          zoom={zoom}
          mode={usageView}
          canEdit={canEdit}
          onChanged={refresh}
        />
      ) : null}

      <div
        ref={splitRoot}
        hidden={usageView !== "gantt" && !chartOnly && !dockedToPopout}
        className={cn(
          "bg-card relative flex overflow-hidden",
          bleed ? "border-b" : "rounded-lg border",
          chartOnly
            ? "min-h-0 flex-1 border-0"
            : dockedToPopout
              ? "max-h-[calc(100dvh-10rem)]"
              : bleed
                ? "max-h-[max(24rem,calc(100dvh-13.5rem))] md:max-h-[max(24rem,calc(100dvh-10.25rem))]"
                : "max-h-[max(24rem,calc(100dvh-15rem))]",
          splitDragging && "cursor-col-resize select-none",
          styles.board
        )}
          data-gantt-board
          data-gantt-split={split.toFixed(3)}
          data-gantt-docked={dockedToPopout ? "true" : undefined}
          data-gantt-virtual
          data-gantt-row-count={lines.length}
          data-gantt-virtual-start={virt.start}
          data-gantt-virtual-end={virt.end}
          data-gantt-virtual-rendered={virt.rendered}
          data-gantt-hvirtual={hwin.on ? "true" : undefined}
          data-gantt-hwindow={hwin.on ? `${Math.round(hwin.from)}..${Math.round(hwin.to)}` : undefined}
          data-gantt-px={Math.round(px * 100) / 100}
          data-gantt-row-h={rowH}
          data-gantt-detail={detail}
          data-gantt-awaiting={awaiting ? "true" : undefined}
      >
        {chartOnly ? (
          <GanttStudio
            zoom={zoom}
            hoursZoom={showHoursZoom}
            px={px}
            custom={customPx != null}
            onZoomPreset={zoomPreset}
            onZoomBy={(f) => zoomTo(px * f)}
            onZoomPx={zoomTo}
            onFit={studioFit}
            canFitPhase={Boolean(selected && rowById.has(selected))}
            canFitTask={Boolean(selected && rowById.get(selected)?.span)}
            onToday={scrollToToday}
            density={density}
            onDensity={setDensity}
            detail={detail}
            showDeps={showDeps}
            onShowDeps={setShowDeps}
            linkMode={linkMode}
            onLinkMode={setLinkMode}
            trace={linkTrace}
            onTrace={setLinkTrace}
            linkStyle={linkStyle}
            onLinkStyle={setLinkStyle}
            packageLevel={packageLevel}
            onPackageLevel={setPackageLevel}
            showCritical={showCritical}
            onShowCritical={setShowCritical}
            showBaseline={showBaseline}
            onShowBaseline={setShowBaseline}
            baselines={baselines}
            baselinePick={pickedBaseline ? baselinePick : "auto"}
            onBaselinePick={setBaselinePick}
            slipped={slippedIds.length}
            onNextSlip={nextSlip}
            minimapOpen={minimapOpen}
            onMinimap={setMinimapOpen}
            followMain={followMain}
            onFollowMain={setFollowMain}
            linked={mainLinked}
            awaiting={awaiting}
            search={studioSearch}
            onPick={studioPick}
            searchFocusKey={searchFocusKey}
            topOffset={HEAD_H}
          />
        ) : null}
        {awaiting ? (
          <div
            className="text-muted-foreground absolute inset-0 z-[44] flex items-center justify-center text-sm"
            role="status"
            data-testid="gantt-awaiting"
          >
            Loading the schedule…
          </div>
        ) : null}
        {chartOnly ? null : (
          <div
            ref={tablePane}
            className={cn(
              "bg-background min-w-0 overflow-auto",
              !dockedToPopout && "border-r",
              styles.pane
            )}
            data-testid="gantt-table-pane"
            data-entry={entryOn ? "on" : undefined}
            tabIndex={entryOn ? 0 : undefined}
            role={entryOn ? "grid" : undefined}
            aria-label={entryOn ? "Gantt table. Type to edit; Insert adds a task; Alt+Shift+arrows indent." : undefined}
            aria-rowcount={entryOn ? entryNav.ids.length : undefined}
            onKeyDown={entryOn ? entryKeyDown : undefined}
            onPaste={entryOn ? entryPaste : undefined}
            onCopy={entryOn ? entryCopy : undefined}
            style={{
              width: dockedToPopout ? "100%" : `${split * 100}%`,
            }}
            onScroll={(e) => {
              hoverStore.clear();
              syncPaneScroll(e.currentTarget, chartPane.current);
              noteVirt();
            }}
          >
            <div style={{ minWidth: entryOn ? "41.5rem" : tableLayout.minWidth }}>
              {entryOn ? (
                <div
                  className="bg-background text-muted-foreground sticky top-0 z-40 border-b pb-2"
                  style={{ height: 52 }}
                >
                  <EntryHeader />
                </div>
              ) : (
              <div
                className="bg-background text-muted-foreground sticky top-0 z-40 grid items-end border-b pb-2 text-xs font-normal"
                style={{ height: 52, gridTemplateColumns: tableLayout.template }}
                data-testid="gantt-table-head"
                data-gantt-columns={tableLayout.columns.join(" ")}
              >
                <span className="pl-[3.25rem]">Task</span>
                {tableLayout.columns.map((c) =>
                  c === "mode" ? (
                    <span key={c} title="Scheduling mode: manual or automatic" className="flex justify-center">
                      <CalendarSync className="size-3.5" aria-hidden />
                      <span className="sr-only">{COLUMN_HEAD[c]}</span>
                    </span>
                  ) : (
                    <span
                      key={c}
                      className={c === "duration" ? "pr-3 text-right" : undefined}
                    >
                      {COLUMN_HEAD[c]}
                    </span>
                  )
                )}
                {chartOnly
                  ? null
                  : shownFields.map((d) => {
                      const dir = activeSort?.key === d.key ? activeSort.dir : null;
                      return (
                        <button
                          key={d.key}
                          type="button"
                          className="hover:text-foreground flex min-w-0 items-end gap-0.5 truncate pr-2 text-left"
                          title={`${d.label}${d.formula ? ` = ${d.formula}` : ""}. Click to sort.`}
                          aria-sort={dir === "asc" ? "ascending" : dir === "desc" ? "descending" : undefined}
                          data-testid={`gantt-field-head-${d.key}`}
                          onClick={() =>
                            setFieldSort(
                              dir === null ? { key: d.key, dir: "asc" } : dir === "asc" ? { key: d.key, dir: "desc" } : null
                            )
                          }
                        >
                          <span className="truncate">{d.label}</span>
                          {dir ? <span aria-hidden>{dir === "asc" ? "↑" : "↓"}</span> : null}
                        </button>
                      );
                    })}
              </div>
              )}
              {lines.length === 0 ? (
                <div
                  className="text-muted-foreground p-6 text-sm"
                  data-testid="gantt-empty"
                >
                  {horizon === "lookahead"
                    ? "Nothing in the next 21 days."
                    : entryOn
                      ? "No tasks yet. Type the first one in the row below."
                      : "No tasks yet. Add tasks on the Tasks tab to build the schedule."}
                </div>
              ) : (
                <div
                  style={{ height: lines.length * rowH }}
                  data-testid="gantt-table-rows"
                >
                  {virt.padTop ? (
                    <div
                      aria-hidden
                      data-gantt-spacer="top"
                      style={{ height: virt.padTop }}
                    />
                  ) : null}
                  {visibleLines.map((line) => {
                    const isGroup = line.kind === "group";
                    const isSelected =
                      line.kind === "task" && selected === line.row.task.id;
                    return (
                      <div
                        key={lineKey(line)}
                        className={cn(
                          "group/row hover:bg-muted/80 border-b",
                          isGroup && "bg-muted/50",
                          line.kind === "task" && highlightIds?.has(line.row.task.id) && "bg-amber-200/60 dark:bg-amber-400/20",
                          isSelected && "bg-primary/15",
                          lineCompleted(line) &&
                            "text-muted-foreground opacity-60"
                        )}
                        style={{ height: rowH }}
                        data-testid={lineTestId(line, "table")}
                        data-gantt-selected={isSelected ? "true" : undefined}
                        {...lineAttrs(line)}
                      >
                        {entryOn && line.kind === "task" ? (
                          <EntryRow
                            data={entryRowData(line.row, lineCompleted(line))}
                            store={entryStore}
                            rowH={rowH}
                            selected={isSelected}
                            onToggle={entryToggle}
                            onCommit={entryCommit}
                            onCellPointer={entryPointer}
                          />
                        ) : (
                          renderLeft(line)
                        )}
                      </div>
                    );
                  })}
                  {virt.padBottom ? (
                    <div
                      aria-hidden
                      data-gantt-spacer="bottom"
                      style={{ height: virt.padBottom }}
                    />
                  ) : null}
                </div>
              )}
              {entryOn ? (
                <EntryNewRow
                  disabled={false}
                  onAdd={entryAddRow}
                  onPasteRows={(raw, col) => entryPasteBlock(raw, entryNav.ids.length, col)}
                />
              ) : null}
            </div>
          </div>
        )}

        {chartOnly || dockedToPopout ? null : (
          <button
            type="button"
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize table and Gantt"
            aria-valuemin={Math.round(18)}
            aria-valuemax={Math.round(72)}
            aria-valuenow={Math.round(split * 100)}
            data-testid="gantt-split-handle"
            title="Drag to resize · double-click resets 40 / 60"
            className={styles.splitHandle}
            onPointerDown={onSplitPointerDown}
            onPointerMove={onSplitPointerMove}
            onPointerUp={onSplitPointerUp}
            onPointerCancel={() => setSplitDragging(false)}
            onDoubleClick={resetSplit}
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft") {
                e.preventDefault();
                const next = clampGanttSplit(split - 0.02);
                setSplit(next);
                writeGanttSplit(projectId, next);
              } else if (e.key === "ArrowRight") {
                e.preventDefault();
                const next = clampGanttSplit(split + 0.02);
                setSplit(next);
                writeGanttSplit(projectId, next);
              } else if (e.key === "Home" || e.key === "Enter") {
                e.preventDefault();
                resetSplit();
              }
            }}
          >
            <span className={styles.splitGrip} aria-hidden />
          </button>
        )}

        {dockedToPopout ? null : (
          <div
            ref={chartPane}
            className={cn("relative min-w-0 flex-1 overflow-auto", styles.pane)}
            data-testid="gantt-chart-pane"
            onScroll={(e) => {
              hoverStore.clear();
              if (!chartOnly)
                syncPaneScroll(e.currentTarget, tablePane.current);
              if (loadScroll.current)
                loadScroll.current.scrollLeft = e.currentTarget.scrollLeft;
              noteVirt();
            }}
          >
            <div
              className={cn(
                "relative",
                horizon === "lookahead" && "overflow-hidden",
                windowOn && "overflow-clip"
              )}
              style={{ width: timelineW }}
              data-gantt-window={windowOn ? `${dateWindow.from ?? ""}..${dateWindow.to ?? ""}` : undefined}
              data-gantt-days={totalDays}
              data-testid="gantt-timeline"
            >
              <GanttTimelineHeader
                top={shownTop}
                bottom={shownBottom}
                rangeStart={range.start}
                px={px}
                todayX={todayX}
                status={statusMark}
                height={HEAD_H}
                shortWords={shortWords}
              />

              <div className="relative" onPointerMove={onRowsPointerMove}>
                <GanttTimelineBackdrop
                  offDays={shownOffDays}
                  offShifts={shownOffShifts}
                  shortDays={shortDaysShown}
                  grid={shownBottom}
                  milestones={milestonesShown}
                  rangeStart={range.start}
                  px={px}
                  todayX={todayX}
                  statusX={statusX}
                  width={timelineW}
                />
                {progressPoints ? (
                  <svg
                    aria-hidden
                    className="pointer-events-none absolute top-0 left-0 z-[6] overflow-visible"
                    width={timelineW}
                    height={lines.length * rowH}
                    data-testid="gantt-progress-line"
                  >
                    <polyline points={progressPoints} fill="none" stroke="rgb(220 38 38)" strokeWidth={1.5} />
                  </svg>
                ) : null}

                {showDeps ? (
                  <GanttLinks
                    slots={linkIndex}
                    graph={linkGraph}
                    byKey={linkByKey}
                    mode={linkMode}
                    trace={linkTrace}
                    linkStyle={linkStyle}
                    detail={detail}
                    showCritical={showCritical}
                    selected={selected}
                    rowStart={virt.start}
                    rowEnd={virt.end}
                    hwin={hwin}
                    rowH={rowH}
                    width={timelineW}
                    height={lines.length * rowH}
                    store={hoverStore}
                    hitRef={linkHitRef}
                  />
                ) : null}

                <div
                  style={{ height: lines.length * rowH }}
                  data-testid="gantt-chart-rows"
                >
                  {virt.padTop ? (
                    <div
                      aria-hidden
                      data-gantt-spacer="top"
                      style={{ height: virt.padTop }}
                    />
                  ) : null}
                  {visibleLines.map((line) => {
                    const isGroup = line.kind === "group";
                    const isSelected =
                      line.kind === "task" && selected === line.row.task.id;
                    return (
                      <div
                        key={lineKey(line)}
                        className={cn(
                          "group/row hover:bg-foreground/[0.03] relative border-b",
                          isGroup && "bg-muted/50",
                          line.kind === "task" && highlightIds?.has(line.row.task.id) && "bg-amber-200/40 dark:bg-amber-400/10",
                          isSelected && "bg-primary/10",
                          lineCompleted(line) && "opacity-60",
                          line.kind === "task" && flashId === line.row.task.id && styles.found
                        )}
                        style={{ height: rowH }}
                        data-testid={lineTestId(line, "chart")}
                        data-gantt-selected={isSelected ? "true" : undefined}
                        {...lineAttrs(line)}
                      >
                        {renderTimeline(line)}
                      </div>
                    );
                  })}
                  {virt.padBottom ? (
                    <div
                      aria-hidden
                      data-gantt-spacer="bottom"
                      style={{ height: virt.padBottom }}
                    />
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {chartOnly || dockedToPopout || usageView !== "gantt" ? null : (
        <ResourceLoadStrip
          result={overallocation}
          org={isMaster}
          open={loadStripOpen}
          onOpenChange={setLoadStripOpen}
          leftWidth={chartLeft}
          timelineWidth={timelineW}
          x={x}
          px={px}
          rangeStart={range.start}
          rangeEnd={range.end}
          drawFrom={hWin.from}
          drawTo={hWin.to}
          scrollRef={loadScroll}
          chartPane={chartPane}
          activeResourceId={
            quickFilter?.startsWith("res:") ? quickFilter.slice(4) : null
          }
          onResource={(id, name) =>
            setQuickFilter(id ? `res:${id}` : null, name)
          }
        />
      )}

      {chartOnly && minimapBars ? (
        <GanttMinimap
          bars={minimapBars}
          rangeStart={range.start}
          rangeEnd={range.end}
          today={today}
          pane={chartPane}
          rowH={rowH}
          headH={HEAD_H}
          layoutKey={`${timelineW}:${lines.length}:${rowH}`}
        />
      ) : null}

      {chartOnly ? (
        <div className="shrink-0 px-3 py-1">
          <Legend master={isMaster} shortDays={scaleZoom === "day" && hasWorkingTimes(workCalendar)} />
        </div>
      ) : null}

      {chartOnly || dockedToPopout ? null : (
        <div
          className={cn(
            "flex flex-wrap items-center gap-x-1 gap-y-1 text-sm",
            bleed && "px-4 py-2 sm:px-6"
          )}
          data-testid="gantt-summary"
        >
          <span
            data-testid="gantt-overall-progress"
            data-progress={isMaster && stats.total === 0 ? "na" : stats.progress}
            className="mr-2 font-semibold tabular-nums"
          >
            {isMaster && stats.total === 0
              ? "No dated tasks"
              : `${stats.progress}% done${plannedNow == null ? "" : `, plan says ${plannedNow}%`}`}
          </span>
          <Stat
            label="tasks"
            value={stats.total}
            hint="Show all tasks"
            onClick={quickFilter ? () => setQuickFilter(null) : undefined}
          />
          <Stat label="in progress" value={stats.active} filter="active" current={quickFilter} onFilter={setQuickFilter} />
          <Stat
            label="overdue"
            value={stats.overdue}
            tone={stats.overdue ? "text-health-delayed font-semibold" : undefined}
            filter="overdue"
            current={quickFilter}
            onFilter={setQuickFilter}
          />
          <Stat
            label="at risk"
            value={stats.atRisk}
            tone={stats.atRisk ? "text-health-at-risk font-semibold" : undefined}
            hint="Flagged at risk, or due within 2 weeks and behind the expected progress"
            filter="at_risk"
            current={quickFilter}
            onFilter={setQuickFilter}
          />
          <Stat label="blocked" value={stats.blocked} filter="blocked" current={quickFilter} onFilter={setQuickFilter} />
          <Stat
            label="critical"
            value={stats.critical}
            hint="Tasks on the critical path: any delay moves the finish date"
            filter="critical"
            current={quickFilter}
            onFilter={setQuickFilter}
          />
          {isMaster ? (
            <span
              data-testid="gantt-interfaces"
              data-count={interfaceLinks.length}
              className="text-muted-foreground px-2 tabular-nums"
            >
              {interfaceLinks.length} interfaces
            </span>
          ) : null}
          {stats.end !== null ? (
            <span
              className="text-muted-foreground px-2 tabular-nums"
              title={stats.start !== null ? `${formatDay(stats.start)} – ${formatDay(stats.end)}` : undefined}
              data-testid="gantt-finish"
            >
              Finishes {formatDay(stats.end)}, {timeLeftLabel(stats.end, today)}
            </span>
          ) : null}
          <Popover>
            <PopoverTrigger render={<Button type="button" size="sm" variant="ghost" className="ml-auto" />}>
              Key and help
            </PopoverTrigger>
            <PopoverContent className="grid w-80 gap-4 p-4">
              <ScheduleHelp canEdit={canEdit} />
              <Legend master={isMaster} shortDays={scaleZoom === "day" && hasWorkingTimes(workCalendar)} />
            </PopoverContent>
          </Popover>
        </div>
      )}

      <GanttHoverCard store={hoverStore} render={renderHover} />
      <GanttLinkTipView store={hoverStore} describe={describeLink} />

      {drawer}
      {newRecurringOpen ? (
        <NewRecurringTaskDialog
          projectId={projectId}
          open={newRecurringOpen}
          onOpenChange={setNewRecurringOpen}
          onCreated={(res) => {
            mergeSeries(res.tasks, []);
            setSelected(res.tasks[0]?.id ?? null);
            const n = res.tasks.length - 1;
            setNotice(`Made ${res.tasks[0]?.title ?? "the recurring task"}: ${n} occurrence${n === 1 ? "" : "s"}`);
          }}
        />
      ) : null}
      {recoverLoaded ? (
        <RecoverFinishDialog projectId={projectId} open={recoverOpen} onOpenChange={setRecoverOpen} />
      ) : null}
      {checkLoaded ? (
        <ScheduleCheckDialog projectId={projectId} open={checkOpen} onOpenChange={setCheckOpen} onReveal={revealTask} />
      ) : null}
      {canUpdateProject ? (
        <UpdateProjectDialog
          projectId={projectId}
          open={updateProjectOpen}
          onOpenChange={setUpdateProjectOpen}
          statusDate={statusDate}
          today={todayIso}
          onApplied={onUpdateProjectApplied}
        />
      ) : null}
      {switchLoaded ? (
        <SwitchAutoDialog
          projectId={projectId}
          open={switchOpen}
          onOpenChange={setSwitchOpen}
          tasks={tasks}
          selectedTaskId={selected}
          defaultScheduleMode={defaultScheduleMode}
          canManage={canManageSchedule}
          onDefaultModeChange={setDefaultScheduleMode}
          onApplied={refresh}
        />
      ) : null}
    </div>
  );
}

/** One drawable link, placed (gantt-view linkIndex): numbers only, no paths. */
type LinkSlot = {
  edge: GanttLinkEdge;
  pb: BarBox;
  sb: BarBox;
  lo: number;
  hi: number;
  fromRow: number;
  toRow: number;
  xMin: number;
  xMax: number;
  critical: boolean;
  cross: boolean;
};

/** What a connector's tooltip says (1.25: WBS, the rule in words, slack). */
type LinkTip = {
  key: string;
  type: DependencyType;
  lag: number;
  /** Lag in hours (part-day scheduling); null = in days. */
  lagHours: number | null;
  elapsed: ElapsedLag | null;
  iface: boolean;
  critical: boolean;
  cross: boolean;
  pred: { wbs: string | null; name: string };
  succ: { wbs: string | null; name: string };
  /** The successor's total slack (days), when scheduled. */
  slack: number | null;
  sentence: string;
};

/**
 * The connectors near the viewport (1.25). Subscribes to the hovered task
 * and link itself, so hovering lights the chain without re-rendering the
 * Gantt; works out path strings only for links it draws, once per layout.
 */
const GanttLinks = memo(function GanttLinks({
  slots,
  graph,
  byKey,
  mode,
  trace,
  linkStyle,
  detail,
  showCritical,
  selected,
  rowStart,
  rowEnd,
  hwin,
  rowH,
  width,
  height,
  store,
  hitRef,
}: {
  slots: readonly LinkSlot[];
  graph: LinkGraph;
  byKey: ReadonlyMap<string, GanttLinkEdge>;
  mode: GanttLinkMode;
  trace: TraceDirection;
  linkStyle: GanttLinkStyle;
  detail: ReturnType<typeof ganttDetail>;
  showCritical: boolean;
  selected: string | null;
  rowStart: number;
  rowEnd: number;
  hwin: PxWindow;
  rowH: number;
  width: number;
  height: number;
  store: GanttHoverStore;
  hitRef: { current: ((x: number, y: number, clientX: number, clientY: number) => void) | null };
}) {
  const hoverTask = useHoveredTaskId(store);
  const hoverLink = useHoveredLinkKey(store);
  const chain = useMemo(() => {
    const focusLink = hoverLink ? (byKey.get(hoverLink) ?? null) : null;
    const hasLinks = (id: string) => Boolean(graph.in.get(id)?.length || graph.out.get(id)?.length);
    const focus = hoverTask && hasLinks(hoverTask) ? hoverTask : selected;
    return litChain({ graph, mode, direction: trace, focusTask: focus, focusLink });
  }, [graph, byKey, mode, trace, hoverTask, hoverLink, selected]);
  const chainLinks = chain?.links ?? null;
  const slotByKey = useMemo(() => new Map(slots.map((l) => [l.edge.key, l])), [slots]);
  // Paths for this layout, worked out the first time a link comes near the viewport.
  const cache = useMemo(() => {
    void slots;
    return new Map<string, GanttLinkShape>();
  }, [slots]);
  const near = useCallback(
    (l: LinkSlot) =>
      l.hi >= rowStart &&
      l.lo <= rowEnd - 1 &&
      (!hwin.on || (l.xMax >= hwin.from && l.xMin <= hwin.to)),
    [rowStart, rowEnd, hwin]
  );
  const shapeOf = useCallback(
    (l: LinkSlot): GanttLinkShape => {
      const hit = cache.get(l.edge.key);
      if (hit) return hit;
      countGantt("linkGeometry");
      const g = linkGeometry(l.edge.type, l.pb, l.sb, { rowHeight: rowH });
      const shape: GanttLinkShape = {
        key: l.edge.key,
        pred: l.edge.pred,
        succ: l.edge.succ,
        type: l.edge.type,
        lag: l.edge.lag,
        lagHours: l.edge.lagHours,
        elapsed: l.edge.elapsed,
        iface: l.edge.iface,
        critical: l.critical,
        cross: l.cross,
        d: g.d,
        arrow: g.arrow,
        labelX: g.labelX,
        labelY: g.labelY,
        labelAnchor: g.labelAnchor,
        fromRow: l.fromRow,
        toRow: l.toRow,
        points: g.points,
      };
      cache.set(l.edge.key, shape);
      return shape;
    },
    [cache, rowH]
  );
  /** The mode's links near the viewport (the chain is added below). */
  const base = useMemo(() => {
    const out: GanttLinkShape[] = [];
    for (const l of slots) {
      if (!near(l)) continue;
      if (!linkInMode(mode, { key: l.edge.key, critical: l.critical, cross: l.cross }, null)) continue;
      out.push(shapeOf(l));
    }
    return out;
  }, [slots, near, mode, shapeOf]);
  const shapes = useMemo(() => {
    if (!chainLinks?.size) return base;
    const have = new Set(base.map((l) => l.key));
    const extra: GanttLinkShape[] = [];
    for (const key of chainLinks) {
      if (have.has(key)) continue;
      const l = slotByKey.get(key);
      if (l && near(l)) extra.push(shapeOf(l));
    }
    return extra.length ? [...base, ...extra] : base;
  }, [base, chainLinks, slotByKey, near, shapeOf]);
  const restCount = chainLinks ? shapes.filter((l) => !chainLinks.has(l.key)).length : shapes.length;
  const bundled = restCount > LINK_BUNDLE_MIN;
  // Bundled links have no element of their own to hover: find them by geometry.
  useEffect(() => {
    if (!bundled) {
      hitRef.current = null;
      return;
    }
    hitRef.current = (lx, ly, clientX, clientY) => {
      const hit = hitTestLinks(shapes as (GanttLinkShape & { points: readonly [number, number][] })[], lx, ly, 5, chainLinks);
      store.setLink(hit ? { key: hit.key, x: clientX, y: clientY } : null);
    };
    return () => {
      hitRef.current = null;
    };
  }, [bundled, shapes, chainLinks, store, hitRef]);
  const onHover = useCallback((key: string, cx: number, cy: number) => store.setLink({ key, x: cx, y: cy }), [store]);
  const onLeave = useCallback(() => store.setLink(null), [store]);
  return (
    <GanttLinkLayer
      links={shapes}
      chain={chainLinks}
      mode={mode}
      showCritical={showCritical}
      width={width}
      height={height}
      onHover={onHover}
      onLeave={onLeave}
      linkStyle={linkStyle}
      detail={detail}
    />
  );
});

/** The hover card beside the mouse (subscribes to the hover store alone). */
function GanttHoverCard({ store, render }: { store: GanttHoverStore; render: (h: Hover) => ReactNode }) {
  const { hover } = useGanttHover(store);
  if (!hover) return null;
  const card = render(hover);
  if (!card) return null;
  return (
    <div
      role="tooltip"
      data-testid="gantt-hover"
      className="bg-popover text-popover-foreground pointer-events-none fixed z-50 flex w-72 flex-col gap-2 border p-3 shadow-[var(--elevation-float-hover)]"
      style={{
        left: Math.min(hover.x + 14, window.innerWidth - 300),
        top: Math.min(hover.y + 14, window.innerHeight - 280),
      }}
    >
      {card}
    </div>
  );
}

/** A connector's tooltip: the relationship, lag, both ends' WBS and names (1.25). */
function GanttLinkTipView({
  store,
  describe,
}: {
  store: GanttHoverStore;
  describe: (key: string) => LinkTip | null;
}) {
  const { link } = useGanttHover(store);
  const key = link?.key ?? null;
  const tip = useMemo(() => (key ? describe(key) : null), [key, describe]);
  if (!link || !tip) return null;
  const lag = lagWords(tip.lag, tip.lagHours, tip.elapsed);
  return (
    <div
      role="tooltip"
      data-testid="gantt-link-tip"
      data-link-key={tip.key}
      className="bg-popover text-popover-foreground pointer-events-none fixed z-50 flex w-80 max-w-[90vw] flex-col gap-1.5 border p-2.5 shadow-[var(--elevation-float-hover)]"
      style={{
        left: Math.min(link.x + 14, window.innerWidth - 340),
        top: Math.min(link.y + 14, window.innerHeight - 170),
      }}
    >
      <div className="flex items-center gap-2">
        <span
          data-testid="gantt-link-tip-type"
          className={cn(
            "inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] leading-none font-bold whitespace-nowrap tabular-nums",
            tip.critical
              ? "border-health-delayed bg-health-delayed/10 text-health-delayed"
              : "border-primary/40 bg-primary/10 text-primary"
          )}
        >
          {linkLabel(tip.type, tip.lag, tip.lagHours, tip.elapsed)}
        </span>
        <span className="text-muted-foreground text-[11px] whitespace-nowrap" data-testid="gantt-link-tip-rule">
          {LINK_TYPE_NAME[tip.type]}
          {lag ? ` · ${lag}` : ""}
        </span>
      </div>
      <div className="grid grid-cols-[auto_1fr] items-baseline gap-x-2 gap-y-0.5 text-xs leading-snug" data-testid="gantt-link-tip-names">
        <span className="text-muted-foreground text-[10px] font-semibold uppercase">From</span>
        <span className="min-w-0">
          {tip.pred.wbs ? (
            <span className="text-muted-foreground mr-1 tabular-nums" data-testid="gantt-link-tip-pred-wbs">
              {tip.pred.wbs}
            </span>
          ) : null}
          <span className="font-semibold">{tip.pred.name}</span>
        </span>
        <span className="text-muted-foreground text-[10px] font-semibold uppercase">To</span>
        <span className="min-w-0">
          {tip.succ.wbs ? (
            <span className="text-muted-foreground mr-1 tabular-nums" data-testid="gantt-link-tip-succ-wbs">
              {tip.succ.wbs}
            </span>
          ) : null}
          <span className="font-semibold">{tip.succ.name}</span>
        </span>
      </div>
      <p className="text-muted-foreground text-[11px] leading-snug">{tip.sentence}</p>
      {tip.iface || tip.critical || tip.cross || tip.slack != null ? (
        <p className="text-muted-foreground text-[10px]">
          {[
            tip.iface ? "Interface link (another project)" : null,
            tip.cross ? "Between work packages" : null,
            tip.critical ? "On the critical path" : null,
            !tip.critical && tip.slack != null ? `Successor slack ${tip.slack}d` : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      ) : null}
    </div>
  );
}

/** Mode column: a pin for manual, a calendar that syncs for automatic. */
function ModeCell({ taskId, mode, summary }: { taskId: string; mode: "manual" | "auto"; summary: boolean }) {
  const words =
    mode === "auto" && summary
      ? "Automatic: its dates roll up from its tasks"
      : `${SCHEDULE_MODE_LABEL[mode]}: ${SCHEDULE_MODE_HINT[mode].toLowerCase()}`;
  const Icon = mode === "auto" ? CalendarSync : Pin;
  return (
    <span
      role="img"
      aria-label={words}
      title={words}
      data-testid={`gantt-mode-${taskId}`}
      data-mode={mode}
      className={cn("flex justify-center", mode === "auto" ? "text-primary" : "text-muted-foreground")}
    >
      <Icon className="size-3.5" aria-hidden />
    </span>
  );
}

function Caret({ open }: { open: boolean }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 10 10"
      className={cn("motion-safe size-2.5", open ? "rotate-90" : "rotate-0")}
    >
      <path d="M3 1 L7 5 L3 9 z" fill="currentColor" />
    </svg>
  );
}

/** Deadline column: the date, red when the task finishes after it. */
function DeadlineCell({
  taskId,
  deadline,
  missed,
}: {
  taskId: string;
  deadline: ResolvedDeadline | null;
  missed: boolean;
}) {
  if (!deadline) return <span className="text-muted-foreground">—</span>;
  return (
    <span
      data-testid={`gantt-deadline-cell-${taskId}`}
      data-missed={missed ? "true" : "false"}
      className={cn("flex items-center gap-0.5", missed && "text-status-delayed font-semibold")}
      title={`${deadline.source === "contract" ? "Contract deadline" : "Deadline"}${missed ? " · finishes after it" : ""}`}
    >
      <DateCell day={isoToDay(deadline.date)} />
      {deadline.source === "contract" ? (
        <span aria-label="from contract" className="text-muted-foreground text-[9px]">
          C
        </span>
      ) : null}
    </span>
  );
}

function DateCell({ day, time }: { day?: number | null; time?: string | null }) {
  if (day === undefined || day === null) {
    return <span className="text-muted-foreground">—</span>;
  }
  const label = formatDay(day);
  // Part-day dates (1.25): the time only when set.
  return (
    <span className="tabular-nums" title={time ? `${label} ${time}` : label}>
      {label.slice(0, 6)}
      {time ? (
        <span> {time}</span>
      ) : (
        <span className="text-muted-foreground"> ’{label.slice(-2)}</span>
      )}
    </span>
  );
}

function Stat({
  label,
  value,
  tone,
  hint,
  filter,
  current,
  onFilter,
  active,
  onClick,
}: {
  label: string;
  value?: number | string;
  tone?: string;
  hint?: string;
  /** Clicking the tile shows only these tasks; clicking again clears it. */
  filter?: QuickFilter;
  current?: QuickFilter | null;
  onFilter?: (f: QuickFilter | null) => void;
  active?: boolean;
  onClick?: () => void;
}) {
  const on = active ?? (filter !== undefined && current === filter);
  const click = filter && onFilter ? () => onFilter(on ? null : filter) : onClick;
  return (
    <button
      type="button"
      className={cn(
        "text-muted-foreground enabled:hover:bg-muted enabled:hover:text-foreground rounded-md px-2 py-1 tabular-nums transition-colors",
        tone,
        on && "bg-primary/10 text-foreground font-semibold"
      )}
      title={hint ?? (filter ? (on ? "Show all tasks" : `Show only: ${label}`) : undefined)}
      aria-pressed={filter ? on : undefined}
      disabled={!click}
      data-gantt-stat={filter ?? label}
      onClick={click}
    >
      {value} {label}
    </button>
  );
}

/** A choice in a segmented control (zoom, range, chart). */
function segmentClass(on: boolean) {
  return cn(
    "h-7 rounded-md px-2 text-sm whitespace-nowrap transition-colors",
    on
      ? "bg-card text-foreground dark:bg-foreground/15 font-semibold shadow-sm"
      : "text-muted-foreground hover:text-foreground"
  );
}

/** Legend sample of a rounded connector (critical = coral halo). */
function LinkSwatch({ critical = false }: { critical?: boolean }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 22 12"
      className={cn("h-3 w-[22px] overflow-visible", styles.links)}
    >
      <g className={cn(styles.link, styles.linkLit, critical && styles.linkCrit)}>
        {critical ? <path className={styles.linkGlow} d="M1,2 H5 Q8,2 8,5 V7 Q8,10 11,10 H17" /> : null}
        <path className={styles.linkLine} d="M1,2 H5 Q8,2 8,5 V7 Q8,10 11,10 H17" />
        <path className={styles.linkHead} d="M21,10 L15,6.8 Q17.4,10 15,13.2 Z" />
      </g>
    </svg>
  );
}

/** "4 h of 8 h (short day)" for a short day's tooltip. */
function shortDayLabel(hours: number, calendar: WorkCalendar | null): string {
  const hpd = (calendar as { hoursPerDay?: number | null } | null)?.hoursPerDay ?? 8;
  const h = (n: number) => `${Math.round(n * 100) / 100} h`;
  return `${h(hours)} of ${h(hpd)} (short working day)`;
}

function Legend({ master = false, shortDays = false }: { master?: boolean; shortDays?: boolean }) {
  const items: { label: string; node: ReactNode }[] = [
    { label: "In progress", node: <span className="bg-primary h-2.5 w-5" /> },
    { label: "Done", node: <span className="bg-health-on-track h-2.5 w-5" /> },
    {
      label: "Overdue",
      node: <span className="bg-health-at-risk h-2.5 w-5" />,
    },
    {
      label: "At risk",
      node: (
        <span className="border-health-at-risk h-2.5 w-5 border border-dashed" />
      ),
    },
    {
      label: "Blocked",
      node: <span className="bg-health-delayed h-2.5 w-5" />,
    },
    {
      label: "Not started",
      node: <span className="border-border bg-muted h-2.5 w-5 border" />,
    },
    {
      label: "Summary (rolled up)",
      node: <span className="bg-foreground/70 h-1.5 w-5" />,
    },
    {
      label: "Milestone",
      node: <span className="bg-primary size-2.5 rotate-45" />,
    },
    {
      label: "Critical path ★",
      node: <span className="border-health-delayed h-2.5 w-5 border" />,
    },
    {
      label: "Baseline (first-set dates)",
      node: <span className="bg-muted-foreground/60 h-[4px] w-5" />,
    },
    {
      label: "Slip vs baseline",
      node: (
        <span className="text-destructive text-[10px] font-extrabold">+3d</span>
      ),
    },
    {
      label: "Link (dashed: from a start)",
      node: <LinkSwatch />,
    },
    {
      label: "Critical link",
      node: <LinkSwatch critical />,
    },
    { label: "Non-working day", node: <span className="bg-muted h-2.5 w-5" /> },
    ...(shortDays
      ? [{ label: "Short working day", node: <span className={cn("h-2.5 w-5 border", styles.shortDay)} /> }]
      : []),
    { label: "Today", node: <span className="bg-primary h-3 w-0.5" /> },
  ];
  if (master) {
    items.push(
      {
        label: "CPM overlay (dates unchanged)",
        node: <span className="bg-info h-[4px] w-5" />,
      },
      {
        label: "Interface link",
        node: (
          <span className="border-primary w-5 border-t-2 border-dotted" />
        ),
      }
    );
  }
  items.push({
    label: "What-if overlay (dates unchanged)",
    node: <span className="bg-health-at-risk h-[4px] w-5" />,
  });
  return (
    <ul className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1.5 text-[11px]">
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-1.5">
          {i.node}
          {i.label}
        </li>
      ))}
    </ul>
  );
}

export function GanttDockHide({ children }: { children: ReactNode }) {
  const [docked, setDocked] = useState(false);
  useEffect(() => subscribeGanttDocked(setDocked), []);
  if (docked) return null;
  return <>{children}</>;
}
