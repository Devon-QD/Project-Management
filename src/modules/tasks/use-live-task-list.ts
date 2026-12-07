"use client";

import { useRouter } from "next/navigation";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";

import { LIVE_EVENT_NAME, LIVE_TASK_ROWS_FLAG } from "@/components/live/use-live-refresh";
import type { LiveEvent } from "@/lib/live/types";
import { liveTaskStamp } from "@/modules/tasks/live-task-stamp";
import { syncProjectTasksAction } from "@/modules/tasks/actions";
import type { Task } from "@/modules/tasks/store";
import {
  mergeTaskBuckets,
  taskBucketHashes,
  taskHash,
  unpackTasks,
  type PackedTasks,
} from "@/modules/tasks/task-sync";

export { liveTaskStamp };

/** How long a burst of saves is gathered before asking the server once. */
const SYNC_DEBOUNCE_MS = 120;

let refreshOwners = 0;

/** While a list that keeps itself up to date is mounted, saves to tasks skip the page refresh. */
function claimTaskRefresh() {
  refreshOwners += 1;
  document.documentElement.dataset[LIVE_TASK_ROWS_FLAG] = "1";
  return () => {
    refreshOwners -= 1;
    if (refreshOwners <= 0) {
      refreshOwners = 0;
      delete document.documentElement.dataset[LIVE_TASK_ROWS_FLAG];
    }
  };
}

type IdleHandle = { cancel: () => void };

function whenIdle(cb: (timeLeft: () => number) => void): IdleHandle {
  if (typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback((d) => cb(() => d.timeRemaining()), { timeout: 3000 });
    return { cancel: () => window.cancelIdleCallback(id) };
  }
  const id = setTimeout(() => {
    const end = performance.now() + 8;
    cb(() => end - performance.now());
  }, 200);
  return { cancel: () => clearTimeout(id) };
}

/**
 * Keep the task table/board in sync after another session saves.
 * `useState(initialTasks)` alone ignores router.refresh() props.
 *
 * 1.47.0: a save fetches only the tasks that changed (task-sync.ts), not the
 * whole project, and `ownsRefresh` pages (list, board) skip the page refresh
 * for saves to tasks, which sent the whole project a second time.
 * `initialTasks` may be packed rows (packTasks).
 */
export function useLiveTaskList(
  projectId: string,
  initial: Task[] | PackedTasks,
  opts?: { ownsRefresh?: boolean }
): [Task[], Dispatch<SetStateAction<Task[]>>] {
  const initialTasks = useMemo(() => unpackTasks(initial), [initial]);
  const [tasks, setTasks] = useState(initialTasks);
  const stamp = useMemo(() => liveTaskStamp(initialTasks), [initialTasks]);
  const tasksRef = useRef(tasks);
  tasksRef.current = tasks;
  const ownsRefresh = opts?.ownsRefresh === true;

  useEffect(() => {
    setTasks(initialTasks);
    // Stamp changes when the server payload is newer after a live refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, stamp]);

  useEffect(() => {
    if (!ownsRefresh) return;
    return claimTaskRefresh();
  }, [ownsRefresh]);

  useEffect(() => {
    const cache = new WeakMap<object, number>();
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let running = false;
    let again = false;
    let staleWhileHidden = false;

    async function sync() {
      if (running) {
        again = true;
        return;
      }
      running = true;
      try {
        const res = await syncProjectTasksAction(projectId, taskBucketHashes(tasksRef.current, cache));
        if (alive && res.buckets.length) {
          setTasks((list) => mergeTaskBuckets(list, res.buckets, res.rows));
        }
      } catch {
        // Offline or a new build: the next change, or the page refresh after
        // the stream reconnects, catches up.
      } finally {
        running = false;
        if (again && alive) {
          again = false;
          schedule();
        }
      }
    }

    function schedule() {
      if (document.visibilityState !== "visible") {
        // Hidden tabs ask once, on return.
        staleWhileHidden = true;
        return;
      }
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        void sync();
      }, SYNC_DEBOUNCE_MS);
    }

    function onLive(e: Event) {
      if (document.documentElement.dataset.liveHold === "1") return;
      const event = (e as CustomEvent<LiveEvent | undefined>).detail;
      // Only schedule changes touch task rows (tasks, links, checklists).
      if (event && event.topic !== "schedule") return;
      schedule();
    }

    function onVisible() {
      if (document.visibilityState === "visible" && staleWhileHidden) {
        staleWhileHidden = false;
        schedule();
      }
    }

    // Check values for the loaded tasks, a few at a time while the browser is
    // idle, so the first change only has to send them.
    let idle: IdleHandle | null = null;
    let warmed = 0;
    const warm = (timeLeft: () => number) => {
      idle = null;
      const list = tasksRef.current;
      while (warmed < list.length && timeLeft() > 2) taskHash(list[warmed++]!, cache);
      if (alive && warmed < list.length) idle = whenIdle(warm);
    };
    idle = whenIdle(warm);

    window.addEventListener(LIVE_EVENT_NAME, onLive);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      idle?.cancel();
      if (timer) clearTimeout(timer);
      window.removeEventListener(LIVE_EVENT_NAME, onLive);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [projectId]);

  return [tasks, setTasks];
}

/**
 * A page that keeps its task rows up to date itself (`ownsRefresh`) may also
 * hold a few lookups the server built from the tasks: Workload's capacity per
 * assignee, Network's working calendars (1.48.0). When a synced task names a
 * value the page was not given (someone from outside the team, a calendar no
 * task used before), refresh the page once for that set, instead of on every
 * save. Values already missing when the page loaded do not count.
 */
export function useRefreshForUnknown(
  values: readonly (string | null | undefined)[],
  known: ReadonlySet<string>
) {
  const router = useRouter();
  const missing = useMemo(() => {
    const out = new Set<string>();
    for (const v of values) if (v && !known.has(v)) out.add(v);
    return [...out].sort().join("\u0001");
  }, [values, known]);
  const seen = useRef<string | null>(null);
  useEffect(() => {
    const before = seen.current;
    seen.current = missing;
    // First run, nothing missing, or the same set as before (a refresh that
    // could not resolve it, such as a deleted calendar): no refresh.
    if (before === null || !missing || before === missing) return;
    router.refresh();
  }, [missing, router]);
}
