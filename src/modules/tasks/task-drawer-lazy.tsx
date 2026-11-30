"use client";

import dynamic from "next/dynamic";

/**
 * The task drawer is ~1.4k lines and only appears when a task is opened.
 * Load it after the list / board / Gantt has painted instead of in the
 * page's first JavaScript bundle.
 */
export const TaskDrawer = dynamic(
  () => import("@/modules/tasks/task-drawer").then((m) => m.TaskDrawer),
  { ssr: false, loading: () => null }
);
