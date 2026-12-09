"use client";

/**
 * Edit table (1.33): the Gantt table as a grid to type a programme into,
 * as in Microsoft Project. Name, duration, start, finish and predecessors
 * are edited in place; the bars beside it follow after each save.
 *
 * Which cell is active (and which one is being edited) lives in a small
 * store, so moving round the grid redraws two cells, not the Gantt.
 */

import { ChangedDot } from "@/modules/notifications/changed-dot";
import { memo, useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";

import { cn } from "@/lib/utils";

export const ENTRY_COLS = ["name", "duration", "start", "finish", "predecessors"] as const;
export type EntryCol = (typeof ENTRY_COLS)[number];

export const ENTRY_COL_LABEL: Record<EntryCol, string> = {
  name: "Task name",
  duration: "Duration",
  start: "Start",
  finish: "Finish",
  predecessors: "Predecessors",
};

/** Name takes the room left; the others fit their contents. */
export const ENTRY_TEMPLATE = "minmax(13rem,1fr) 5.5rem 7.25rem 7.25rem 8.5rem";

export type EntryState = {
  /** The task whose row holds the active cell. */
  rowId: string | null;
  col: number;
  /** Rows selected with Shift+Up/Down (fill down, indent), the active one included. */
  range: ReadonlySet<string> | null;
  editing: boolean;
  /** What the editor starts with (a typed key replaces the cell). */
  draft: string;
};

export function createEntryStore() {
  let state: EntryState = { rowId: null, col: 0, range: null, editing: false, draft: "" };
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set(patch: Partial<EntryState>) {
      state = { ...state, ...patch };
      for (const l of listeners) l();
    },
    subscribe(l: () => void) {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
  };
}

export type EntryStore = ReturnType<typeof createEntryStore>;

/** "" | "active" | "editing" | "range" for one cell (a primitive, so others don't redraw). */
function useCellMark(store: EntryStore, rowId: string, col: number) {
  return useSyncExternalStore(
    store.subscribe,
    () => {
      const s = store.get();
      if (s.rowId === rowId && s.col === col) return s.editing ? "editing" : "active";
      if (s.range?.has(rowId) && s.col === col) return "range";
      return "";
    },
    () => ""
  );
}

export type EntryRowData = {
  rowId: string;
  title: string;
  wbs: string;
  depth: number;
  hasChildren: boolean;
  collapsed: boolean;
  milestone: boolean;
  critical: boolean;
  /** Cell texts as shown (and as the editor starts). */
  texts: Record<Exclude<EntryCol, "name">, string>;
  /** Why the dates can't be typed here (a summary, locked dates); null = they can. */
  lockWhy: string | null;
  done: boolean;
  /** Everything above in one string: the row redraws only when it changes. */
  sig: string;
};

export type EntryCommit = (rowId: string, col: EntryCol, text: string, move: "down" | "right" | "left" | "none") => void;

type EntryRowProps = {
  data: EntryRowData;
  store: EntryStore;
  rowH: number;
  selected: boolean;
  onToggle: (id: string) => void;
  onCommit: EntryCommit;
  onCellPointer: (rowId: string, col: number, edit: boolean) => void;
};

export const EntryRow = memo(function EntryRow({
  data,
  store,
  rowH,
  selected,
  onToggle,
  onCommit,
  onCellPointer,
}: EntryRowProps) {
  return (
    <div
      role="row"
      className={cn(
        "grid items-stretch text-xs",
        selected && "bg-primary/10",
        data.done && "text-muted-foreground"
      )}
      style={{ gridTemplateColumns: ENTRY_TEMPLATE, height: rowH - 1 }}
    >
      {ENTRY_COLS.map((col, i) => (
        <EntryCell
          key={col}
          data={data}
          col={col}
          index={i}
          store={store}
          onToggle={onToggle}
          onCommit={onCommit}
          onCellPointer={onCellPointer}
        />
      ))}
    </div>
  );
},
(a: EntryRowProps, b: EntryRowProps) =>
  a.data.sig === b.data.sig &&
  a.selected === b.selected &&
  a.rowH === b.rowH &&
  a.store === b.store &&
  a.onToggle === b.onToggle &&
  a.onCommit === b.onCommit &&
  a.onCellPointer === b.onCellPointer);

function EntryCell({
  data,
  col,
  index,
  store,
  onToggle,
  onCommit,
  onCellPointer,
}: {
  data: EntryRowData;
  col: EntryCol;
  index: number;
  store: EntryStore;
  onToggle: (id: string) => void;
  onCommit: EntryCommit;
  onCellPointer: (rowId: string, col: number, edit: boolean) => void;
}) {
  const mark = useCellMark(store, data.rowId, index);
  const readOnly = col !== "name" && col !== "predecessors" && data.lockWhy != null;
  const shown = col === "name" ? data.title : data.texts[col];
  const testId = `entry-${col}-${data.rowId}`;
  let body: ReactNode;
  if (mark === "editing" && !readOnly) {
    body = <CellEditor initial={store.get().draft} col={col} rowId={data.rowId} onCommit={onCommit} store={store} />;
  } else if (col === "name") {
    body = (
      <span className="flex min-w-0 items-center gap-1" style={{ paddingLeft: 4 + data.depth * 16 }}>
        {data.hasChildren ? (
          <button
            type="button"
            tabIndex={-1}
            aria-label={data.collapsed ? `Expand ${data.title}` : `Collapse ${data.title}`}
            aria-expanded={!data.collapsed}
            className="hover:bg-muted flex size-4 shrink-0 items-center justify-center text-[10px]"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onToggle(data.rowId);
            }}
          >
            {data.collapsed ? "▸" : "▾"}
          </button>
        ) : (
          <span className="size-4 shrink-0" />
        )}
        <ChangedDot taskId={data.rowId} />
        <span className="text-muted-foreground shrink-0 tabular-nums">{data.wbs}</span>
        <span className={cn("min-w-0 truncate", data.hasChildren ? "font-semibold" : "font-medium")} title={data.title}>
          {data.milestone ? <span aria-hidden>◆ </span> : null}
          {data.title}
        </span>
        {data.critical ? (
          <span title="Critical path" className="text-health-delayed shrink-0 text-[10px] font-bold">
            ★
          </span>
        ) : null}
      </span>
    );
  } else {
    body = (
      <span
        className={cn(
          "block truncate px-1.5",
          col === "duration" && "text-right tabular-nums",
          (col === "start" || col === "finish") && "tabular-nums",
          readOnly && "text-muted-foreground"
        )}
        title={readOnly ? (data.lockWhy ?? undefined) : shown}
      >
        {shown || " "}
      </span>
    );
  }
  return (
    <div
      role="gridcell"
      aria-selected={mark === "active" || mark === "editing" || mark === "range"}
      aria-readonly={readOnly || undefined}
      data-testid={testId}
      data-entry-col={col}
      className={cn(
        "relative flex h-full min-w-0 items-center border-r",
        mark === "active" && "ring-primary z-[1] ring-2 ring-inset",
        mark === "editing" && "ring-primary z-[1] ring-2 ring-inset",
        mark === "range" && "bg-primary/10"
      )}
      onPointerDown={(e) => {
        if (e.button !== 0 || mark === "editing") return;
        onCellPointer(data.rowId, index, false);
      }}
      onDoubleClick={() => {
        if (mark !== "editing") onCellPointer(data.rowId, index, true);
      }}
    >
      {body}
    </div>
  );
}

