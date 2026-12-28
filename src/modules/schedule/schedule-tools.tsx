"use client";

import { SlidersHorizontal } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

/**
 * The schedule's Tools menu (1.56.0): what is used now and then, off the
 * toolbar. The import bar belongs to the page, not to the chart, so it finds
 * the open menu through this store and draws its commands inside it.
 */
let slot: HTMLElement | null = null;
const listeners = new Set<() => void>();

function setSlot(el: HTMLElement | null) {
  slot = el;
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function ScheduleToolsPortal({ children }: { children: React.ReactNode }) {
  const el = useSyncExternalStore(
    subscribe,
    () => slot,
    () => null
  );
  return el ? createPortal(children, el) : null;
}

export function ToolGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex min-w-0 flex-col">
      <p className="text-muted-foreground px-3 pb-1 text-xs">{label}</p>
      {children}
    </div>
  );
}

type ToolItemProps = Omit<React.ComponentProps<"button">, "title" | "children"> & {
  label: string;
  hint: string;
  extra?: React.ReactNode;
};

export function ToolItem({ label, hint, extra, className, ...props }: ToolItemProps) {
  return (
    <button
      type="button"
      className={cn(
        "hover:bg-muted focus-visible:ring-ring/50 aria-pressed:bg-muted rounded-lg px-3 py-2 text-left outline-none focus-visible:ring-3 disabled:pointer-events-none disabled:opacity-50",
        className
      )}
      {...props}
    >
      <span className="flex items-center gap-2 text-sm font-medium">
        {label}
        {extra}
      </span>
      <span className="text-muted-foreground block text-xs">{hint}</span>
    </button>
  );
}

export function ScheduleToolsMenu({
  improve,
  children,
}: {
  /** The chart's own commands. */
  improve: React.ReactNode;
  /** More commands for the second column; the import bar's come first. */
  children?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState<HTMLElement | null>(null);

  // Native, so commands drawn in from the import bar close the menu too.
  useEffect(() => {
    if (!body) return;
    const onClick = (e: MouseEvent) => {
      if ((e.target as HTMLElement).closest("button")) setOpen(false);
    };
    body.addEventListener("click", onClick);
    return () => body.removeEventListener("click", onClick);
  }, [body]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={<Button type="button" size="sm" variant="outline" data-testid="gantt-tools" />}
      >
        <SlidersHorizontal className="size-3.5" aria-hidden />
        Tools
      </PopoverTrigger>
      <PopoverContent keepMounted className="w-[30rem] p-2 pt-3" data-testid="gantt-tools-menu">
        <div ref={setBody} className="grid gap-x-2 gap-y-3 sm:grid-cols-2">
          <ToolGroup label="Improve the plan">{improve}</ToolGroup>
          <ToolGroup label="Bring in and send out">
            <div ref={setSlot} className="contents" />
            {children}
          </ToolGroup>
        </div>
      </PopoverContent>
    </Popover>
  );
}
