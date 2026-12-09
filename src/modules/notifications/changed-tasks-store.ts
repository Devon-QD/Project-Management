"use client";

import { useSyncExternalStore } from "react";

/**
 * Tasks with change notices I have not seen (1.54.0). The since-last-visit
 * card loads them once per project page; Tasks and Gantt rows read them to
 * show a dot, without each list fetching its own copy.
 */
let ids = new Set<string>();
const listeners = new Set<() => void>();

export function setChangedTaskIds(next: Iterable<string>) {
  const set = new Set(next);
  if (set.size === ids.size && [...set].every((id) => ids.has(id))) return;
  ids = set;
  for (const l of listeners) l();
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** True when someone else changed this task since I last looked. */
export function useTaskChanged(taskId: string): boolean {
  return useSyncExternalStore(
    subscribe,
    () => ids.has(taskId),
    () => false
  );
}

/** The dot a changed row shows beside its name. */
export const CHANGED_DOT_CLASS = "pm-handover-new-dot inline-block size-1.5 shrink-0 rounded-full";