function CellEditor({
  initial,
  col,
  rowId,
  onCommit,
  store,
}: {
  initial: string;
  col: EntryCol;
  rowId: string;
  onCommit: EntryCommit;
  store: EntryStore;
}) {
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  /** What a click elsewhere saves: the editor goes away before its blur would. */
  const latest = useRef({ value, onCommit, rowId, col });
  latest.current = { value, onCommit, rowId, col };
  useEffect(() => {
    const el = ref.current;
    if (el) {
      el.focus();
      // F2 / Enter keep the text and put the caret at the end; a typed key replaced it.
      const end = el.value.length;
      el.setSelectionRange(end, end);
    }
    return () => {
      if (done.current) return;
      done.current = true;
      const l = latest.current;
      l.onCommit(l.rowId, l.col, l.value, "none");
    };
  }, []);
  function finish(move: "down" | "right" | "left" | "none", commit: boolean) {
    if (done.current) return;
    done.current = true;
    if (commit) onCommit(rowId, col, value, move);
    else store.set({ editing: false });
  }
  return (
    <input
      ref={ref}
      aria-label={ENTRY_COL_LABEL[col]}
      data-testid={`entry-input-${col}`}
      value={value}
      maxLength={col === "name" ? 200 : 300}
      className="bg-background h-full w-full min-w-0 px-1.5 text-xs outline-none"
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => finish("none", true)}
      onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
        e.stopPropagation();
        if (e.key === "Enter") {
          e.preventDefault();
          finish("down", true);
        } else if (e.key === "Tab") {
          e.preventDefault();
          finish(e.shiftKey ? "left" : "right", true);
        } else if (e.key === "Escape") {
          e.preventDefault();
          finish("none", false);
        }
      }}
    />
  );
}

