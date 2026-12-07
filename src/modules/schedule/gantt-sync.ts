import { sameData } from "@/lib/same-data";
import type { CpmResult } from "@/lib/schedule/cpm";
import type { LinkFix } from "@/lib/schedule/auto-schedule";
import type { OverallocWire } from "@/lib/schedule/overallocation-pack";
import type { TaskSegment } from "@/lib/schedule/segments";
import type { Baseline } from "@/modules/schedule/baselines";
import type { CpmOverlay, InterfaceLinkView } from "@/modules/schedule/interface-links";
import type { Task } from "@/modules/tasks/store";

/**
 * 2 (1.48.0): the load may come as an overview without day cells
 * (`packed: 2`), which a window from an older build cannot read, so the two
 * ignore each other until reloaded.
 */
export const GANTT_SYNC_VERSION = 2 as const;

/**
 * The schedule as one window holds it (1.25.0): what getGanttAction /
 * getMasterGanttAction return, minus custom fields (the second screen has
 * no table). One window shares it with the other over the channel, so a
 * pop-out opens without asking the server to load and schedule the whole
 * project again, and a live change is fetched once, not once per window.
 */
export type GanttSnapshot = {
  tasks: Task[];
  cpm: CpmResult[];
  contractDeadlines: Record<string, string>;
  baselines: Baseline[];
  segments: Record<string, TaskSegment[]>;
  /** Packed as the server sent it (1.30.1), or a plain result. */
  overallocation?: OverallocWire;
  atRiskReasons?: Record<string, string>;
  linkWarnings?: Record<string, LinkFix>;
  defaultScheduleMode?: "manual" | "auto" | null;
  interfaceLinks?: InterfaceLinkView[];
  cpmOverlay?: CpmOverlay[];
};

/** Who sent a presence message: the schedule page (main) or the second screen. */
export type GanttWindowRole = "main" | "popout";

export type GanttSyncMessage =
  | {
      v: typeof GANTT_SYNC_VERSION;
      origin: string;
      projectId: string;
      type: "select";
      taskId: string | null;
    }
  | {
      v: typeof GANTT_SYNC_VERSION;
      origin: string;
      projectId: string;
      type: "hello";
    }
  | {
      v: typeof GANTT_SYNC_VERSION;
      origin: string;
      projectId: string;
      type: "bye";
    }
  | {
      v: typeof GANTT_SYNC_VERSION;
      origin: string;
      projectId: string;
      type: "collapse";
      ids: string[];
    }
  /** Second screen opening: "send me the schedule you have" (1.25). */
  | {
      v: typeof GANTT_SYNC_VERSION;
      origin: string;
      projectId: string;
      type: "want";
    }
  /**
   * The schedule this window holds, newest `rev` wins (1.25). `cid` names
   * that schedule (the window that fetched or rendered it, and when) while
   * the sender shows it unchanged (1.32.1).
   */
  | {
      v: typeof GANTT_SYNC_VERSION;
      origin: string;
      projectId: string;
      type: "snapshot";
      rev: number;
      data: GanttSnapshot;
      cid?: string;
    }
  /** "I am fetching the schedule now; wait for my snapshot until `until`" (1.25). */
  | {
      v: typeof GANTT_SYNC_VERSION;
      origin: string;
      projectId: string;
      type: "fetching";
      until: number;
    }
  /** A window's role and whether it is on screen (1.25). */
  | {
      v: typeof GANTT_SYNC_VERSION;
      origin: string;
      projectId: string;
      type: "presence";
      role: GanttWindowRole;
      visible: boolean;
    }
  /**
   * "My page re-rendered at `rev` and the server sent the schedule I
   * already show, `cid`" (1.32.1): a window that shows that same schedule
   * is current as of `rev` too, without a fetch.
   */
  | {
      v: typeof GANTT_SYNC_VERSION;
      origin: string;
      projectId: string;
      type: "fresh";
      rev: number;
      cid: string;
    };

/** Interactive Gantt surfaces that can open a chart-only second-screen window. */
export type GanttPopoutKind = "project" | "master";

export function ganttChannelName(
  id: string,
  kind: GanttPopoutKind = "project"
): string {
  return kind === "master" ? `pm-tu:gantt:master:${id}` : `pm-tu:gantt:${id}`;
}

export function ganttPopoutPath(
  id: string,
  kind: GanttPopoutKind = "project",
  /** Opened from a schedule window that will share its data (1.25). */
  shared = false
): string {
  const path = kind === "master" ? `/masters/${id}/gantt` : `/projects/${id}/schedule/gantt`;
  return shared && kind === "project" ? `${path}?from=main` : path;
}

export function ganttPopoutWindowName(
  id: string,
  kind: GanttPopoutKind = "project"
): string {
  return kind === "master" ? `pm-tu-gantt-master-${id}` : `pm-tu-gantt-${id}`;
}

function popoutMapKey(id: string, kind: GanttPopoutKind): string {
  return `${kind}:${id}`;
}

