export const GANTT_SYNC_VERSION = 1 as const;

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
  kind: GanttPopoutKind = "project"
): string {
  return kind === "master"
    ? `/masters/${id}/gantt`
    : `/projects/${id}/schedule/gantt`;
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
  };
  if (msg.v !== GANTT_SYNC_VERSION) return null;
  if (msg.projectId !== projectId) return null;
  if (typeof msg.origin !== "string" || !msg.origin) return null;
  if (msg.type === "hello") {
    return { v: 1, origin: msg.origin, projectId, type: "hello" };
  }
  if (msg.type === "bye") {
    return { v: 1, origin: msg.origin, projectId, type: "bye" };
  }
  if (msg.type === "collapse") {
    if (
      !Array.isArray(msg.ids) ||
      msg.ids.some((id) => typeof id !== "string")
    ) {
      return null;
    }
    return {
      v: 1,
      origin: msg.origin,
      projectId,
      type: "collapse",
      ids: msg.ids,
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
    return { v: 1, origin: msg.origin, projectId, type: "select", taskId };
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
  const url = ganttPopoutPath(id, kind);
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
