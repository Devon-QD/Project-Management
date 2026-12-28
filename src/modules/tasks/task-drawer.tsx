"use client";

import Link from "next/link";
import { progressSteps } from "@/modules/tasks/progress-steps";
import { PlanBar } from "@/components/plan-bar";
import { plannedTaskPct } from "@/lib/schedule/plan-tone";
import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { MessageCircleQuestion, X } from "lucide-react";

import { PresenceAvatars, usePresence } from "@/components/live/presence";
import { subscribeLive } from "@/components/live/live-connection";
import { LIVE_EVENT_NAME } from "@/components/live/use-live-refresh";
import { usePendingAction } from "@/hooks/use-pending-action";
import { useStableCallback } from "@/hooks/use-stable-callback";
import { motionAllowed } from "@/lib/layout/motion-pref";
import { talkTouchesActivity } from "@/lib/live/talk-types";
import type { LiveEvent } from "@/lib/live/types";
import { useSlideDrawer } from "@/hooks/use-slide-drawer";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { ConflictDialog } from "@/components/live/conflict-dialog";
import { useMentionDirectory } from "@/components/mentions/mention-directory";
import { MentionText } from "@/components/mentions/mention-text";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { newClientId } from "@/lib/client-id";
import { cn } from "@/lib/utils";
import { formatDayMonth } from "@/lib/format";
import {
  autoDayLabel,
  effectiveScheduleMode,
  SCHEDULE_MODE_HINT,
  SCHEDULE_MODE_LABEL,
  type LinkFix,
} from "@/lib/schedule/auto-schedule";
import { normalizeLevelPriority, priorityNumber, DO_NOT_LEVEL } from "@/lib/schedule/level-priority";
import { deadlineStatus } from "@/lib/schedule/deadline";
import { respectLinksAction, scheduleModeStateAction } from "@/modules/schedule/auto-actions";
import { RecurrenceSection } from "@/modules/schedule/recurrence-editor";
import { cpmTaskDuration } from "@/lib/schedule/cpm";
import { formatDuration, hasTimes, withTime } from "@/lib/schedule/part-day";
import type { TaskSegment } from "@/lib/schedule/segments";
import type { WorkCalendar } from "@/lib/working-days";
import {
  clearOverdueFlagAction,
  deleteTaskAction,
  getTaskDrawerAction,
  markOverdueAction,
  updateTaskAction,
} from "@/modules/tasks/actions";
import { setTaskParentAction } from "@/modules/schedule/import/actions";
import { TASK_PRIORITIES } from "@/modules/tasks/schemas";
import {
  CONSTRAINT_LABEL,
  CONSTRAINT_TYPES,
} from "@/modules/schedule/constraints";
import type {
  ScheduleAssignment,
  ScheduleCalendar,
  ScheduleResource,
} from "@/modules/schedule/import/store";
import {
  DependenciesEditor,
  OverridePrompt,
  WaitingOnText,
} from "@/modules/tasks/dependency-ui";
import { STATUS_LABEL } from "@/modules/schedule/gantt-model";
import { Can } from "@/components/can";
import { roleHasPermission } from "@/lib/permissions/matrix";
import { canEditTaskAs } from "@/lib/permissions/ui-scope";
import { useProjectAcl } from "@/modules/projects/project-acl-context";
import { NewTaskForm } from "@/modules/tasks/new-task-form";
import { TASK_STATUSES, progressSchema } from "@/modules/tasks/schemas";
import type {
  Task,
  TaskComment,
  TaskDateChange,
  TaskStatus,
  TaskStatusEvent,
  TaskStatusUpdate,
} from "@/modules/tasks/store";
import {
  currentPulse,
  latestPulse,
  type TaskActivity,
  type TimelineChange,
  type TimelineFilter,
} from "@/modules/tasks/activity";
import {
  getTaskActivityAction,
  setCommentPinnedAction,
} from "@/modules/tasks/activity-actions";
import {
  ActivityTimeline,
  KeyDecisions,
  PulsePill,
} from "@/modules/tasks/task-activity";
import { HealthSection, type HealthRequest } from "@/modules/tasks/task-health";
import type { TaskRiskEpisode } from "@/modules/tasks/episodes";
import {
  ChecklistAdd,
  DescriptionEditForm,
  OverdueFlagForm,
  TitleEditForm,
} from "@/modules/tasks/drawer-fields";
import { TaskPicker } from "@/modules/tasks/task-picker";
import { SuccessorsEditor } from "@/modules/tasks/successors-editor";
import type { InputRequest } from "@/modules/input-requests/model";
import {
  OpenRequestsPill,
  RequestInputForm,
} from "@/modules/input-requests/request-ui";
import {
  AssigneeSelect,
  BallInCourtSelect,
  BallInCourtText,
} from "@/modules/tasks/ball-in-court";
import { TaskUndoControls, useRecordTaskUndo } from "@/modules/tasks/task-undo";
import { DueBadge, VarianceText } from "@/modules/tasks/due-badge";
import { dueInfo, varianceDays } from "@/modules/tasks/overdue";
import { TaskDateEditor } from "@/modules/tasks/task-date-editor";
import { TaskResourcesEditor } from "@/modules/tasks/task-resources-editor";
import { TaskSplitEditor } from "@/modules/tasks/task-split-editor";
import { TaskFieldsSection } from "@/modules/custom-fields/task-fields-section";
import { statusLabel } from "@/lib/status-label";
import { withSummaryDates } from "@/lib/schedule/summary-dates";

/*
 * Sections that redraw only when their own props change (1.46.0). The panel
 * hands them stable callbacks and a task list that keeps its identity, so
 * a keystroke, a save elsewhere in the panel or a presence update no
 * longer redraws the link editors, resources or the timeline.
 */
const MemoDependenciesEditor = memo(DependenciesEditor);
const MemoSuccessorsEditor = memo(SuccessorsEditor);
const MemoActivityTimeline = memo(ActivityTimeline);
const MemoResourcesEditor = memo(TaskResourcesEditor);

/** Fields that decide which links a task breaks (the link check re-runs on them). */
function linkSignature(tasks: readonly Task[]): string {
  let out = "";
  for (const t of tasks) {
    out += `${t.id}|${t.start_date}|${t.end_date}|${t.start_time ?? ""}|${t.end_time ?? ""}|${t.schedule_mode ?? ""}|${t.calendar_id ?? ""}|${t.constraint_type ?? ""}|${t.constraint_date ?? ""}|${t.inactive ? 1 : 0}|${t.deleted_at ? 1 : 0}|`;
    for (const d of t.dependencies ?? []) {
      out += `${d.depends_on_task_id}:${d.type}:${d.lag_days}:${d.lag_unit ?? ""}:${d.lag_hours ?? ""},`;
    }
    out += "\n";
  }
  return out;
}

/** Timeline refresh after a live event or a task version bump (ms). */
const ACTIVITY_REFRESH_MS = 350;

/** Another session's comment / pulse / request: refresh this drawer's timeline. */
const LIVE_ACTIVITY_TYPES = new Set([
  "task_comment",
  "task_status_update",
  "input_request",
]);

/**
 * After a talk push (1.20.0) the slower live-event path for the same save
 * would fetch the timeline a second time; skip it inside this window.
 */
const TALK_COVERS_MS = 3_000;

/** Elevated right-hand panel; slides via `.pm-drawer` (globals.css). */
const DRAWER_PANEL_CLASS =
  "pm-drawer bg-elevated text-foreground fixed inset-y-0 right-0 z-40 w-full max-w-md border-l shadow-[var(--elevation-float-hover)] xl:shadow-none";

type Props = {
  taskId: string;
  role: string;
  actorId: string;
  /** YYYY-MM-DD in America/Port_of_Spain (from the server). */
  today: string;
  projectTasks: Task[];
  onClose: () => void;
  onUpdated: (task: Task) => void;
  onCreated: (task: Task) => void;
  onDeleted?: (task: Task) => void;
  /** A recurring series changed: its summary and occurrences, plus removed ids. */
  onSeriesChanged?: (tasks: Task[], removedIds: string[]) => void;
  /** Open another task in the drawer (e.g. an occurrence's series). */
  onOpenTask?: (taskId: string) => void;
};

