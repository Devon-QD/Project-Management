"use client";

import { useEffect, useState, type Dispatch, type SetStateAction } from "react";

import { LIVE_EVENT_NAME } from "@/components/live/use-live-refresh";
import { liveTaskStamp } from "@/modules/tasks/live-task-stamp";
import { listProjectTasksAction } from "@/modules/tasks/actions";
import type { Task } from "@/modules/tasks/store";

export { liveTaskStamp };

/**
 * Keep the task table/board in sync after another session saves.
 * `useState(initialTasks)` alone ignores router.refresh() props.
 */
export function useLiveTaskList(
  projectId: string,
  initialTasks: Task[]
): [Task[], Dispatch<SetStateAction<Task[]>>] {
  const [tasks, setTasks] = useState(initialTasks);
  const stamp = liveTaskStamp(initialTasks);

  useEffect(() => {
    setTasks(initialTasks);
    // Stamp changes when the server payload is newer after a live refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, stamp]);

  useEffect(() => {
    function onLive() {
      if (document.documentElement.dataset.liveHold === "1") return;
      void listProjectTasksAction(projectId).then(setTasks);
    }
    window.addEventListener(LIVE_EVENT_NAME, onLive);
    return () => window.removeEventListener(LIVE_EVENT_NAME, onLive);
  }, [projectId]);

  return [tasks, setTasks];
}
