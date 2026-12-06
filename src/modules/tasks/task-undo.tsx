"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { Button } from "@/components/ui/button";
import { usePendingAction } from "@/hooks/use-pending-action";
import { cn } from "@/lib/utils";
import {
  invertUndo,
  pushUndoEntry,
  type TaskUndoEntry,
  type UndoInvertResult,
} from "@/modules/tasks/undo";
import type { Task } from "@/modules/tasks/store";

type UndoApply = (result: Extract<UndoInvertResult, { ok: true }>) => void;

type UndoApi = {
  push: (entry: TaskUndoEntry) => void;
  undo: () => void;
  /** Puts back what undo took away (Gantt table saves, 1.33). */
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  lastLabel: string | null;
  redoLabel: string | null;
  pending: boolean;
  notice: string | null;
};

const TaskUndoContext = createContext<UndoApi | null>(null);

export function TaskUndoProvider({
  tasks,
  onApply,
  children,
}: {
  tasks: Task[];
  onApply: UndoApply;
  children: ReactNode;
}) {
  const [stack, setStack] = useState<TaskUndoEntry[]>([]);
  const [redoStack, setRedoStack] = useState<TaskUndoEntry[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, start] = usePendingAction();
  const busy = useRef(false);
  /**
   * The stacks as they are now. Undo and redo read and change these, not
   * the state, so each press reverses exactly one change: React may run a
   * state update function more than once, and one that started the server
   * call replayed it again and again (found in 1.33 with redo).
   */
  const undoRef = useRef<TaskUndoEntry[]>([]);
  const redoRef = useRef<TaskUndoEntry[]>([]);
  const setUndo = useCallback((next: TaskUndoEntry[]) => {
    undoRef.current = next;
    setStack(next);
  }, []);
  const setRedo = useCallback((next: TaskUndoEntry[]) => {
    redoRef.current = next;
    setRedoStack(next);
  }, []);

  const versions = useMemo(
    () => new Map(tasks.map((t) => [t.id, t.version])),
    [tasks]
  );
  const versionsRef = useRef(versions);
  versionsRef.current = versions;
  const onApplyRef = useRef(onApply);
  onApplyRef.current = onApply;

  const push = useCallback(
    (entry: TaskUndoEntry) => {
      setUndo(pushUndoEntry(undoRef.current, entry));
      setRedo([]);
      setNotice(null);
    },
    [setUndo, setRedo]
  );

  /** Reverse the top entry of one stack; what puts it back goes on the other. */
  const step = useCallback(
    (from: "undo" | "redo") => {
      if (busy.current) return;
      const src = from === "undo" ? undoRef : redoRef;
      const entry = src.current[src.current.length - 1];
      if (!entry) return;
      busy.current = true;
      const putBack = from === "undo" ? setUndo : setRedo;
      putBack(src.current.slice(0, -1));
      start(async () => {
        try {
          const result = await invertUndo(entry, new Map(versionsRef.current), from === "undo" ? "Undid" : "Redid");
          if (!result.ok) {
            putBack(pushUndoEntry(src.current, entry));
            setNotice(result.message);
            if (result.upsert?.length) {
              onApplyRef.current({
                ok: true,
                upsert: result.upsert,
                removeIds: result.removeIds ?? [],
                message: result.message,
              });
            }
            return;
          }
          onApplyRef.current(result);
          setNotice(result.message);
          const back = result.redo;
          if (from === "undo") setRedo(back ? pushUndoEntry(redoRef.current, back) : []);
          else if (back) setUndo(pushUndoEntry(undoRef.current, back));
        } finally {
          busy.current = false;
        }
      });
    },
    [setUndo, setRedo, start]
  );
  const undo = useCallback(() => step("undo"), [step]);
  const redo = useCallback(() => step("redo"), [step]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      const isUndo = key === "z" && !e.shiftKey;
      const isRedo = (key === "z" && e.shiftKey) || (key === "y" && !e.shiftKey);
      if (!isUndo && !isRedo) return;
      const el = e.target as HTMLElement | null;
      if (el?.closest("input, textarea, select, [contenteditable='true']")) return;
      if (busy.current) return;
      if (isUndo && undoRef.current.length) {
        e.preventDefault();
        undo();
      } else if (isRedo && redoRef.current.length) {
        e.preventDefault();
        redo();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo]);

  const api = useMemo<UndoApi>(
    () => ({
      push,
      undo,
      redo,
      canUndo: stack.length > 0 && !pending,
      canRedo: redoStack.length > 0 && !pending,
      lastLabel: stack[stack.length - 1]?.label ?? null,
      redoLabel: redoStack[redoStack.length - 1]?.label ?? null,
      pending,
      notice,
    }),
    [push, undo, redo, stack, redoStack, pending, notice]
  );

  return <TaskUndoContext.Provider value={api}>{children}</TaskUndoContext.Provider>;
}

export function useRecordTaskUndo() {
  const ctx = useContext(TaskUndoContext);
  return ctx?.push ?? (() => {});
}

export function useTaskUndo() {
  return useContext(TaskUndoContext);
}

export function TaskUndoControls({ className }: { className?: string }) {
  const ctx = useTaskUndo();
  if (!ctx) return null;
  const shortcut =
    typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform)
      ? "⌘Z"
      : "Ctrl+Z";
  return (
    <div data-undo-bar className={cn("flex flex-wrap items-center gap-2", className)}>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="rounded-md"
        aria-label={ctx.lastLabel ? `Undo · ${ctx.lastLabel}` : "Undo"}
        title={`${shortcut} · last-N local stack`}
        disabled={!ctx.canUndo}
        onClick={ctx.undo}
      >
        {ctx.pending ? "Undoing…" : ctx.lastLabel ? `Undo · ${ctx.lastLabel}` : "Undo"}
      </Button>
      <span className="text-muted-foreground text-[10px] font-semibold tracking-wide uppercase">
        {shortcut}
      </span>
      {ctx.canRedo || ctx.redoLabel ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="rounded-md"
          aria-label={ctx.redoLabel ? `Redo · ${ctx.redoLabel}` : "Redo"}
          title={shortcut.startsWith("⌘") ? "⇧⌘Z" : "Ctrl+Y"}
          disabled={!ctx.canRedo}
          onClick={ctx.redo}
        >
          {ctx.redoLabel ? `Redo · ${ctx.redoLabel}` : "Redo"}
        </Button>
      ) : null}
      {ctx.notice ? (
        <p role="status" className="text-muted-foreground text-xs">
          {ctx.notice}
        </p>
      ) : null}
    </div>
  );
}

export function applyTaskUndoResult(
  list: Task[],
  result: { upsert: Task[]; removeIds: string[] }
) {
  const gone = new Set(result.removeIds);
  let next = gone.size ? list.filter((t) => !gone.has(t.id)) : list;
  if (result.upsert.length) {
    const byId = new Map(result.upsert.map((t) => [t.id, t]));
    next = next.map((t) => byId.get(t.id) ?? t);
    for (const t of result.upsert) {
      if (!next.some((x) => x.id === t.id)) next = [...next, t];
    }
  }
  return next;
}
