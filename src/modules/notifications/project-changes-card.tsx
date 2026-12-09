"use client";

import { useCallback, useEffect, useId, useRef, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { AlertTriangle, CalendarClock, CheckCircle2, ChevronDown, History, TrendingUp, Undo2 } from "lucide-react";

import { subscribeLive } from "@/components/live/live-connection";
import { LIVE_EVENT_NAME } from "@/components/live/use-live-refresh";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { setChangedTaskIds } from "@/modules/notifications/changed-tasks-store";
import { openNotification } from "@/modules/notifications/open-notification";
import {
  markProjectChangesSeenAction,
  projectChangesAction,
  type ProjectChangeItem,
} from "@/modules/notifications/project-changes";


const ICON: Record<string, typeof History> = {
  "task.flagged": AlertTriangle,
  "task.back_on_track": Undo2,
  "task.completed": CheckCircle2,
  "task.progress": TrendingUp,
  "task.dates_moved": CalendarClock,
};

function counts(items: ProjectChangeItem[]) {
  const c = { flagged: 0, back: 0, done: 0, progress: 0, dates: 0, other: 0 };
  for (const n of items) {
    if (n.event_key === "task.flagged") c.flagged += 1;
    else if (n.event_key === "task.back_on_track") c.back += 1;
    else if (n.event_key === "task.completed") c.done += 1;
    else if (n.event_key === "task.progress") c.progress += 1;
    else if (n.event_key === "task.dates_moved") c.dates += 1;
    else c.other += 1;
  }
  return c;
}

function ago(iso: string) {
  const mins = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const h = Math.round(mins / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

/**
 * Since your last visit (1.54.0): what other team members changed on this
 * project's tasks that you have not seen yet. Hidden when there is nothing.
 */
export function ProjectChangesCard({ projectId }: { projectId: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const bodyId = useId();
  const [items, setItems] = useState<ProjectChangeItem[]>([]);
  const [total, setTotal] = useState(0);
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const res = await projectChangesAction(projectId);
      if (mine !== seq.current) return;
      setItems(res.items);
      setTotal(res.total);
      setChangedTaskIds(res.taskIds);
    } catch {
      /* offline: keep what we have */
    }
  }, [projectId]);

  useEffect(() => {
    void load();
    // Leaving the project: rows elsewhere must not keep this project's dots.
    const clear = () => setChangedTaskIds([]);
    const unsubscribe = subscribeLive((msg) => {
      if (msg.type === "notify" || msg.type === "resync" || (msg.type === "talk" && msg.talk.forMe)) {
        if (document.visibilityState === "visible") void load();
      }
    });
    const onVis = () => {
      if (document.visibilityState === "visible") void load();
    };
    window.addEventListener(LIVE_EVENT_NAME, onVis);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      unsubscribe();
      window.removeEventListener(LIVE_EVENT_NAME, onVis);
      document.removeEventListener("visibilitychange", onVis);
      clear();
    };
  }, [load]);

  if (!total) return null;
  const c = counts(items);
  const parts = [
    c.flagged ? { key: "flagged", text: `${c.flagged} flagged`, tone: "text-[var(--status-at-risk)]" } : null,
    c.back ? { key: "back", text: `${c.back} back on track`, tone: "" } : null,
    c.done ? { key: "done", text: `${c.done} completed`, tone: "" } : null,
    c.progress ? { key: "progress", text: `${c.progress} progress`, tone: "" } : null,
    c.dates ? { key: "dates", text: `${c.dates} moved`, tone: "" } : null,
    c.other ? { key: "other", text: `${c.other} bulk ${c.other === 1 ? "change" : "changes"}`, tone: "" } : null,
  ].filter(Boolean) as { key: string; text: string; tone: string }[];

  const markAll = () =>
    start(async () => {
      await markProjectChangesSeenAction(projectId);
      setItems([]);
      setTotal(0);
      setChangedTaskIds([]);
    });

  return (
    <section
      data-testid="project-changes-card"
      aria-label="Changes since your last visit"
      data-collapsed={open ? "false" : "true"}
      className="pm-handover mb-3 rounded-[10px]"
    >
      <div className="flex items-center gap-1 py-1 pr-1.5 pl-1">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-controls={bodyId}
          data-testid="project-changes-toggle"
          className="focus-visible:ring-ring/50 flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left outline-none focus-visible:ring-3"
        >
          <History aria-hidden className="text-primary size-4 shrink-0" />
          <span className="shrink-0 text-sm font-semibold">Since your last visit</span>
          <span className="text-muted-foreground min-w-0 truncate text-xs" data-testid="project-changes-summary">
            {parts.map((p, i) => (
              <span key={p.key} className={cn(p.tone && "font-medium", p.tone)}>
                {i ? " · " : ""}
                {p.text}
              </span>
            ))}
            {total > items.length ? ` · ${total - items.length} more` : ""}
          </span>
          <ChevronDown
            aria-hidden
            className={cn("text-muted-foreground ml-auto size-4 shrink-0 transition-transform", open && "rotate-180")}
          />
        </button>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={markAll}
          disabled={pending}
          data-testid="project-changes-seen"
          className="shrink-0"
        >
          Mark all seen
        </Button>
      </div>
      {open ? (
        <ul id={bodyId} className="grid gap-0.5 px-3 pb-2" data-testid="project-changes-list">
          {items.map((n) => {
            const Icon = ICON[n.event_key] ?? History;
            return (
              <li key={n.id}>
                <button
                  type="button"
                  className="hover:bg-foreground/5 focus-visible:ring-ring/50 flex w-full items-start gap-2 rounded-md px-1.5 py-1 text-left outline-none focus-visible:ring-2"
                  onClick={() => {
                    setItems((list) => list.filter((x) => x.id !== n.id));
                    setTotal((t) => Math.max(0, t - 1));
                    void openNotification({ ...n, readAt: null, pathname, router }).then(() => load());
                  }}
                >
                  <Icon
                    aria-hidden
                    className={cn(
                      "mt-0.5 size-3.5 shrink-0",
                      n.event_key === "task.flagged" ? "text-[var(--status-at-risk)]" : "text-muted-foreground"
                    )}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">{n.title}</span>
                    <span className="text-muted-foreground block truncate text-xs">
                      {n.body}
                      {n.body ? " · " : ""}
                      {ago(n.created_at)}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
