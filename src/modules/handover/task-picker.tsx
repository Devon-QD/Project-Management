"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Link2, X } from "lucide-react";

import { cn } from "@/lib/utils";
import {
  handoverTaskOptionsAction,
  type HandoverTaskOption,
} from "@/modules/handover/actions";

/**
 * Pick one task on the project for a handover note: type to search by name
 * or WBS, arrows and Enter to choose, Escape to close.
 */
export function HandoverTaskPicker({
  projectId,
  value,
  onChange,
  disabled,
}: {
  projectId: string;
  value: HandoverTaskOption | null;
  onChange: (task: HandoverTaskOption | null) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<HandoverTaskOption[] | null>(null);
  const [active, setActive] = useState(0);
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    const timer = setTimeout(() => {
      handoverTaskOptionsAction({ projectId, query })
        .then((rows) => {
          if (!alive) return;
          setOptions(rows);
          setActive(0);
        })
        .catch(() => {
          if (alive) setOptions([]);
        });
    }, 180);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [open, projectId, query]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  const choose = (task: HandoverTaskOption) => {
    onChange(task);
    setOpen(false);
    setQuery("");
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    const list = options ?? [];
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => Math.min(list.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const pick = list[active];
      if (pick) choose(pick);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    }
  };

  if (value) {
    return (
      <span
        data-testid="handover-task-chip"
        className="bg-background/70 inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs"
      >
        <Link2 aria-hidden className="size-3 shrink-0" />
        <span className="min-w-0 truncate">
          {value.wbs ? (
            <span className="text-muted-foreground font-mono">
              {value.wbs}{" "}
            </span>
          ) : null}
          {value.title}
        </span>
        <button
          type="button"
          disabled={disabled}
          onClick={() => onChange(null)}
          aria-label={`Unlink ${value.title}`}
          className="hover:text-foreground text-muted-foreground -mr-0.5 rounded-full p-0.5"
        >
          <X className="size-3" />
        </button>
      </span>
    );
  }

  if (!open) {
    return (
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen(true)}
        data-testid="handover-link-task"
        className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 rounded-md px-1 py-0.5 text-xs font-medium"
      >
        <Link2 aria-hidden className="size-3.5" />
        Link a task
      </button>
    );
  }

  const list = options ?? [];
  const activeId = list[active] ? `${listId}-${list[active]!.id}` : undefined;
  return (
    <div className="relative w-full max-w-sm">
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-expanded
        aria-controls={listId}
        aria-activedescendant={activeId}
        aria-autocomplete="list"
        aria-label="Find a task to link"
        placeholder="Find a task by name or WBS…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={onKey}
        onBlur={(e) => {
          // Clicking an option keeps focus inside the picker.
          if (
            !e.currentTarget.parentElement?.contains(
              e.relatedTarget as Node | null
            )
          ) {
            setOpen(false);
          }
        }}
        className="bg-field focus-visible:ring-ring/50 h-8 w-full rounded-md border px-2.5 text-sm outline-none focus-visible:ring-3"
      />
      <ul
        id={listId}
        role="listbox"
        aria-label="Tasks"
        className="bg-popover text-popover-foreground absolute top-full right-0 left-0 z-30 mt-1 max-h-56 overflow-y-auto rounded-md border p-1 shadow-md"
      >
        {options === null ? (
          <li className="text-muted-foreground px-2 py-1.5 text-xs">
            Loading tasks…
          </li>
        ) : list.length === 0 ? (
          <li className="text-muted-foreground px-2 py-1.5 text-xs">
            No matching tasks.
          </li>
        ) : (
          list.map((t, i) => (
            <li
              key={t.id}
              id={`${listId}-${t.id}`}
              role="option"
              aria-selected={i === active}
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(i)}
              onClick={() => choose(t)}
              className={cn(
                "flex cursor-pointer items-baseline gap-2 rounded px-2 py-1.5 text-sm",
                i === active && "bg-muted"
              )}
            >
              {t.wbs ? (
                <span className="text-muted-foreground shrink-0 font-mono text-xs">
                  {t.wbs}
                </span>
              ) : null}
              <span className="min-w-0 truncate">{t.title}</span>
            </li>
          ))
        )}
      </ul>
    </div>
  );
}