export const GANTT_POPOUT_FEATURES =
  "popup=yes,width=1440,height=900,left=80,top=60,menubar=no,toolbar=no,location=no,status=no";

export function ganttOriginId(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  return `gantt-${Math.random().toString(36).slice(2)}`;
}

export function selectMessage(
  projectId: string,
  origin: string,
  taskId: string | null
): GanttSyncMessage {
  return { v: GANTT_SYNC_VERSION, origin, projectId, type: "select", taskId };
}

export function helloMessage(
  projectId: string,
  origin: string
): GanttSyncMessage {
  return { v: GANTT_SYNC_VERSION, origin, projectId, type: "hello" };
}

export function byeMessage(
  projectId: string,
  origin: string
): GanttSyncMessage {
  return { v: GANTT_SYNC_VERSION, origin, projectId, type: "bye" };
}

export function collapseMessage(
  projectId: string,
  origin: string,
  ids: Iterable<string>
): GanttSyncMessage {
  return {
    v: GANTT_SYNC_VERSION,
    origin,
    projectId,
    type: "collapse",
    ids: [...ids],
  };
}

export function wantMessage(projectId: string, origin: string): GanttSyncMessage {
  return { v: GANTT_SYNC_VERSION, origin, projectId, type: "want" };
}

export function snapshotMessage(
  projectId: string,
  origin: string,
  rev: number,
  data: GanttSnapshot,
  cid?: string | null
): GanttSyncMessage {
  return { v: GANTT_SYNC_VERSION, origin, projectId, type: "snapshot", rev, data, ...(cid ? { cid } : {}) };
}

/** How long another window waits for a fetch it was told about. */
export const GANTT_FETCH_WAIT_MS = 15_000;

export function fetchingMessage(
  projectId: string,
  origin: string,
  until = Date.now() + GANTT_FETCH_WAIT_MS
): GanttSyncMessage {
  return { v: GANTT_SYNC_VERSION, origin, projectId, type: "fetching", until };
}

export function presenceMessage(
  projectId: string,
  origin: string,
  role: GanttWindowRole,
  visible: boolean
): GanttSyncMessage {
  return { v: GANTT_SYNC_VERSION, origin, projectId, type: "presence", role, visible };
}

export function freshMessage(
  projectId: string,
  origin: string,
  rev: number,
  cid: string
): GanttSyncMessage {
  return { v: GANTT_SYNC_VERSION, origin, projectId, type: "fresh", rev, cid };
}

const SNAPSHOT_KEYS = [
  "tasks",
  "cpm",
  "contractDeadlines",
  "baselines",
  "segments",
  "overallocation",
  "atRiskReasons",
  "linkWarnings",
  "interfaceLinks",
  "cpmOverlay",
] as const satisfies readonly (keyof GanttSnapshot)[];

const scheduleMode = (m: GanttSnapshot["defaultScheduleMode"]) => (m === "auto" ? "auto" : "manual");

/**
 * A window still shows exactly the schedule it last took in whole (1.32.1):
 * every part of `applied` is the very object it holds, so nothing was
 * edited since. Parts `applied` left out (it kept what it had) are not
 * checked.
 */
export function showsSnapshot(held: GanttSnapshot | null, applied: GanttSnapshot | null): boolean {
  if (!held || !applied) return false;
  for (const k of SNAPSHOT_KEYS) {
    if (applied[k] !== undefined && held[k] !== applied[k]) return false;
  }
  if (applied.defaultScheduleMode !== undefined) {
    return held.defaultScheduleMode === scheduleMode(applied.defaultScheduleMode);
  }
  return true;
}

/**
 * Taking `next` would change nothing this window shows (1.32.1). Parts
 * `next` leaves out are kept on taking it, so they are not compared.
 */
export function sameScheduleData(shown: GanttSnapshot, next: GanttSnapshot): boolean {
  for (const k of SNAPSHOT_KEYS) {
    if (next[k] !== undefined && !sameData(shown[k], next[k])) return false;
  }
  if (next.defaultScheduleMode !== undefined) {
    return scheduleMode(shown.defaultScheduleMode) === scheduleMode(next.defaultScheduleMode);
  }
  return true;
}

/** A snapshot worth applying: the right shape, at least. */
export function isGanttSnapshot(v: unknown): v is GanttSnapshot {
  if (!v || typeof v !== "object") return false;
  const s = v as Record<string, unknown>;
  return (
    Array.isArray(s.tasks) &&
    Array.isArray(s.cpm) &&
    Array.isArray(s.baselines) &&
    Boolean(s.contractDeadlines) &&
    typeof s.contractDeadlines === "object" &&
    Boolean(s.segments) &&
    typeof s.segments === "object"
  );
}

export function collapseIdsEqual(
  a: Iterable<string>,
  b: Iterable<string>
): boolean {
  const left = [...a];
  const right = [...b];
  if (left.length !== right.length) return false;
  const set = new Set(left);
  return right.every((id) => set.has(id));
}