export function EntryHeader() {
  return (
    <div
      className="grid h-full items-end text-[11px] font-semibold tracking-wide uppercase"
      style={{ gridTemplateColumns: ENTRY_TEMPLATE }}
      data-testid="entry-head"
    >
      {ENTRY_COLS.map((c) => (
        <span key={c} className={cn("truncate px-1.5", c === "name" && "pl-7", c === "duration" && "text-right")}>
          {ENTRY_COL_LABEL[c]}
        </span>
      ))}
    </div>
  );
}

/**
 * The row under the last task: type a name, Tab to the duration and the
 * predecessors, Enter adds the task and leaves the cursor here for the next.
 */
export function EntryNewRow({
  disabled,
  onAdd,
  onPasteRows,
}: {
  disabled: boolean;
  onAdd: (cells: Record<EntryCol, string>) => Promise<boolean>;
  /** Rows copied from Excel or Sheets pasted here become new tasks (from this column). */
  onPasteRows: (raw: string, col: number) => void;
}) {
  const empty: Record<EntryCol, string> = { name: "", duration: "", start: "", finish: "", predecessors: "" };
  const [cells, setCells] = useState(empty);
  const nameRef = useRef<HTMLInputElement>(null);
  const [saving, setSaving] = useState(false);
  async function add() {
    if (!cells.name.trim() || saving) return;
    setSaving(true);
    const ok = await onAdd(cells);
    setSaving(false);
    if (ok) {
      setCells(empty);
      nameRef.current?.focus();
    }
  }
  return (
    <form
      className="bg-background sticky bottom-0 z-30 grid border-t text-xs"
      style={{ gridTemplateColumns: ENTRY_TEMPLATE }}
      data-testid="entry-new-row"
      onSubmit={(e) => {
        e.preventDefault();
        void add();
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {ENTRY_COLS.map((c, i) => (
        <input
          key={c}
          ref={c === "name" ? nameRef : undefined}
          onPaste={(e) => {
            const raw = e.clipboardData.getData("text/plain");
            if (!/[\t\n]/.test(raw.replace(/\r?\n$/, ""))) return;
            e.preventDefault();
            onPasteRows(raw, i);
          }}
          aria-label={`New task: ${ENTRY_COL_LABEL[c].toLowerCase()}`}
          data-testid={`entry-new-${c}`}
          value={cells[c]}
          disabled={disabled || saving}
          placeholder={
            c === "name" ? "Type a new task…" : c === "duration" ? "1d" : c === "predecessors" ? "e.g. 1.2FS+2d" : ""
          }
          className={cn(
            "h-8 min-w-0 border-r px-1.5 outline-none focus:ring-primary focus:ring-2 focus:ring-inset",
            c === "name" && "pl-7",
            c === "duration" && "text-right"
          )}
          onChange={(e) => setCells((prev) => ({ ...prev, [c]: e.target.value }))}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void add();
            } else if (e.key === "Escape") {
              setCells(empty);
            }
          }}
        />
      ))}
      <button type="submit" className="sr-only">
        Add task
      </button>
    </form>
  );
}