export function TaskDrawer({
  taskId,
  role,
  actorId,
  today,
  projectTasks,
  onClose,
  onUpdated,
  onCreated,
  onDeleted,
  onSeriesChanged,
  onOpenTask,
}: Props) {
  // The row is already on the page: draw the panel at once (1.46.0) and
  // fill the rest (history, resources, links) when the server answers.
  const [task, setTask] = useState<Task | null>(
    () => projectTasks.find((t) => t.id === taskId) ?? null
  );
  /** The server's part of the panel has arrived for this task. */
  const [loaded, setLoaded] = useState(false);
  const [comments, setComments] = useState<TaskComment[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [addingSubtask, setAddingSubtask] = useState(false);
  const [editingDescription, setEditingDescription] = useState(false);
  const [editingDates, setEditingDates] = useState(false);
  const [dateChanges, setDateChanges] = useState<TaskDateChange[]>([]);
  const [statusEvents, setStatusEvents] = useState<TaskStatusEvent[]>([]);
  const [statusUpdates, setStatusUpdates] = useState<TaskStatusUpdate[]>([]);
  const [episodes, setEpisodes] = useState<TaskRiskEpisode[]>([]);
  /** A Status-list choice (Blocked, or leaving Blocked) for Health to ask about. */
  const [healthRequest, setHealthRequest] = useState<HealthRequest | null>(null);
  const [inputRequests, setInputRequests] = useState<InputRequest[]>([]);
  const [requesting, setRequesting] = useState(false);
  const [requestNote, setRequestNote] = useState<string | null>(null);
  const [auditChanges, setAuditChanges] = useState<TimelineChange[]>([]);
  const [activityFilter, setActivityFilter] = useState<TimelineFilter>("all");
  const [held, setHeld] = useState<{
    status: TaskStatus;
    message: string;
  } | null>(null);
  const [flagging, setFlagging] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [calendars, setCalendars] = useState<ScheduleCalendar[]>([]);
  const [resources, setResources] = useState<ScheduleResource[]>([]);
  const [assignments, setAssignments] = useState<ScheduleAssignment[]>([]);
  const [costCodes, setCostCodes] = useState<{ id: string; code: string; name: string }[]>([]);
  /** The contract deadline's date for contract-generated tasks ("from contract"). */
  const [contractDeadline, setContractDeadline] = useState<string | null>(null);
  const [workCalendar, setWorkCalendar] = useState<WorkCalendar | null>(null);
  /** A split task's pieces (from the Split block), for the effort maths. */
  const [segments, setSegments] = useState<TaskSegment[]>([]);
  /** Links this task's dates break, with Respect links' dates (1.23). */
  const [linkWarning, setLinkWarning] = useState<LinkFix | null>(null);
  /** Part-day scheduling on the project (1.25). */
  const [partDay, setPartDay] = useState(false);
  const [hoursPerDay, setHoursPerDay] = useState(8);
  /** The project has a baseline: date changes need a reason (1.33). */
  const [reasonRequired, setReasonRequired] = useState<boolean | undefined>(undefined);
  /** Switching a contract-tied task to automatic: asked first. */
  const [contractAsk, setContractAsk] = useState<string | null>(null);
  const [scheduleNote, setScheduleNote] = useState<string | null>(null);
  const { byId } = useMentionDirectory();
  const [pending, start] = usePendingAction();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [conflictOpen, setConflictOpen] = useState(false);
  const recordUndo = useRecordTaskUndo();
  const drawer = useSlideDrawer(onClose);
  const viewers = usePresence(
    "task",
    taskId,
    editingTitle || editingDescription || editingDates || flagging || requesting
  );

  /** A save landed: this task, and any automatic tasks it moved. */
  function applySaved(res: { task: Task; rescheduled?: readonly Task[] }) {
    setTask(res.task);
    onUpdated(res.task);
    for (const t of res.rescheduled ?? []) if (t.id !== res.task.id) onUpdated(t);
  }

  function noteSaveError(res: {
    error?: string;
    message?: string;
    task?: Task;
  }) {
    if (res.error === "conflict") setConflictOpen(true);
    setError(res.message ?? res.error ?? "Could not save");
    if (res.task) setTask(res.task);
  }

  // Saves that show at once (1.46.0): ticks and status changes go on screen
  // before the server answers and are sent one after another, each with the
  // version the previous one returned. A refusal puts the server's row back.
  const savesInFlight = useRef(0);
  const saveChain = useRef<Promise<void>>(Promise.resolve());
  const burstFailed = useRef(false);
  /** The last row the server confirmed (what a queued save builds on). */
  const confirmed = useRef<Task | null>(task);
  /** What is on screen, including saves not answered yet. */
  const shownTask = useRef<Task | null>(task);
  shownTask.current = task;
  useEffect(() => {
    if (savesInFlight.current === 0) confirmed.current = task;
  }, [task]);

  type QueuedResult = {
    ok: boolean;
    task?: Task;
    rescheduled?: readonly Task[];
    error?: string;
    message?: string;
  };
  type QueuedDone = { task: Task; rescheduled?: readonly Task[] };
  function queueSave(
    optimistic: (t: Task) => Task,
    send: (base: Task, next: Task) => Promise<QueuedResult>,
    handlers: {
      onDone?: (res: QueuedDone) => void;
      onFail?: (res: QueuedResult) => void;
    } = {}
  ) {
    const cur = shownTask.current;
    if (!cur) return;
    const next = optimistic(cur);
    shownTask.current = next;
    setTask(next);
    savesInFlight.current += 1;
    const step = async () => {
      if (burstFailed.current) {
        savesInFlight.current -= 1;
        if (savesInFlight.current === 0) burstFailed.current = false;
        return;
      }
      const base = confirmed.current ?? next;
      let res: QueuedResult;
      try {
        res = await send(base, next);
      } catch {
        res = { ok: false, error: "network", message: "Could not save. Check your connection and try again." };
      }
      savesInFlight.current -= 1;
      const idle = savesInFlight.current === 0;
      if (res.ok && res.task) {
        const saved = res.task;
        confirmed.current = saved;
        onUpdated(saved);
        for (const t of res.rescheduled ?? []) if (t.id !== saved.id) onUpdated(t);
        if (idle) setTask(saved);
        handlers.onDone?.({ task: saved, rescheduled: res.rescheduled });
      } else {
        burstFailed.current = !idle;
        const back = res.task ?? confirmed.current;
        if (back) confirmed.current = back;
        setTask(back);
        if (handlers.onFail) handlers.onFail(res);
        else noteSaveError(res);
      }
      if (idle) burstFailed.current = false;
    };
    const run = saveChain.current.then(step);
    saveChain.current = run;
    // `pending` covers queued saves too, so other buttons wait as before.
    start(() => run);
  }

  const listRef = useRef(projectTasks);
  listRef.current = projectTasks;
  useEffect(() => {
    let live = true;
    setLoaded(false);
    const fromList = listRef.current.find((t) => t.id === taskId) ?? null;
    if (fromList) {
      setTask((cur) =>
        cur && cur.id === taskId && cur.version >= fromList.version ? cur : fromList
      );
    }
    getTaskDrawerAction(taskId)
      .then((data) => {
        if (!live) return;
        if (!data) {
          setLoaded(true);
          return;
        }
        setTask((cur) =>
          savesInFlight.current > 0 && cur?.id === data.task.id
            ? cur
            : !cur || cur.id !== data.task.id || data.task.version >= cur.version
              ? data.task
              : cur
        );
        setComments(data.comments);
        setDateChanges(data.dateChanges);
        setStatusEvents(data.statusEvents ?? []);
        setStatusUpdates(data.statusUpdates ?? []);
        setEpisodes(data.episodes ?? []);
        setInputRequests(data.inputRequests ?? []);
        setAuditChanges(data.changes ?? []);
        setCalendars(data.calendars ?? []);
        setResources(data.resources ?? []);
        setAssignments(data.assignments ?? []);
        setCostCodes(data.costCodes ?? []);
        setContractDeadline(data.contractDeadline ?? null);
        setWorkCalendar(data.workCalendar ?? null);
        setLinkWarning(data.linkWarning ?? null);
        setPartDay(Boolean(data.partDay));
        setHoursPerDay(data.hoursPerDay ?? 8);
        setReasonRequired(data.reasonRequired);
        setLoaded(true);
      })
      .catch(() => {
        if (live) setError("Could not load this task's details. Close it and open it again.");
      });
    setContractAsk(null);
    setScheduleNote(null);
    setHealthRequest(null);
    return () => {
      live = false;
    };
  }, [taskId]);

  // Something in the project moved: is a link of this task broken now?
  // Only dates, links and scheduling settings can change that (1.46.0: a
  // tick or a note elsewhere no longer re-runs the whole-project check).
  const linkSig = useMemo(() => linkSignature(projectTasks), [projectTasks]);
  const warnedSig = useRef(linkSig);
  const projectId = task?.project_id ?? null;
  useEffect(() => {
    if (!projectId || warnedSig.current === linkSig) return;
    warnedSig.current = linkSig;
    const t = window.setTimeout(() => {
      scheduleModeStateAction(projectId)
        .then((state) => setLinkWarning(state.linkWarnings[taskId] ?? null))
        .catch(() => {
          /* keep the last warning */
        });
    }, 600);
    return () => window.clearTimeout(t);
  }, [linkSig, projectId, taskId]);

  useEffect(() => {
    const latest = projectTasks.find((t) => t.id === taskId);
    if (!latest) {
      onClose();
      return;
    }
    // Our own saves are on screen already; their answers set the row.
    if (savesInFlight.current > 0) return;
    setTask((cur) => {
      if (!cur || cur.id !== latest.id || latest.version > cur.version) return latest;
      return cur;
    });
    // onClose is an inline parent callback; only react to the task list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectTasks, taskId]);

  const applyActivity = useCallback((a: TaskActivity) => {
    setComments(a.comments);
    setDateChanges(a.dateChanges);
    setStatusEvents(a.statusEvents);
    setStatusUpdates(a.statusUpdates);
    if (a.episodes) setEpisodes(a.episodes);
    setInputRequests(a.inputRequests ?? []);
    setAuditChanges(a.changes);
  }, []);

  // One timeline fetch at a time; a push during a fetch runs one more after
  // it, so the newest comment is never left out and answers never race.
  const activityFetch = useRef({ running: false, again: false });
  const currentTaskId = useRef(taskId);
  currentTaskId.current = taskId;
  const refreshActivity = useCallback(async () => {
    const st = activityFetch.current;
    if (st.running) {
      st.again = true;
      return;
    }
    st.running = true;
    try {
      do {
        st.again = false;
        // The task open now (it may have changed while a fetch ran).
        const id = currentTaskId.current;
        const a = await getTaskActivityAction(id);
        if (a && currentTaskId.current === id) applyActivity(a);
      } while (st.again);
    } catch {
      /* offline: the next push or resync fetches again */
    } finally {
      st.running = false;
    }
  }, [applyActivity]);

  // Task conversations (1.20.0): a comment, reply, pulse, request or answer
  // on this task is pushed the moment it is saved, on any worker. Fetch at
  // once (no debounce), and again when the stream comes back after a gap.
  const lastTalkAt = useRef(0);
  useEffect(() => {
    return subscribeLive((msg) => {
      const mine =
        msg.type === "talk" &&
        msg.talk.taskId === taskId &&
        talkTouchesActivity(msg.talk);
      if (!mine && msg.type !== "resync") return;
      lastTalkAt.current = Date.now();
      void refreshActivity();
    });
  }, [taskId, refreshActivity]);

  // Any saved edit bumps the task version (here or from another session via
  // the live task list): pull the timeline again so the change shows up.
  const version = task?.version ?? null;
  const seenVersion = useRef<number | null>(null);
  useEffect(() => {
    if (version === null) return;
    if (seenVersion.current === null || seenVersion.current === version) {
      seenVersion.current = version;
      return;
    }
    seenVersion.current = version;
    const timer = setTimeout(() => void refreshActivity(), ACTIVITY_REFRESH_MS);
    return () => clearTimeout(timer);
  }, [version, refreshActivity]);

  // Comments, pulses and requests don't touch the task row: follow them live.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    function onLive(e: Event) {
      const detail = (e as CustomEvent<LiveEvent>).detail;
      if (!detail || !LIVE_ACTIVITY_TYPES.has(detail.entityType)) return;
      if (document.documentElement.dataset.liveHold === "1") return;
      // Already fetched for this save when its push arrived.
      if (Date.now() - lastTalkAt.current < TALK_COVERS_MS) return;
      clearTimeout(timer);
      timer = setTimeout(() => void refreshActivity(), ACTIVITY_REFRESH_MS);
    }
    window.addEventListener(LIVE_EVENT_NAME, onLive);
    return () => {
      window.removeEventListener(LIVE_EVENT_NAME, onLive);
      clearTimeout(timer);
    };
  }, [refreshActivity]);

  const activity = useMemo<TaskActivity>(
    () => ({
      comments,
      dateChanges,
      statusEvents,
      statusUpdates,
      inputRequests,
      changes: auditChanges,
    }),
    [comments, dateChanges, statusEvents, statusUpdates, inputRequests, auditChanges]
  );

  const { canWrite } = useProjectAcl();

  // ---- Stable handlers (1.46.0) ------------------------------------------
  // The sections below are memoised; handing them the same functions on
  // every render lets a tick or a typed letter redraw only what changed.
  const upsertComment = useCallback((c: TaskComment) => {
    setComments((list) =>
      list.some((x) => x.id === c.id)
        ? list.map((x) => (x.id === c.id ? c : x))
        : [...list, c]
    );
  }, []);
  const upsertRequest = useCallback((r: InputRequest) => {
    setInputRequests((list) =>
      list.some((x) => x.id === r.id)
        ? list.map((x) => (x.id === r.id ? r : x))
        : [...list, r]
    );
  }, []);
  const onComment = useCallback(
    (c: TaskComment) => {
      setError(null);
      upsertComment(c);
    },
    [upsertComment]
  );
  const onFailed = useStableCallback(noteSaveError);
  const canEditOther = useCallback(
    (t: Task) =>
      canWrite &&
      (canEditTaskAs(role, actorId, t) || !roleHasPermission(role, "tasks.edit")),
    [canWrite, role, actorId]
  );
  const onDepsSaved = useStableCallback((t: Task) => {
    setTask(t);
    onUpdated(t);
  });
  const onSuccessorSaved = useStableCallback((t: Task) => {
    if (t.id === shownTask.current?.id) setTask(t);
    onUpdated(t);
  });
  const onResourcesSaved = useStableCallback((t: Task, rows: ScheduleAssignment[]) => {
    setAssignments(rows);
    setTask(t);
    onUpdated(t);
    void getTaskDrawerAction(t.id).then((d) => {
      if (d) setDateChanges(d.dateChanges);
    });
  });
  const onResourcesTask = useStableCallback((t: Task) => {
    setTask(t);
    onUpdated(t);
  });
  const onSuccessorsMoved = useStableCallback((moved: Task[]) => moved.forEach(onUpdated));
  const cancelDescription = useCallback(() => setEditingDescription(false), []);
  const cancelFlagging = useCallback(() => setFlagging(false), []);
  const onHealthRequestHandled = useCallback(() => setHealthRequest(null), []);

  // Title and description show the new text at once (1.46.0).
  const saveTitle = useStableCallback((title: string) => {
    setEditingTitle(false);
    if (title === shownTask.current?.title) return;
    queueSave(
      (t) => ({ ...t, title }),
      (base) => updateTaskAction({ taskId: base.id, version: base.version, title }),
      {
        onFail: (res) => {
          noteSaveError(res);
          setEditingTitle(true);
        },
      }
    );
  });
  const saveDescription = useStableCallback((description: string) => {
    setEditingDescription(false);
    if (description === shownTask.current?.description) return;
    queueSave(
      (t) => ({ ...t, description }),
      (base) =>
        updateTaskAction({ taskId: base.id, version: base.version, description }),
      {
        onDone: () => setError(null),
        onFail: (res) => {
          noteSaveError(res);
          setEditingDescription(true);
        },
      }
    );
  });
  const markOverdue = useStableCallback((reason: string) => {
    queueSave(
      (t) => t,
      async (base) => {
        const res = await markOverdueAction({
          taskId: base.id,
          version: base.version,
          reason,
        });
        return res.ok ? res : { ...res, error: res.message };
      },
      {
        onDone: () => {
          setError(null);
          setFlagging(false);
        },
        onFail: (res) => setError(res.message ?? "Could not save"),
      }
    );
  });

  // Checklist: a tick or a new item shows at once; saves go one by one.
  const toggleCheck = useStableCallback((itemId: string) => {
    const flip = (t: Task) => ({
      ...t,
      checklist: t.checklist.map((c) => (c.id === itemId ? { ...c, done: !c.done } : c)),
    });
    queueSave(flip, (base, next) =>
      updateTaskAction({
        taskId: base.id,
        version: base.version,
        checklist: next.checklist,
      })
    );
  });
  const addCheck = useStableCallback((text: string) => {
    const item = { id: newClientId(), text, done: false };
    queueSave(
      (t) => ({ ...t, checklist: [...t.checklist, item] }),
      (base, next) =>
        updateTaskAction({
          taskId: base.id,
          version: base.version,
          checklist: next.checklist,
        })
    );
  });

  // Status: shows at once. Blocked (and leaving Blocked while a blocked
  // episode is open) goes through Health, which asks for the note and date.
  const openEp = episodes.find((e) => e.closed_on == null) ?? null;
  const changeStatus = useStableCallback(
    (status: TaskStatus, override_reason?: string) => {
      const cur = shownTask.current;
      if (!cur || status === cur.status) return;
      if (status === "blocked") {
        setHealthRequest({ pulse: "blocked", nonce: Date.now() });
        return;
      }
      if (
        cur.status === "blocked" &&
        openEp?.level === "blocked" &&
        (status === "todo" || status === "in_progress")
      ) {
        setHealthRequest({ pulse: "on_track", status, nonce: Date.now() });
        return;
      }
      const before = cur;
      const done = status === "done" ? { progress: 100 } : {};
      queueSave(
        (t) => ({ ...t, status, ...done }),
        (base) =>
          updateTaskAction({
            taskId: base.id,
            version: base.version,
            status,
            ...done,
            override_reason,
          }),
        {
          onDone: () => {
            setHeld(null);
            setError(null);
            recordUndo({
              kind: "status",
              label: `Status · ${before.title}`,
              taskId: before.id,
              status: before.status,
              progress: before.progress,
            });
          },
          onFail: (res) => {
            if (res.error === "waiting" || res.error === "override_denied") {
              setHeld({ status, message: res.message ?? "Waiting on predecessors" });
            } else {
              noteSaveError(res);
            }
          },
        }
      );
    }
  );
  const onHealthSaved = useStableCallback(
    (update: TaskStatusUpdate, t: Task, episode: TaskRiskEpisode | null) => {
      setError(null);
      setHeld(null);
      setStatusUpdates((list) => [update, ...list.filter((u) => u.id !== update.id)]);
      if (episode) {
        setEpisodes((list) => [episode, ...list.filter((e) => e.id !== episode.id)]);
      }
      setTask((cur) => (!cur || cur.id !== t.id || t.version >= cur.version ? t : cur));
      // Even when the flag didn't move, the Gantt's at-risk reason may have.
      onUpdated(t);
    }
  );

  // Lists the link editors and the subtasks read, rebuilt only when the
  // project's tasks or this task change.
  const linkTasks = useMemo(
    () => (task ? projectTasks.map((t) => (t.id === task.id ? task : t)) : projectTasks),
    [projectTasks, task]
  );
  /** The task with the dates to show: a summary runs from its first task to its last. */
  const datedTask = useMemo(
    () => (task ? (withSummaryDates(linkTasks).find((t) => t.id === task.id) ?? task) : null),
    [linkTasks, task]
  );
  const ownId = task?.id ?? taskId;
  const subtasks = useMemo(
    () => projectTasks.filter((t) => t.parent_id === ownId),
    [projectTasks, ownId]
  );
  /** Parent choices: any task but this one; its own subtasks are greyed. */
  const parentChoices = useMemo(() => {
    const below = new Set<string>([ownId]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const t of projectTasks) {
        if (t.parent_id && below.has(t.parent_id) && !below.has(t.id)) {
          below.add(t.id);
          grew = true;
        }
      }
    }
    return { tasks: projectTasks.filter((t) => t.id !== ownId), below };
  }, [projectTasks, ownId]);
  const parentUnavailable = useCallback(
    (t: { id: string }) => (parentChoices.below.has(t.id) ? "a subtask of this task" : null),
    [parentChoices]
  );
  const changeParent = useStableCallback((parentId: string | null) => {
    const cur = shownTask.current;
    if (!cur || parentId === (cur.parent_id ?? null)) return;
    queueSave(
      (t) => ({ ...t, parent_id: parentId }),
      (base) => setTaskParentAction({ taskId: base.id, version: base.version, parentId }),
      { onFail: (res) => setError(res.error ?? res.message ?? "Could not save") }
    );
  });

  // The top of the panel paints first; the long sections follow a moment
  // later, so opening a task feels instant on big projects.
  const showLower = useDeferredValue(true, false);

  if (!task) {
    return (
      <div
        {...drawer.panelProps}
        className={cn(DRAWER_PANEL_CLASS, "p-6")}
      >
        Loading…
      </div>
    );
  }

  const canEdit =
    canWrite &&
    (canEditTaskAs(role, actorId, task) ||
      !roleHasPermission(role, "tasks.edit"));
  const canComment = canWrite;
  /** A successor's link lives on that task, so its edit rights apply. */
  const latest = latestPulse(statusUpdates);
  const pulseView = currentPulse(task, latest);

  function jumpToComment(commentId: string) {
    setActivityFilter("all");
    requestAnimationFrame(() => {
      const el = document.getElementById(`comment-${commentId}`);
      if (!el) return;
      el.scrollIntoView({
        block: "center",
        behavior: motionAllowed() ? "smooth" : "auto",
      });
      el.classList.remove("mention-highlight");
      void el.offsetWidth;
      el.classList.add("mention-highlight");
      setTimeout(() => el.classList.remove("mention-highlight"), 6000);
    });
  }

  function jumpToRequest(requestId: string) {
    setActivityFilter("all");
    requestAnimationFrame(() => {
      const el = document.getElementById(`request-${requestId}`);
      if (!el) return;
      el.scrollIntoView({
        block: "center",
        behavior: motionAllowed() ? "smooth" : "auto",
      });
      el.classList.remove("mention-highlight");
      void el.offsetWidth;
      el.classList.add("mention-highlight");
      setTimeout(() => el.classList.remove("mention-highlight"), 6000);
    });
  }

  function focusPulse() {
    const el = document.getElementById("task-pulse");
    el?.scrollIntoView({
      block: "center",
      behavior: motionAllowed() ? "smooth" : "auto",
    });
    el?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"], button')
      ?.focus({ preventScroll: true });
  }
  function saveProgress(progress: number) {
    if (!task || progress === task.progress) return;
    start(async () => {
      const res = await updateTaskAction({
        taskId: task.id,
        version: task.version,
        progress,
      });
      if (!res.ok) {
        noteSaveError(res);
        if (res.task) setTask(res.task);
        return;
      }
      applySaved(res);
    });
  }
  const canDelete = canWrite && roleHasPermission(role, "tasks.delete");
  const canOverride = roleHasPermission(role, "tasks.manage");
  const shown = datedTask ?? task;
  const due = dueInfo(shown, today);
  const hasChildren = subtasks.length > 0;
  const followers =
    task.progress >= 100
      ? []
      : linkTasks.filter((t) => t.dependencies?.some((d) => d.depends_on_task_id === task.id));
  const deleteBlocked =
    task.date_locked ||
    Boolean(task.is_time_bar) ||
    Boolean(task.contract_id) ||
    Boolean(task.auto_generated) ||
    hasChildren;

  return (
    <div
      {...drawer.panelProps}
      role="dialog"
      aria-label={task.title}
      data-saving={pending || undefined}
      className={cn(DRAWER_PANEL_CLASS, "flex flex-col")}
    >
      <div className="flex items-start justify-between border-b p-4">
        <div className="min-w-0 flex-1">
          <PresenceAvatars viewers={viewers} className="mb-1.5" />
          {editingTitle && canEdit ? (
            <TitleEditForm initial={task.title} pending={pending} onSave={saveTitle} />
          ) : (
            <button
              type="button"
              className="font-heading text-left text-lg font-semibold hover:underline"
              onClick={() => {
                if (!canEdit) return;
                setEditingTitle(true);
              }}
            >
              {task.title}
            </button>
          )}
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
            {pulseView ? (
              <PulsePill
                key={pulseView.update?.id ?? pulseView.pulse}
                view={pulseView}
                onClick={canEdit ? focusPulse : undefined}
              />
            ) : null}
            <OpenRequestsPill requests={inputRequests} onJump={jumpToRequest} />
            <p className="text-muted-foreground text-sm tabular-nums">
              {[
                task.wbs_code,
                task.parent_id ? projectTasks.find((t) => t.id === task.parent_id)?.title : null,
                statusLabel(task.status),
              ]
                .filter(Boolean)
                .join(", ")}
            </p>
          </div>
        </div>
        {/* Header actions: Close and undo. Request input lives in Activity (1.46.1). */}
        <div
          data-slot="drawer-actions"
          className="flex shrink-0 items-center gap-0.5"
        >
          <TaskUndoControls />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Close"
            title="Close (Esc)"
            onClick={drawer.requestClose}
          >
            <X className="size-4" aria-hidden />
          </Button>
        </div>
      </div>

      <KeyDecisions
        comments={comments}
        canPin={canEdit}
        pending={pending}
        onJump={jumpToComment}
        onUnpin={(c) =>
          start(async () => {
            const res = await setCommentPinnedAction({
              commentId: c.id,
              pinned: false,
            });
            if (!res.ok) {
              noteSaveError(res);
              return;
            }
            upsertComment(res.comment);
          })
        }
      />

      <div className="flex-1 space-y-6 overflow-y-auto p-4">
        {error ? <p className="text-destructive text-sm">{error}</p> : null}

        {task.recurrence_id ? (
          <RecurrenceSection
            task={task}
            onOpenTask={onOpenTask}
            onNotesOpened={onClose}
            onSeriesChanged={(res) => {
              const mine = res.tasks.find((t) => t.id === task.id);
              if (mine) setTask(mine);
              if (onSeriesChanged) onSeriesChanged(res.tasks, res.removedIds);
              else {
                const known = new Set(projectTasks.map((t) => t.id));
                res.tasks.forEach((t) => (known.has(t.id) ? onUpdated(t) : onCreated(t)));
              }
            }}
          />
        ) : null}

        {due.state === "overdue" || due.state === "seriously_overdue" || followers.length ? (
          <p
            data-testid="task-late-banner"
            className={cn(
              "rounded-xl px-4 py-3 text-sm",
              due.daysLate ? "bg-status-blocked/10" : "bg-muted"
            )}
          >
            {due.daysLate ? (
              <strong className="text-health-delayed font-semibold">
                {due.daysLate} day{due.daysLate === 1 ? "" : "s"} late.{" "}
              </strong>
            ) : null}
            {followers.length
              ? `${followers[0]!.title}${followers.length > 1 ? ` and ${followers.length - 1} more` : ""} ${followers.length > 1 ? "are" : "is"} waiting on this.`
              : null}
          </p>
        ) : null}

        <section className="space-y-3">
          <h3 className="flex items-center justify-between text-sm font-semibold">
            How far along is it?
            {canEdit ? (
              <Link
                href={`/update/${task.id}`}
                prefetch={false}
                data-testid="site-update-open"
                className="text-primary dark:text-brand font-medium hover:underline md:hidden"
              >
                Site update
              </Link>
            ) : null}
          </h3>
          <PlanBar
            value={task.progress}
            planned={hasChildren ? null : plannedTaskPct(task, today)}
            label={
              task.qty_planned && task.qty_planned > 0
                ? `${task.qty_measured ?? 0} / ${task.qty_planned} ${task.qty_unit ?? "qty"}`
                : `Progress ${task.progress}%`
            }
          />
          <div className="flex flex-wrap items-center gap-2">
            {progressSteps(task.progress).map((n) => (
              <button
                key={n}
                type="button"
                aria-pressed={task.progress === n}
                disabled={!canEdit || pending}
                data-testid={`progress-step-${n}`}
                onClick={() => saveProgress(n)}
                className={cn(
                  "h-9 flex-1 rounded-lg border text-sm font-medium tabular-nums transition-colors disabled:opacity-50",
                  task.progress === n ? "border-primary bg-primary/10" : "hover:bg-muted"
                )}
              >
                {n}%
              </button>
            ))}
          <Input
            key={`pct-${task.version}`}
            type="number"
            min={0}
            max={100}
            step={1}
            aria-label="Progress percent"
            className="h-9 w-20 rounded-lg text-right tabular-nums"
            defaultValue={task.progress}
            disabled={!canEdit || pending}
            onBlur={(e) => {
              const raw = e.target.value.trim();
              const parsed = progressSchema.safeParse(
                raw === "" ? Number.NaN : Number(raw)
              );
              if (!parsed.success) {
                setError(parsed.error.issues[0]?.message ?? "Invalid progress");
                e.target.value = String(task.progress);
                return;
              }
              setError(null);
              const progress = parsed.data;
              saveProgress(progress);
            }}
          />
          </div>
          <details className="text-sm" open={Boolean(task.qty_planned) || undefined}>
            <summary className="text-muted-foreground hover:text-foreground cursor-pointer">Measure by quantity</summary>
            <div className="mt-2 space-y-2">
          <div className="grid grid-cols-3 gap-2">
            <label className="grid gap-1 text-xs">
              Planned qty
              <Input
                key={`pq-${task.version}`}
                type="number"
                min={0}
                step="any"
                defaultValue={task.qty_planned ?? ""}
                disabled={!canEdit || pending}
                aria-label="Planned quantity"
                data-testid="qty-planned"
                className="rounded-md"
                onBlur={(e) => {
                  const raw = e.target.value.trim();
                  const n = raw === "" ? null : Number(raw);
                  if (raw !== "" && !Number.isFinite(n)) return;
                  if (n === (task.qty_planned ?? null)) return;
                  start(async () => {
                    const res = await updateTaskAction({
                      taskId: task.id,
                      version: task.version,
                      qty_planned: n,
                    });
                    if (res.ok) {
                      applySaved(res);
                    } else noteSaveError(res);
                  });
                }}
              />
            </label>
            <label className="grid gap-1 text-xs">
              Measured qty
              <Input
                key={`mq-${task.version}`}
                type="number"
                min={0}
                step="any"
                defaultValue={task.qty_measured ?? ""}
                disabled={!canEdit || pending}
                aria-label="Measured quantity"
                data-testid="qty-measured"
                className="rounded-md"
                onBlur={(e) => {
                  const raw = e.target.value.trim();
                  const n = raw === "" ? null : Number(raw);
                  if (raw !== "" && !Number.isFinite(n)) return;
                  if (n === (task.qty_measured ?? null)) return;
                  start(async () => {
                    const res = await updateTaskAction({
                      taskId: task.id,
                      version: task.version,
                      qty_measured: n,
                    });
                    if (res.ok) {
                      applySaved(res);
                    } else noteSaveError(res);
                  });
                }}
              />
            </label>
            <label className="grid gap-1 text-xs">
              Unit
              <Input
                key={`qu-${task.version}`}
                defaultValue={task.qty_unit ?? ""}
                disabled={!canEdit || pending}
                aria-label="Quantity unit"
                className="rounded-md"
                placeholder="m³"
                onBlur={(e) => {
                  const unit = e.target.value.trim() || null;
                  if (unit === (task.qty_unit ?? null)) return;
                  start(async () => {
                    const res = await updateTaskAction({
                      taskId: task.id,
                      version: task.version,
                      qty_unit: unit,
                    });
                    if (res.ok) {
                      applySaved(res);
                    } else noteSaveError(res);
                  });
                }}
              />
            </label>
          </div>
              <p className="text-muted-foreground text-xs">
                With a planned quantity, progress is measured ÷ planned.
              </p>
            </div>
          </details>
        </section>

        <section id="task-status" className="space-y-2">
          <h3 className="text-sm font-semibold">Status</h3>
          <select
            aria-label="Task status"
            className="border-input bg-background h-8 w-full rounded-md border px-2 text-sm"
            value={task.status}
            disabled={!canEdit || pending}
            onChange={(e) => changeStatus(e.target.value as TaskStatus)}
          >
            {TASK_STATUSES.map((st) => (
              <option key={st} value={st}>
                {STATUS_LABEL[st]}
              </option>
            ))}
          </select>
          <WaitingOnText
            task={task}
            tasks={projectTasks}
            today={today}
            className="block"
          />
          {held ? (
            <OverridePrompt
              message={held.message}
              canOverride={canOverride}
              pending={pending}
              onOverride={(reason) => changeStatus(held.status, reason)}
              onCancel={() => setHeld(null)}
            />
          ) : null}
          {loaded ? (
            <HealthSection
              task={task}
              episodes={episodes}
              updates={statusUpdates}
              today={today}
              canEdit={canEdit}
              request={healthRequest}
              onRequestHandled={onHealthRequestHandled}
              onSaved={onHealthSaved}
              onFailed={onFailed}
            />
          ) : (
            <p id="task-pulse" className="text-muted-foreground pt-1 text-sm">
              Loading health…
            </p>
          )}
        </section>

        <section id="task-overdue-flag" className="space-y-2">
          <h3 className="text-sm font-semibold">Overdue flag</h3>
          {task.overdue_flag_reason ? (
            <div className="border-destructive bg-destructive/5 space-y-1 border p-2 text-xs">
              <p>
                <span className="text-destructive font-bold">
                  Marked overdue
                </span>{" "}
                by {task.overdue_flagged_by_name ?? "—"}
                {task.overdue_flagged_at
                  ? ` · ${new Date(task.overdue_flagged_at).toLocaleString(
                      "en-TT",
                      {
                        timeZone: "America/Port_of_Spain",
                        dateStyle: "medium",
                        timeStyle: "short",
                      }
                    )}`
                  : ""}
              </p>
              <p className="italic">“{task.overdue_flag_reason}”</p>
              {canEdit ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="rounded-md"
                  disabled={pending}
                  onClick={() =>
                    start(async () => {
                      const res = await clearOverdueFlagAction({
                        taskId: task.id,
                        version: task.version,
                      });
                      if (!res.ok) {
                        setError(res.message);
                        if (res.task) setTask(res.task);
                        return;
                      }
                      applySaved(res);
                    })
                  }
                >
                  Clear flag
                </Button>
              ) : null}
            </div>
          ) : canEdit ? (
            flagging ? (
              <OverdueFlagForm pending={pending} onSubmit={markOverdue} onCancel={cancelFlagging} />
            ) : (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="rounded-md"
                onClick={() => setFlagging(true)}
              >
                Mark overdue…
              </Button>
            )
          ) : (
            <p className="text-muted-foreground text-sm">Not flagged.</p>
          )}
          <p className="text-muted-foreground text-xs">
            Clears automatically when the dates change or the task is completed.
          </p>
        </section>

        <section id="task-description" className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Description</h3>
            {canEdit && !editingDescription ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 rounded-md text-xs"
                onClick={() => setEditingDescription(true)}
              >
                Edit
              </Button>
            ) : null}
          </div>
          {editingDescription ? (
            <DescriptionEditForm
              initial={task.description}
              projectId={task.project_id}
              pending={pending}
              onSave={saveDescription}
              onCancel={cancelDescription}
            />
          ) : task.description ? (
            <p className="text-sm">
              <MentionText text={task.description} />
            </p>
          ) : (
            <p className="text-muted-foreground text-sm">No description.</p>
          )}
        </section>

        <section id="task-activity" className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Conversation and activity</h3>
            {canComment ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="rounded-md"
                data-testid="request-input-open"
                aria-expanded={requesting}
                title="Flag blocker / Request input: ask a project member, with a deadline"
                onClick={() => {
                  setRequestNote(null);
                  setRequesting((v) => !v);
                }}
              >
                <MessageCircleQuestion aria-hidden className="size-4" />
                Request input
              </Button>
            ) : null}
          </div>
          {requesting ? (
            <RequestInputForm
              key={task.id}
              task={task}
              today={today}
              canEditTask={canEdit}
              onCancel={() => setRequesting(false)}
              onFailed={noteSaveError}
              onCreated={(res) => {
                setError(null);
                setRequesting(false);
                setRequestNote(res.pulseNote);
                upsertRequest(res.request);
                if (res.pulse) setStatusUpdates((list) => [res.pulse!, ...list]);
                if (res.task.version !== task.version) setTask(res.task);
                // A Blocked pulse may have flagged the task: let the host refresh.
                if (res.pulse) onUpdated(res.task);
                jumpToRequest(res.request.id);
              }}
            />
          ) : requestNote ? (
            <p role="status" className="text-muted-foreground text-xs">
              {requestNote}
            </p>
          ) : null}
          {showLower && loaded ? (
            <MemoActivityTimeline
              task={task}
              activity={activity}
              filter={activityFilter}
              onFilter={setActivityFilter}
              canComment={canComment}
              canPin={canEdit}
              onComment={onComment}
              onCommentChanged={upsertComment}
              onFailed={onFailed}
              viewerId={actorId}
              today={today}
              canCancelAnyRequest={canWrite && roleHasPermission(role, "tasks.manage")}
              onRequestChanged={upsertRequest}
            />
          ) : (
            <p className="text-muted-foreground text-sm">Loading activity…</p>
          )}
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Checklist</h3>
          <ul className="space-y-1 text-sm">
            {task.checklist.map((item) => (
              <li key={item.id} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={item.done}
                  disabled={!canEdit}
                  aria-label={item.text}
                  onChange={() => toggleCheck(item.id)}
                />
                <span className={item.done ? "line-through opacity-60" : ""}>
                  {item.text}
                </span>
              </li>
            ))}
          </ul>
          {canEdit ? <ChecklistAdd onAdd={addCheck} /> : null}
        </section>

        <Can permission="tasks.create" role={role}>
          <section className="space-y-2">
            <h3 className="text-sm font-semibold">Subtasks</h3>
            <ul className="space-y-1 text-sm">
              {subtasks.map((t) => (
                <li key={t.id} className="text-muted-foreground">
                  ↳ {t.title} · {t.progress}%
                </li>
              ))}
            </ul>
            {addingSubtask ? (
              <NewTaskForm
                projectId={task.project_id}
                tasks={projectTasks}
                parentId={task.id}
                onCreated={(created) => {
                  setAddingSubtask(false);
                  onCreated(created);
                }}
                onCancel={() => setAddingSubtask(false)}
              />
            ) : (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="rounded-md"
                onClick={() => setAddingSubtask(true)}
              >
                Add subtask
              </Button>
            )}
          </section>
        </Can>

        <section id="task-people" className="space-y-3">
          <h3 className="text-sm font-semibold">People</h3>
          <div className="space-y-1">
            <h4 className="text-muted-foreground text-xs">
              Assignee
            </h4>
            {canEdit ? (
              <AssigneeSelect
                task={task}
                onSaved={(t) => {
                  setTask(t);
                  onUpdated(t);
                }}
                onError={setError}
              />
            ) : (
              <p className="text-sm">{task.assignee_name ?? "Unassigned"}</p>
            )}
          </div>
          <div className="space-y-1">
            <h4 className="text-muted-foreground text-xs">
              Ball in court
            </h4>
            {canEdit ? (
              <BallInCourtSelect
                task={task}
                onSaved={(t) => {
                  setTask(t);
                  onUpdated(t);
                }}
                onError={setError}
              />
            ) : (
              <p className="text-sm">
                <BallInCourtText task={task} />
              </p>
            )}
          </div>
          {resources.length || canEdit ? (
            <div className="space-y-1" id="task-resources">
              <h4 className="text-muted-foreground text-xs">
                Resources
              </h4>
              <MemoResourcesEditor
                task={task}
                reasonRequired={reasonRequired !== false}
                resources={resources}
                assignments={assignments}
                calendars={calendars}
                canEdit={canEdit}
                segments={segments}
                onSaved={onResourcesSaved}
                onTask={onResourcesTask}
                onSuccessorsMoved={onSuccessorsMoved}
              />
            </div>
          ) : null}
        </section>

        <section id="task-schedule" className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Schedule</h3>
            <DueBadge info={due} />
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted-foreground">Current</dt>
            <dd data-testid="task-current-dates">
              {withTime(shown.start_date, shown.start_time)} → {withTime(shown.end_date, shown.end_time)}
              {shown.start_date && shown.end_date && (partDay || hasTimes(shown)) ? (
                <span className="text-muted-foreground ml-2 text-xs" data-testid="task-duration">
                  {formatDuration(cpmTaskDuration(shown, workCalendar, hoursPerDay), hoursPerDay)}
                </span>
              ) : null}
            </dd>
            <dt className="text-muted-foreground">Baseline</dt>
            <dd>
              {task.baseline_start ?? "—"} → {task.baseline_due ?? "—"}
            </dd>
            <dt className="text-muted-foreground">Variance</dt>
            <dd>
              <VarianceText days={varianceDays(shown)} />
            </dd>
            <dt className="text-muted-foreground">Actual</dt>
            <dd>
              {withTime(task.actual_start, task.actual_start_time)} →{" "}
              {withTime(task.actual_finish, task.actual_finish_time)}
            </dd>
          </dl>
          {canEdit ? (
            editingDates ? (
              <TaskDateEditor
                task={task}
                partDay={partDay}
                reasonRequired={reasonRequired}
                source="drawer"
                onSaved={(t) => {
                  setTask(t);
                  onUpdated(t);
                  void getTaskDrawerAction(t.id).then((d) => {
                    if (d) setDateChanges(d.dateChanges);
                  });
                }}
                onSuccessorsMoved={(moved) => moved.forEach(onUpdated)}
                onDone={() => setEditingDates(false)}
                onCancel={() => setEditingDates(false)}
              />
            ) : (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="rounded-md"
                disabled={Boolean(task.date_locked)}
                onClick={() => setEditingDates(true)}
              >
                {task.date_locked ? "Dates locked" : "Edit dates"}
              </Button>
            )
          ) : null}
          <SchedulingField
            task={task}
            summary={subtasks.some((t) => !t.deleted_at)}
            canEdit={canEdit}
            pending={pending}
            linkWarning={linkWarning}
            contractAsk={contractAsk}
            note={scheduleNote}
            onMode={(mode, contract_ok) => {
              setScheduleNote(null);
              start(async () => {
                const res = await updateTaskAction({
                  taskId: task.id,
                  version: task.version,
                  schedule_mode: mode,
                  ...(contract_ok ? { contract_ok: true } : {}),
                });
                if (res.ok) {
                  setContractAsk(null);
                  applySaved(res);
                  const moved = res.rescheduled?.length ?? 0;
                  setScheduleNote(
                    mode === "auto"
                      ? res.anchored
                        ? `Nothing comes before it, so it keeps its start: start no earlier than ${autoDayLabel(res.anchored)}.`
                        : moved
                          ? `Automatic: ${moved} task${moved === 1 ? "" : "s"} moved to follow the links.`
                          : "Automatic: its dates already follow its links."
                      : "Manual: its dates stay where they are."
                  );
                } else if (res.error === "contract_confirm") {
                  setContractAsk(res.message ?? "This task is tied to a contract date. Switch it anyway?");
                } else noteSaveError(res);
              });
            }}
            onCancelContract={() => setContractAsk(null)}
            onClearDelay={() => {
              start(async () => {
                const res = await updateTaskAction({
                  taskId: task.id,
                  version: task.version,
                  leveling_delay: null,
                });
                if (res.ok) applySaved(res);
                else noteSaveError(res);
              });
            }}
            onRespectLinks={() => {
              start(async () => {
                const res = await respectLinksAction({ taskId: task.id, version: task.version, source: "drawer" });
                if (res.ok) {
                  applySaved({ task: res.task, rescheduled: res.rescheduled });
                  setLinkWarning(null);
                  setScheduleNote("Moved to where its links allow. The move is in its date history.");
                  void getTaskDrawerAction(task.id).then((d) => {
                    if (d) setDateChanges(d.dateChanges);
                  });
                } else noteSaveError(res);
              });
            }}
          />
          {canEdit ? (
            <div className="grid grid-cols-2 gap-2">
              <label className="grid gap-1 text-xs">
                <span className="text-muted-foreground font-semibold uppercase">
                  Actual start
                </span>
                <Input
                  type="date"
                  aria-label="Actual start"
                  data-actual-start
                  className="h-8 rounded-md"
                  key={`${task.id}-as-${task.version}`}
                  defaultValue={task.actual_start ?? ""}
                  disabled={pending}
                  onBlur={(e) => {
                    const actual_start = e.target.value || null;
                    if (actual_start === (task.actual_start ?? null)) return;
                    start(async () => {
                      const res = await updateTaskAction({
                        taskId: task.id,
                        version: task.version,
                        actual_start,
                      });
                      if (res.ok) {
                        applySaved(res);
                      } else noteSaveError(res);
                    });
                  }}
                />
              </label>
              <label className="grid gap-1 text-xs">
                <span className="text-muted-foreground font-semibold uppercase">
                  Actual finish
                </span>
                <Input
                  type="date"
                  aria-label="Actual finish"
                  data-actual-finish
                  className="h-8 rounded-md"
                  key={`${task.id}-af-${task.version}`}
                  defaultValue={task.actual_finish ?? ""}
                  disabled={pending}
                  onBlur={(e) => {
                    const actual_finish = e.target.value || null;
                    if (actual_finish === (task.actual_finish ?? null)) return;
                    start(async () => {
                      const res = await updateTaskAction({
                        taskId: task.id,
                        version: task.version,
                        actual_finish,
                      });
                      if (res.ok) {
                        applySaved(res);
                      } else noteSaveError(res);
                    });
                  }}
                />
              </label>
            </div>
          ) : null}
          <TaskSplitEditor
            task={task}
            canEdit={canEdit}
            onSegments={setSegments}
            onSaved={(t) => {
              setTask(t);
              onUpdated(t);
              void getTaskDrawerAction(t.id).then((d) => {
                if (d) setDateChanges(d.dateChanges);
              });
            }}
            onSuccessorsMoved={(moved) => moved.forEach(onUpdated)}
          />
          <div className="grid grid-cols-2 gap-2">
            <label className="grid gap-1 text-xs">
              <span className="text-muted-foreground font-semibold uppercase">
                Calendar
              </span>
              <select
                aria-label="Task calendar"
                className="border-input bg-background h-8 rounded-md border px-2"
                value={task.calendar_id ?? ""}
                disabled={!canEdit || pending || calendars.length === 0}
                onChange={(e) => {
                  const calendar_id = e.target.value || null;
                  start(async () => {
                    const res = await updateTaskAction({
                      taskId: task.id,
                      version: task.version,
                      calendar_id,
                    });
                    if (res.ok) {
                      applySaved(res);
                    } else noteSaveError(res);
                  });
                }}
              >
                <option value="">Project calendar</option>
                {calendars.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex items-end pb-2">
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={Boolean(task.milestone)}
                  disabled={!canEdit || pending}
                  aria-label="Milestone"
                  onChange={(e) => {
                    const milestone = e.target.checked;
                    start(async () => {
                      const res = await updateTaskAction({
                        taskId: task.id,
                        version: task.version,
                        milestone,
                      });
                      if (res.ok) {
                        applySaved(res);
                      } else noteSaveError(res);
                    });
                  }}
                />
                Milestone
              </label>
            </div>
          </div>
          <DeadlineField
            task={task}
            contractDeadline={contractDeadline}
            workCalendar={workCalendar}
            disabled={!canEdit || pending}
            onSave={(deadline) => {
              if (deadline === (task.deadline ?? null)) return;
              start(async () => {
                const res = await updateTaskAction({
                  taskId: task.id,
                  version: task.version,
                  deadline,
                });
                if (res.ok) {
                  applySaved(res);
                } else noteSaveError(res);
              });
            }}
          />
          <div className="grid grid-cols-2 gap-2">
            <label className="grid gap-1 text-xs">
              <span className="text-muted-foreground font-semibold uppercase">
                Constraint
              </span>
              <select
                aria-label="Constraint type"
                className="border-input bg-background h-8 rounded-md border px-2"
                value={task.constraint_type ?? "ASAP"}
                disabled={!canEdit || pending}
                onChange={(e) => {
                  const constraint_type = e.target.value;
                  start(async () => {
                    const res = await updateTaskAction({
                      taskId: task.id,
                      version: task.version,
                      constraint_type,
                    });
                    if (res.ok) {
                      applySaved(res);
                    } else noteSaveError(res);
                  });
                }}
              >
                {CONSTRAINT_TYPES.map((c) => (
                  <option key={c} value={c}>
                    {CONSTRAINT_LABEL[c]}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-xs">
              <span className="text-muted-foreground font-semibold uppercase">
                Constraint date
              </span>
              <Input
                type="date"
                aria-label="Constraint date"
                className="h-8 rounded-md"
                key={`${task.id}-cd-${task.version}`}
                defaultValue={task.constraint_date ?? ""}
                disabled={!canEdit || pending}
                onBlur={(e) => {
                  const constraint_date = e.target.value || null;
                  if (constraint_date === (task.constraint_date ?? null))
                    return;
                  start(async () => {
                    const res = await updateTaskAction({
                      taskId: task.id,
                      version: task.version,
                      constraint_date,
                    });
                    if (res.ok) {
                      applySaved(res);
                    } else noteSaveError(res);
                  });
                }}
              />
            </label>
          </div>
          {dateChanges.length ? (
            <div className="space-y-1">
              <h4 className="text-muted-foreground text-xs">
                Date history
              </h4>
              <ul className="space-y-1.5 text-xs">
                {dateChanges.map((c) => (
                  <li key={c.id} className="border-b pb-1.5">
                    <div>
                      <span className="text-muted-foreground">
                        {c.old_start ?? "—"} → {c.old_due ?? "—"}
                      </span>{" "}
                      ⇒{" "}
                      <span className="font-semibold">
                        {c.new_start ?? "—"} → {c.new_due ?? "—"}
                      </span>
                    </div>
                    <div className="italic">“{c.reason}”</div>
                    <div className="text-muted-foreground">
                      {byId.get(c.changed_by)?.name ?? c.changed_by_name} ·{" "}
                      {new Date(c.changed_at).toLocaleString("en-TT", {
                        timeZone: "America/Port_of_Spain",
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}{" "}
                      · {c.source}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>

        <section id="task-predecessors" className="space-y-2">
          <h3 className="text-sm font-semibold">Predecessors</h3>
          {showLower ? (
            <MemoDependenciesEditor
              key={`${task.id}-${task.version}`}
              task={task}
              tasks={linkTasks}
              canEdit={canEdit}
              partDay={partDay}
              hoursPerDay={hoursPerDay}
              onSaved={onDepsSaved}
            />
          ) : (
            <p className="text-muted-foreground text-sm">Loading…</p>
          )}
        </section>

        <section id="task-successors" className="space-y-2">
          <h3 className="text-sm font-semibold">Successors</h3>
          {showLower ? (
            <MemoSuccessorsEditor
              task={task}
              tasks={linkTasks}
              canEditTask={canEditOther}
              partDay={partDay}
              hoursPerDay={hoursPerDay}
              onSaved={onSuccessorSaved}
            />
          ) : (
            <p className="text-muted-foreground text-sm">Loading…</p>
          )}
        </section>

        <section id="task-details" className="space-y-3">
          <h3 className="text-sm font-semibold">Details</h3>
          <div className="grid grid-cols-2 gap-2">
            <label className="grid gap-1 text-xs">
              <span className="text-muted-foreground font-semibold uppercase">
                Priority
              </span>
              <select
                aria-label="Priority"
                className="border-input bg-background h-8 rounded-md border px-2"
                value={task.priority}
                disabled={!canEdit || pending}
                onChange={(e) => {
                  const priority = e.target.value as Task["priority"];
                  start(async () => {
                    const res = await updateTaskAction({
                      taskId: task.id,
                      version: task.version,
                      priority,
                    });
                    if (res.ok) {
                      applySaved(res);
                    } else noteSaveError(res);
                  });
                }}
              >
                {TASK_PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </label>
            <label
              className="grid gap-1 text-xs"
              title="Microsoft Project's Priority, 0 to 1000. Levelling delays lower numbers first; 1000 means levelling never moves the task. Blank = the number for its priority."
            >
              <span className="text-muted-foreground font-semibold uppercase">
                Levelling priority
              </span>
              <Input
                key={`${task.id}-lp-${task.version}`}
                type="number"
                min={0}
                max={1000}
                step={1}
                inputMode="numeric"
                defaultValue={task.level_priority ?? ""}
                placeholder={String(priorityNumber(task.priority))}
                aria-label="Levelling priority"
                data-testid="task-level-priority"
                className="h-8 rounded-md"
                disabled={!canEdit || pending}
                onBlur={(e) => {
                  const raw = e.target.value.trim();
                  const level_priority = raw === "" ? null : normalizeLevelPriority(raw);
                  if (raw !== "" && level_priority == null) return;
                  if (level_priority === (task.level_priority ?? null)) return;
                  start(async () => {
                    const res = await updateTaskAction({
                      taskId: task.id,
                      version: task.version,
                      level_priority,
                    });
                    if (res.ok) {
                      applySaved(res);
                    } else noteSaveError(res);
                  });
                }}
              />
              {(task.level_priority ?? 0) >= DO_NOT_LEVEL ? (
                <span className="text-muted-foreground" data-testid="task-do-not-level">
                  Do not level
                </span>
              ) : null}
            </label>
            <label
              className="col-span-2 flex items-start gap-2 text-xs"
              title="Microsoft Project's Active field. An inactive task stays in the plan with its status, but takes no part in the critical path, automatic scheduling, cost, resource load or % complete; its successors ignore its links."
            >
              <input
                type="checkbox"
                className="accent-primary mt-0.5"
                checked={!task.inactive}
                aria-label="Active"
                data-testid="task-active"
                disabled={!canEdit || pending}
                onChange={(e) => {
                  const inactive = !e.target.checked;
                  start(async () => {
                    const res = await updateTaskAction({ taskId: task.id, version: task.version, inactive });
                    if (res.ok) {
                      applySaved(res);
                    } else noteSaveError(res);
                  });
                }}
              />
              <span className="grid gap-0.5">
                <span className="text-muted-foreground font-semibold uppercase">Active</span>
                {task.inactive ? (
                  <span className="text-muted-foreground" data-testid="task-inactive-note">
                    Inactive: kept in the plan, left out of the critical path, cost and load.
                  </span>
                ) : null}
              </span>
            </label>
            <label className="grid gap-1 text-xs">
              <span className="text-muted-foreground font-semibold uppercase">
                WBS
              </span>
              <Input
                key={`${task.id}-wbs-${task.version}`}
                defaultValue={task.wbs_code ?? ""}
                aria-label="WBS code"
                className="h-8 rounded-md"
                disabled={!canEdit || pending}
                onBlur={(e) => {
                  const wbs_code = e.target.value.trim() || null;
                  if (wbs_code === (task.wbs_code ?? null)) return;
                  start(async () => {
                    const res = await updateTaskAction({
                      taskId: task.id,
                      version: task.version,
                      wbs_code,
                    });
                    if (res.ok) {
                      applySaved(res);
                    } else noteSaveError(res);
                  });
                }}
              />
            </label>
            <label className="grid gap-1 text-xs">
              <span className="text-muted-foreground font-semibold uppercase">
                Parent
              </span>
              <TaskPicker
                label="Parent task"
                tasks={parentChoices.tasks}
                value={task.parent_id ?? ""}
                onChange={(id) => changeParent(id || null)}
                unavailable={parentUnavailable}
                noneLabel="(top level)"
                placeholder="(top level)"
                disabled={!canEdit}
              />
            </label>
            <label
              className="grid gap-1 text-xs"
              title="The task's own cost (TT$). It counts in schedule cost only when the task's resources carry no cost."
            >
              <span className="text-muted-foreground font-semibold uppercase">
                Fixed cost
              </span>
              <Input
                type="number"
                min={0}
                step="0.01"
                aria-label="Fixed cost"
                className="h-8 rounded-md"
                key={`${task.id}-cost-${task.version}`}
                defaultValue={task.cost_amount ?? ""}
                disabled={!canEdit || pending}
                onBlur={(e) => {
                  const raw = e.target.value.trim();
                  const cost_amount = raw === "" ? null : Number(raw);
                  if (cost_amount === (task.cost_amount ?? null)) return;
                  start(async () => {
                    const res = await updateTaskAction({
                      taskId: task.id,
                      version: task.version,
                      cost_amount,
                    });
                    if (res.ok) {
                      applySaved(res);
                    } else noteSaveError(res);
                  });
                }}
              />
            </label>
            <label className="grid gap-1 text-xs">
              <span className="text-muted-foreground font-semibold uppercase">
                Cost code
              </span>
              <select
                aria-label="Task cost code"
                title="Schedule cost on this task goes to this budget line when its resources have no cost code"
                className="border-input bg-background h-8 rounded-md border px-2 text-xs"
                value={task.cost_code_id ?? ""}
                disabled={!canEdit || pending}
                onChange={(e) => {
                  const cost_code_id = e.target.value || null;
                  if (cost_code_id === (task.cost_code_id ?? null)) return;
                  start(async () => {
                    const res = await updateTaskAction({
                      taskId: task.id,
                      version: task.version,
                      cost_code_id,
                    });
                    if (res.ok) {
                      applySaved(res);
                    } else noteSaveError(res);
                  });
                }}
              >
                <option value="">None</option>
                {costCodes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} · {c.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <TaskFieldsSection
            taskId={task.id}
            version={task.version}
            stored={task.custom_fields}
            canEdit={canEdit}
            pending={pending}
            onSave={(custom_fields) =>
              start(async () => {
                const res = await updateTaskAction({
                  taskId: task.id,
                  version: task.version,
                  custom_fields,
                });
                if (res.ok) {
                  applySaved(res);
                } else noteSaveError(res);
              })
            }
          />
        </section>

        {canDelete ? (
          <section className="space-y-2">
            <h3 className="text-sm font-semibold">Delete</h3>
            {deleteBlocked ? (
              <p className="text-muted-foreground text-xs">
                {hasChildren
                  ? "Remove subtasks first."
                  : task.date_locked || task.is_time_bar
                    ? "Locked or time-bar tasks cannot be deleted."
                    : "Contract-generated tasks cannot be deleted from here."}
              </p>
            ) : (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  className="rounded-md"
                  disabled={pending}
                  data-testid="task-delete"
                  onClick={() => setDeleteOpen(true)}
                >
                  Delete task
                </Button>
                <ConfirmDialog
                  open={deleteOpen}
                  onOpenChange={setDeleteOpen}
                  title="Delete task?"
                  description={`“${task.title}” will be removed from the schedule. This cannot be undone from the UI.`}
                  confirmLabel={pending ? "Deleting…" : "Delete"}
                  destructive
                  loading={pending}
                  onConfirm={() => {
                    const snapshot = task;
                    start(async () => {
                      const res = await deleteTaskAction({
                        taskId: snapshot.id,
                        version: snapshot.version,
                      });
                      if (!res.ok) {
                        noteSaveError(res);
                        if (res.task) setTask(res.task);
                        return;
                      }
                      setDeleteOpen(false);
                      recordUndo({
                        kind: "delete",
                        label: `Deleted · ${snapshot.title}`,
                        taskId: snapshot.id,
                      });
                      onDeleted?.(res.task);
                      onClose();
                    });
                  }}
                />
              </>
            )}
          </section>
        ) : null}
        {/* Any save can hit a newer version, so the dialog is always there. */}
        <ConflictDialog
          open={conflictOpen}
          onOpenChange={setConflictOpen}
          entityLabel={task.title}
          onReload={() => {
            start(async () => {
              const data = await getTaskDrawerAction(taskId);
              if (data) setTask(data.task);
            });
          }}
        />
      </div>
    </div>
  );
}

/**
 * Deadline (1.15): a date the task should finish by. It never moves the
 * task; the words say how the planned finish sits against it. A task made
 * from a contract deadline shows that date instead, "from contract".
 */
/**
 * Scheduling (1.23): Manual keeps the dates you set; Automatic follows links,
 * durations and calendar. Says when a hand-set start holds an automatic
 * task, shows a levelling delay, and warns of links a manual task breaks
 * (Respect links moves it, audited).
 */
function SchedulingField({
  task,
  summary,
  canEdit,
  pending,
  linkWarning,
  contractAsk,
  note,
  onMode,
  onCancelContract,
  onClearDelay,
  onRespectLinks,
}: {
  task: Task;
  summary: boolean;
  canEdit: boolean;
  pending: boolean;
  linkWarning: LinkFix | null;
  contractAsk: string | null;
  note: string | null;
  onMode: (mode: "manual" | "auto", contractOk?: boolean) => void;
  onCancelContract: () => void;
  onClearDelay: () => void;
  onRespectLinks: () => void;
}) {
  const mode = effectiveScheduleMode(task, summary);
  const recurring = Boolean(task.recurrence_id && task.occurrence_index != null);
  const hint = summary
    ? mode === "auto"
      ? "Its dates roll up from its tasks"
      : "Keeps the dates you set; its tasks' span shows under its bar"
    : SCHEDULE_MODE_HINT[mode];
  const held =
    mode === "auto" && !summary && (task.constraint_type ?? "").toUpperCase() === "SNET" && task.constraint_date;
  const delay = mode === "auto" && !summary ? (task.leveling_delay ?? 0) : 0;
  return (
    <div className="space-y-2" data-testid="task-scheduling">
      <label className="grid gap-1 text-xs">
        <span className="text-muted-foreground font-semibold uppercase">Scheduling</span>
        <select
          aria-label="Scheduling"
          data-testid="task-schedule-mode"
          className="border-input bg-background h-8 rounded-md border px-2"
          value={mode}
          disabled={!canEdit || pending || (recurring && mode === "manual")}
          title={recurring ? "Recurring tasks stay manual: their dates follow the series." : undefined}
          onChange={(e) => onMode(e.target.value === "auto" ? "auto" : "manual")}
        >
          {(["manual", "auto"] as const).map((m) => (
            <option key={m} value={m}>
              {SCHEDULE_MODE_LABEL[m]}
            </option>
          ))}
        </select>
        <span className="text-muted-foreground">{recurring ? "Recurring tasks stay manual: their dates follow the series." : hint}</span>
      </label>
      {contractAsk ? (
        <div className="border-status-at-risk/50 bg-status-at-risk/10 space-y-2 rounded-md border p-2 text-xs" role="alert">
          <p>{contractAsk}</p>
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              className="h-7 rounded-md"
              disabled={pending}
              data-testid="task-schedule-contract-ok"
              onClick={() => onMode("auto", true)}
            >
              Switch to automatic
            </Button>
            <Button type="button" size="sm" variant="outline" className="h-7 rounded-md" onClick={onCancelContract}>
              Keep manual
            </Button>
          </div>
        </div>
      ) : null}
      {held ? (
        <p className="text-muted-foreground text-xs" data-testid="task-schedule-held">
          Starts no earlier than {autoDayLabel(task.constraint_date!)}: its start was set by hand, so it stays there
          even when its links would allow earlier. Set the constraint to &ldquo;As soon as possible&rdquo; to let its
          links place it.
        </p>
      ) : null}
      {delay > 0 ? (
        <p className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs" data-testid="task-leveling-delay">
          Levelling delay: {delay} working day{delay === 1 ? "" : "s"} after its links allow.
          {canEdit ? (
            <button type="button" className="underline" disabled={pending} onClick={onClearDelay}>
              Clear
            </button>
          ) : null}
        </p>
      ) : null}
      {linkWarning ? (
        <div
          className="border-status-delayed/40 bg-status-delayed/5 space-y-1 rounded-md border p-2 text-xs"
          data-testid="task-link-warning"
        >
          <p className="font-semibold">Its dates break {linkWarning.warnings.length === 1 ? "a link" : "links"}</p>
          <ul className="list-disc pl-4">
            {linkWarning.warnings.map((w) => (
              <li key={`${w.predId}-${w.type}`}>{w.text}</li>
            ))}
          </ul>
          {linkWarning.fixable && canEdit ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 rounded-md"
              disabled={pending || Boolean(task.date_locked)}
              data-testid="task-respect-links"
              title={`Move it to ${autoDayLabel(linkWarning.start)} – ${autoDayLabel(linkWarning.finish)}, keeping its working days`}
              onClick={onRespectLinks}
            >
              Respect links
            </Button>
          ) : !linkWarning.fixable ? (
            <p className="text-muted-foreground">Its constraint holds it there.</p>
          ) : null}
        </div>
      ) : null}
      {note ? (
        <p className="text-muted-foreground text-xs" role="status" data-testid="task-schedule-note">
          {note}
        </p>
      ) : null}
    </div>
  );
}

function DeadlineField({
  task,
  contractDeadline,
  workCalendar,
  disabled,
  onSave,
}: {
  task: Task;
  contractDeadline: string | null;
  workCalendar: WorkCalendar | null;
  disabled: boolean;
  onSave: (deadline: string | null) => void;
}) {
  const fromContract = Boolean(task.contract_deadline_id && contractDeadline);
  const deadline = fromContract ? contractDeadline : (task.deadline ?? null);
  const status = deadline
    ? deadlineStatus({
        deadline,
        finish: task.end_date,
        actualFinish: task.actual_finish ?? null,
        done: task.status === "done" || task.progress >= 100,
        calendar: workCalendar,
      })
    : null;
  const late = status?.state === "late" || status?.state === "missed";
  return (
    <div className="grid grid-cols-2 items-end gap-2">
      <label
        className="grid gap-1 text-xs"
        title="A date the task should finish by. Unlike a constraint it never moves the task; the Gantt marks it and float goes negative when the task would finish after it."
      >
        <span className="text-muted-foreground font-semibold uppercase">
          Deadline
        </span>
        {fromContract ? (
          <span
            data-testid="task-deadline-contract"
            className="border-input bg-muted/40 flex h-8 items-center gap-1.5 rounded-md border px-2"
          >
            <span className="tabular-nums">{formatDayMonth(deadline)}</span>
            <span className="text-muted-foreground">from contract</span>
          </span>
        ) : (
          <Input
            type="date"
            aria-label="Deadline"
            className="h-8 rounded-md"
            key={`${task.id}-dl-${task.version}`}
            defaultValue={task.deadline ?? ""}
            disabled={disabled}
            onBlur={(e) => onSave(e.target.value || null)}
          />
        )}
      </label>
      <p
        data-testid="task-deadline-status"
        data-state={status?.state ?? "none"}
        className={cn(
          "pb-2 text-xs",
          late ? "text-status-delayed font-semibold" : "text-muted-foreground"
        )}
      >
        {status
          ? status.text
          : deadline
            ? "No finish date yet"
            : "No deadline"}
      </p>
    </div>
  );
}