export function openGanttChannel(
  id: string,
  kind: GanttPopoutKind = "project"
): BroadcastChannel | null {
  if (typeof BroadcastChannel === "undefined" || !id) return null;
  try {
    return new BroadcastChannel(ganttChannelName(id, kind));
  } catch {
    return null;
  }
}

export function parseGanttSync(
  data: unknown,
  projectId: string
): GanttSyncMessage | null {
  if (!data || typeof data !== "object") return null;
  const msg = data as Partial<GanttSyncMessage> & {
    taskId?: unknown;
    ids?: unknown;
    rev?: unknown;
    data?: unknown;
    until?: unknown;
    role?: unknown;
    visible?: unknown;
    cid?: unknown;
  };
  if (msg.v !== GANTT_SYNC_VERSION) return null;
  if (msg.projectId !== projectId) return null;
  if (typeof msg.origin !== "string" || !msg.origin) return null;
  if (msg.type === "hello") {
    return { v: GANTT_SYNC_VERSION, origin: msg.origin, projectId, type: "hello" };
  }
  if (msg.type === "bye") {
    return { v: GANTT_SYNC_VERSION, origin: msg.origin, projectId, type: "bye" };
  }
  if (msg.type === "collapse") {
    if (
      !Array.isArray(msg.ids) ||
      msg.ids.some((id) => typeof id !== "string")
    ) {
      return null;
    }
    return {
      v: GANTT_SYNC_VERSION,
      origin: msg.origin,
      projectId,
      type: "collapse",
      ids: msg.ids,
    };
  }
  if (msg.type === "want") {
    return { v: GANTT_SYNC_VERSION, origin: msg.origin, projectId, type: "want" };
  }
  if (msg.type === "snapshot") {
    if (typeof msg.rev !== "number" || !Number.isFinite(msg.rev)) return null;
    if (!isGanttSnapshot(msg.data)) return null;
    const cid = typeof msg.cid === "string" && msg.cid ? { cid: msg.cid } : {};
    return { v: GANTT_SYNC_VERSION, origin: msg.origin, projectId, type: "snapshot", rev: msg.rev, data: msg.data, ...cid };
  }
  if (msg.type === "fetching") {
    if (typeof msg.until !== "number" || !Number.isFinite(msg.until)) return null;
    return { v: GANTT_SYNC_VERSION, origin: msg.origin, projectId, type: "fetching", until: msg.until };
  }
  if (msg.type === "fresh") {
    if (typeof msg.rev !== "number" || !Number.isFinite(msg.rev)) return null;
    if (typeof msg.cid !== "string" || !msg.cid) return null;
    return { v: GANTT_SYNC_VERSION, origin: msg.origin, projectId, type: "fresh", rev: msg.rev, cid: msg.cid };
  }
  if (msg.type === "presence") {
    if (msg.role !== "main" && msg.role !== "popout") return null;
    return {
      v: GANTT_SYNC_VERSION,
      origin: msg.origin,
      projectId,
      type: "presence",
      role: msg.role,
      visible: msg.visible === true,
    };
  }
  if (msg.type === "select") {
    const taskId =
      msg.taskId == null || msg.taskId === ""
        ? null
        : typeof msg.taskId === "string"
          ? msg.taskId
          : null;
    if (msg.taskId != null && msg.taskId !== "" && taskId == null) return null;
    return { v: GANTT_SYNC_VERSION, origin: msg.origin, projectId, type: "select", taskId };
  }
  return null;
}

const popouts = new Map<string, Window>();

export function openGanttPopout(
  id: string,
  kind: GanttPopoutKind = "project"
): Window | null {
  if (typeof window === "undefined" || !id) return null;
  const key = popoutMapKey(id, kind);
  const held = popouts.get(key);
  if (held && !held.closed) {
    held.focus();
    return held;
  }
  const url = ganttPopoutPath(id, kind, true);
  const name = ganttPopoutWindowName(id, kind);
  const w = window.open(url, name, GANTT_POPOUT_FEATURES);
  if (!w) return null;
  popouts.set(key, w);
  w.focus();
  return w;
}

/** `null` = known closed; `undefined` = no handle (do not assume closed). */
export function heldGanttPopout(
  id: string,
  kind: GanttPopoutKind = "project"
): Window | null | undefined {
  const key = popoutMapKey(id, kind);
  const w = popouts.get(key);
  if (w === undefined) return undefined;
  if (w.closed) {
    popouts.delete(key);
    return null;
  }
  return w;
}

const GANTT_DOCKED_EVENT = "pm-tu:gantt-docked";
let lastDocked = false;
const dockListeners = new Set<(docked: boolean) => void>();

export function resetGanttPopoutsForTests(): void {
  popouts.clear();
  lastDocked = false;
  dockListeners.clear();
}

export function publishGanttDocked(docked: boolean): void {
  lastDocked = docked;
  for (const listener of dockListeners) listener(docked);
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(GANTT_DOCKED_EVENT, { detail: docked }));
}

export function subscribeGanttDocked(
  listener: (docked: boolean) => void
): () => void {
  listener(lastDocked);
  dockListeners.add(listener);
  return () => {
    dockListeners.delete(listener);
  };
}
