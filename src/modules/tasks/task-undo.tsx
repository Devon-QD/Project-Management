"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from "react";

import { Button } from "@/components/ui/button";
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
  canUndo: boolean;
  lastLabel: string | null;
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
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const busy = useRef(false);

  const versions = useMemo(
    () => new Map(tasks.map((t) => [t.id, t.version])),
    [tasks]
  );

  const push = useCallback((entry: TaskUndoEntry) => {
    setStack((s) => pushUndoEntry(s, entry));
    setNotice(null);
  }, []);

  const undo = useCallback(() => {
    if (pending || busy.current) return;
    setStack((s) => {
      const entry = s[s.length - 1];
      if (!entry) return s;
      busy.current = true;
      start(async () => {
        try {
          const result = await invertUndo(entry, new Map(versions));
          if (!result.ok) {
            setStack((cur) => pushUndoEntry(cur, entry));
            setNotice(result.message);
            if (result.upsert?.length) {
              onApply({
                ok: true,
                upsert: result.upsert,
                removeIds: result.removeIds ?? [],
                message: result.message,
              });
            }
            return;
          }
          onApply(result);
          setNotice(result.message);
        } finally {
          busy.current = false;
        }
      });
      return s.slice(0, -1);
    });
  }, [onApply, pending, start, versions]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "z" || e.shiftKey) {
        return;
      }
      const el = e.target as HTMLElement | null;
      if (el?.closest("input, textarea, select, [contenteditable='true']")) return;
      if (!stack.length || pending) return;
      e.preventDefault();
      undo();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pending, stack.length, undo]);

  const api = useMemo<UndoApi>(
    () => ({
      push,
      undo,
      canUndo: stack.length > 0 && !pending,
      lastLabel: stack[stack.length - 1]?.label ?? null,
      pending,
      notice,
    }),
    [push, undo, stack, pending, notice]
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
        className="rounded-none"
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
