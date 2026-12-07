"use client";

import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";

import { cn } from "@/lib/utils";
import type { Task } from "@/modules/tasks/store";

export type PickerTask = Pick<Task, "id" | "title"> & {
  wbs_code?: string | null;
};

/** How many matches the list shows; more means "keep typing". */
export const PICKER_MAX_SHOWN = 50;

export function pickerLabel(t: PickerTask): string {
  return `${t.wbs_code ? `${t.wbs_code} · ` : ""}${t.title}`;
}

/** The words of a search, in lower case. */
export function taskQueryWords(query: string): string[] {
  return query.trim().toLowerCase().split(/\s+/).filter(Boolean);
}

/** True when the task's WBS code or name contain every word (any case). */
export function taskHasWords(t: PickerTask, words: readonly string[]): boolean {
  if (!words.length) return true;
  const hay = `${(t.wbs_code ?? "").toLowerCase()} ${t.title.toLowerCase()}`;
  return words.every((w) => hay.includes(w));
}

/**
 * Tasks whose WBS code or name contain every word of `query` (any case),
 * names starting with the query first, then schedule order. At most `max`.
 * An empty query lists the first `max` tasks.
 */
export function matchTasks<T extends PickerTask>(
  tasks: readonly T[],
  query: string,
  max = PICKER_MAX_SHOWN
): { shown: T[]; total: number } {
  const words = taskQueryWords(query);
  if (!words.length) return { shown: tasks.slice(0, max), total: tasks.length };
  const first: T[] = [];
  const rest: T[] = [];
  const head = words.join(" ");
  for (const t of tasks) {
    const title = t.title.toLowerCase();
    if (!taskHasWords(t, words)) continue;
    if (title.startsWith(head) || (t.wbs_code ?? "").toLowerCase().startsWith(head)) first.push(t);
    else rest.push(t);
  }
  const all = first.concat(rest);
  return { shown: all.slice(0, max), total: all.length };
}

/**
 * Type-to-search task picker (1.46.0). Replaces native selects that listed
 * every task in the project: 5,000 options each on Orion, rebuilt on every
 * redraw of the task panel. Only the matches on screen are drawn.
 *
 * `value` is the picked task id ("" = none). `unavailable` returns why a
 * task can't be picked (shown after its name, greyed out), or null.
 */
export function TaskPicker<T extends PickerTask>({
  label,
  tasks,
  value,
  onChange,
  placeholder,
  unavailable,
  disabled,
  noneLabel,
  className,
  testId,
  id,
}: {
  /** The input's id, for a `<label htmlFor>` outside. */
  id?: string;
  label: string;
  tasks: readonly T[];
  value: string;
  onChange: (id: string) => void;
  placeholder?: string;
  unavailable?: (t: T) => string | null;
  disabled?: boolean;
  /** Offer a "none" choice first (e.g. "(top level)"); picking it sends "". */
  noneLabel?: string;
  className?: string;
  testId?: string;
}) {
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const picked = useMemo(
    () => (value ? tasks.find((t) => t.id === value) ?? null : null),
    [tasks, value]
  );
  const { shown, total } = useMemo(
    () => (open ? matchTasks(tasks, query) : { shown: [] as T[], total: 0 }),
    [open, tasks, query]
  );
  const items: ({ none: true } | { none: false; task: T })[] = useMemo(
    () => [
      ...(noneLabel && !query.trim() ? [{ none: true as const }] : []),
      ...shown.map((task) => ({ none: false as const, task })),
    ],
    [noneLabel, query, shown]
  );

  function choose(i: number) {
    const item = items[i];
    if (!item) return;
    if (!item.none && unavailable?.(item.task)) return;
    onChange(item.none ? "" : item.task.id);
    setQuery("");
    setOpen(false);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        setActive(0);
        return;
      }
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((a) => Math.max(0, Math.min(items.length - 1, a + step)));
    } else if (e.key === "Enter") {
      if (open && items.length) {
        e.preventDefault();
        choose(active);
      }
    } else if (e.key === "Escape") {
      if (open) {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        setQuery("");
      }
    }
  }

  const shownValue = open ? query : picked ? pickerLabel(picked) : "";
  const optionId = (i: number) => `${listId}-o${i}`;

  return (
    <div className={cn("relative min-w-0", className)} data-testid={testId}>
      <input
        ref={inputRef}
        id={id}
        type="text"
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && items.length ? optionId(active) : undefined}
        autoComplete="off"
        disabled={disabled}
        placeholder={placeholder ?? (noneLabel && !picked ? noneLabel : "Type to find a task…")}
        value={shownValue}
        onFocus={() => {
          setOpen(true);
          setActive(0);
        }}
        onBlur={() => {
          setOpen(false);
          setQuery("");
        }}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
        className="border-input bg-background h-8 w-full min-w-0 rounded-md border px-2 text-xs"
      />
      {open ? (
        <ul
          id={listId}
          role="listbox"
          aria-label={`${label} matches`}
          className="bg-popover text-popover-foreground absolute inset-x-0 top-full z-50 mt-1 max-h-56 overflow-y-auto rounded-md border p-1 text-xs shadow-md"
          // Keep focus in the input while clicking an option.
          onMouseDown={(e) => e.preventDefault()}
        >
          {items.map((item, i) => {
            const why = item.none ? null : unavailable?.(item.task) ?? null;
            const text = item.none ? noneLabel! : pickerLabel(item.task);
            const selected = item.none ? !value : item.task.id === value;
            return (
              <li
                key={item.none ? "" : item.task.id}
                id={optionId(i)}
                role="option"
                aria-selected={selected}
                aria-disabled={why ? true : undefined}
                data-active={i === active || undefined}
                onMouseEnter={() => setActive(i)}
                onClick={() => choose(i)}
                className={cn(
                  "cursor-pointer truncate rounded px-2 py-1",
                  i === active && "bg-accent text-accent-foreground",
                  why && "text-muted-foreground cursor-not-allowed"
                )}
              >
                {text}
                {why ? ` (${why})` : ""}
              </li>
            );
          })}
          {!items.length ? (
            <li role="presentation" className="text-muted-foreground px-2 py-1">
              No task matches “{query.trim()}”.
            </li>
          ) : total > shown.length ? (
            <li role="presentation" className="text-muted-foreground px-2 py-1">
              {total - shown.length} more — keep typing to narrow the list.
            </li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * TaskPicker for forms read with FormData: the picked id goes in a hidden
 * input named `name` ("" = none). Replaces `<select name=…>` lists of every
 * task (1.47.0).
 */
export function TaskPickerField<T extends PickerTask>({
  name,
  defaultValue = "",
  onChange,
  ...picker
}: {
  name: string;
  defaultValue?: string;
  onChange?: (id: string) => void;
} & Omit<Parameters<typeof TaskPicker<T>>[0], "value" | "onChange">) {
  const [value, setValue] = useState(defaultValue);
  return (
    <>
      <input type="hidden" name={name} value={value} />
      <TaskPicker
        {...picker}
        value={value}
        onChange={(id) => {
          setValue(id);
          onChange?.(id);
        }}
      />
    </>
  );
}
