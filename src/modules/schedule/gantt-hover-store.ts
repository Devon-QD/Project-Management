"use client";

/**
 * Gantt hover (1.25.0): what the mouse is over, kept outside React state.
 *
 * Before 1.25 every mouse move over a bar set state on the whole Gantt, so
 * a 5,000-task chart re-rendered its rows, header and links on each move.
 * Now the hover card, the link tooltip and the lit chain subscribe to this
 * small store; moving the mouse re-renders only them.
 */
import { useSyncExternalStore } from "react";

export type GanttHoverTarget =
  | { kind: "task"; id: string }
  | { kind: "phase"; pkgId: string; phaseId: string }
  | { kind: "package"; pkgId: string };

export type GanttHover = GanttHoverTarget & { x: number; y: number };

export type GanttLinkHover = { key: string; x: number; y: number };

export type GanttHoverState = {
  hover: GanttHover | null;
  link: GanttLinkHover | null;
};

export type GanttHoverStore = {
  get(): GanttHoverState;
  setHover(next: GanttHover | null): void;
  setLink(next: GanttLinkHover | null): void;
  /** Drop both (scroll, drag, leaving the chart). */
  clear(): void;
  subscribe(listener: () => void): () => void;
};

function sameHover(a: GanttHover | null, b: GanttHover | null) {
  if (a === b) return true;
  if (!a || !b || a.kind !== b.kind || a.x !== b.x || a.y !== b.y) return false;
  if (a.kind === "task" && b.kind === "task") return a.id === b.id;
  if (a.kind === "package" && b.kind === "package") return a.pkgId === b.pkgId;
  if (a.kind === "phase" && b.kind === "phase") return a.pkgId === b.pkgId && a.phaseId === b.phaseId;
  return false;
}

function sameLink(a: GanttLinkHover | null, b: GanttLinkHover | null) {
  if (a === b) return true;
  return Boolean(a && b && a.key === b.key && a.x === b.x && a.y === b.y);
}

export function createGanttHoverStore(): GanttHoverStore {
  let state: GanttHoverState = { hover: null, link: null };
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const l of listeners) l();
  };
  return {
    get: () => state,
    setHover(next) {
      if (sameHover(state.hover, next)) return;
      state = { ...state, hover: next };
      emit();
    },
    setLink(next) {
      if (sameLink(state.link, next)) return;
      state = { ...state, link: next };
      emit();
    },
    clear() {
      if (!state.hover && !state.link) return;
      state = { hover: null, link: null };
      emit();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

const NULL_STATE: GanttHoverState = { hover: null, link: null };

/** The whole hover state (re-renders on every move: keep the subscriber small). */
export function useGanttHover(store: GanttHoverStore): GanttHoverState {
  return useSyncExternalStore(store.subscribe, store.get, () => NULL_STATE);
}

/** The hovered task id only: re-renders when the mouse moves to another task. */
export function useHoveredTaskId(store: GanttHoverStore): string | null {
  return useSyncExternalStore(
    store.subscribe,
    () => {
      const h = store.get().hover;
      return h?.kind === "task" ? h.id : null;
    },
    () => null
  );
}

/** The hovered link key only: re-renders when the mouse moves to another link. */
export function useHoveredLinkKey(store: GanttHoverStore): string | null {
  return useSyncExternalStore(
    store.subscribe,
    () => store.get().link?.key ?? null,
    () => null
  );
}
