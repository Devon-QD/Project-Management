"use client";

import dynamic from "next/dynamic";

/**
 * The task drawer is ~2k lines and only appears when a task is opened.
 * Load it after the list / board / Gantt has painted instead of in the
 * page's first JavaScript bundle.
 */
const loadTaskDrawer = () =>
  import("@/modules/tasks/task-drawer").then((m) => m.TaskDrawer);

export const TaskDrawer = dynamic(loadTaskDrawer, { ssr: false, loading: () => null });

// 1.46.0: fetch the drawer's code once the page is idle, so the first task
// opened shows at once instead of waiting for its chunk.
if (typeof window !== "undefined") {
  const preload = () => void loadTaskDrawer().catch(() => undefined);
  if ("requestIdleCallback" in window) {
    window.requestIdleCallback(preload, { timeout: 4000 });
  } else {
    setTimeout(preload, 2000);
  }
}
