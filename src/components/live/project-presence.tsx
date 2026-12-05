"use client";

import { useEffect, useRef, useState } from "react";

import {
  liveBrowserId,
  subscribeLive,
} from "@/components/live/live-connection";
import { tabId } from "@/components/live/presence";
import { RoleAvatar } from "@/components/role-avatar";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  PROJECT_PRESENCE_TYPE,
  describeViewer,
  type ProjectViewer,
} from "@/lib/live/presence-types";
import { cn } from "@/lib/utils";

/** A hidden tab stops counting as "viewing" after this long. */
const HIDDEN_GRACE_MS = 30_000;
/** A stream (re)connect right after a join does not need another join. */
const REJOIN_MIN_GAP_MS = 5_000;
const SHOWN = 4;

/**
 * Its own row per tab, apart from the record presence (task drawer…). A
 * window the app opens (the Gantt pop-out) starts with a copy of its
 * opener's sessionStorage, so it adds its own suffix.
 */
function projectTabId(suffix: string) {
  return `${tabId()}-${suffix}`;
}

/**
 * Leaves on unmount wait a moment: a remount for the same project (React's
 * dev double-mount, a quick re-render of the layout) cancels it instead of
 * racing its own join.
 */
const LEAVE_DELAY_MS = 400;
const pendingLeaves = new Map<string, ReturnType<typeof setTimeout>>();

function sendLeave(tab: string, projectId: string) {
  const body = JSON.stringify({
    tabId: tab,
    entityType: PROJECT_PRESENCE_TYPE,
    entityId: projectId,
    leave: true,
  });
  const blob = new Blob([body], { type: "application/json" });
  if (!navigator.sendBeacon?.("/api/presence", blob)) {
    void fetch("/api/presence", {
      method: "POST",
      body,
      headers: { "content-type": "application/json" },
      keepalive: true,
    }).catch(() => {});
  }
}

/**
 * Project presence (1.13.0): say "this tab is on the project, on this tab
 * of it" when it opens, when the tab changes and when it comes back into
 * view; say "left" when it closes, goes elsewhere or stays hidden for 30 s.
 * Who else is here arrives over the shared live stream. No timer polls:
 * the browser's live stream keeps the row fresh on the server.
 */
export function useProjectPresence(
  projectId: string | null,
  view: string | null,
  tabSuffix = "p"
): ProjectViewer[] {
  const [viewers, setViewers] = useState<ProjectViewer[]>([]);
  const viewRef = useRef(view);
  viewRef.current = view;
  const joinedRef = useRef(false);
  const sentViewRef = useRef<string | null>(null);
  const lastJoinRef = useRef(0);
  const joinRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (!projectId) return;
    let alive = true;
    let leaveTimer: ReturnType<typeof setTimeout> | null = null;
    const tab = projectTabId(tabSuffix);
    const cancelLeave = () => {
      if (leaveTimer) clearTimeout(leaveTimer);
      leaveTimer = null;
    };
    const key = `${tab}|${projectId}`;
    const join = async () => {
      if (document.visibilityState !== "visible") return;
      cancelLeave();
      const pending = pendingLeaves.get(key);
      if (pending) {
        clearTimeout(pending);
        pendingLeaves.delete(key);
      }
      joinedRef.current = true;
      sentViewRef.current = viewRef.current;
      lastJoinRef.current = Date.now();
      try {
        const res = await fetch("/api/presence", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            tabId: tab,
            browserId: liveBrowserId(),
            entityType: PROJECT_PRESENCE_TYPE,
            entityId: projectId,
            view: viewRef.current,
          }),
        });
        if (res.ok && alive) {
          const body = (await res.json()) as { viewers?: ProjectViewer[] };
          setViewers(body.viewers ?? []);
        }
      } catch {
        /* offline: the next join or push corrects it */
      }
    };
    const leave = (later = false) => {
      if (!joinedRef.current) return;
      joinedRef.current = false;
      if (!later) {
        sendLeave(tab, projectId);
        return;
      }
      const prev = pendingLeaves.get(key);
      if (prev) clearTimeout(prev);
      pendingLeaves.set(
        key,
        setTimeout(() => {
          pendingLeaves.delete(key);
          sendLeave(tab, projectId);
        }, LEAVE_DELAY_MS)
      );
    };
    joinRef.current = () => void join();
    void join();

    const unsubscribe = subscribeLive((msg) => {
      if (msg.type === "presence" && msg.projectId === projectId) {
        if (joinedRef.current) setViewers(msg.viewers);
      } else if (msg.type === "status" && msg.status === "sse") {
        // The stream came back (restart, new leader tab): our row may have
        // been swept while it was down.
        if (
          joinedRef.current &&
          Date.now() - lastJoinRef.current > REJOIN_MIN_GAP_MS
        ) {
          void join();
        }
      }
    });
    const onVis = () => {
      if (document.visibilityState === "visible") {
        cancelLeave();
        if (!joinedRef.current) void join();
      } else if (joinedRef.current && !leaveTimer) {
        leaveTimer = setTimeout(() => {
          leaveTimer = null;
          leave();
          setViewers([]);
        }, HIDDEN_GRACE_MS);
      }
    };
    const onHide = () => leave();
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pagehide", onHide);
    return () => {
      alive = false;
      unsubscribe();
      cancelLeave();
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pagehide", onHide);
      leave(true);
      joinRef.current = () => {};
      setViewers([]);
    };
  }, [projectId, tabSuffix]);

  // Moved to another tab of the project: one join with the new label.
  useEffect(() => {
    if (joinedRef.current && sentViewRef.current !== view) joinRef.current();
  }, [view]);

  return viewers;
}

function ViewerAvatar({ viewer }: { viewer: ProjectViewer }) {
  const label = describeViewer(viewer);
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            data-testid="presence-avatar"
            data-user={viewer.userId}
            aria-label={label}
            className="pm-presence-avatar focus-visible:ring-ring relative inline-flex rounded-md outline-none focus-visible:ring-2"
          />
        }
      >
        <RoleAvatar name={viewer.name} role={viewer.role} size="xs" />
        <span aria-hidden className="pm-presence-dot" />
      </TooltipTrigger>
      <TooltipContent side="bottom" className="flex-col items-start gap-0.5">
        <span className="font-semibold">{viewer.name}</span>
        <span className="opacity-80">
          {viewer.views.length
            ? `Viewing ${viewer.views.join(", ")}`
            : "Viewing this project"}
        </span>
      </TooltipContent>
    </Tooltip>
  );
}

/** Avatars of the others on this project, each with a soft emerald dot. */
export function ProjectPresenceAvatars({
  viewers,
  className,
}: {
  viewers: ProjectViewer[];
  className?: string;
}) {
  if (!viewers.length) return null;
  const shown = viewers.slice(0, SHOWN);
  const rest = viewers.slice(SHOWN);
  const summary =
    viewers.length === 1
      ? `${viewers[0]!.name} is also here`
      : `${viewers.length} others are here`;
  return (
    <div
      data-testid="project-presence"
      role="group"
      aria-label={summary}
      className={cn("flex items-center gap-1.5", className)}
    >
      <ul className="flex items-center -space-x-1">
        {shown.map((v) => (
          <li key={v.userId} className="flex">
            <ViewerAvatar viewer={v} />
          </li>
        ))}
        {rest.length ? (
          <li className="flex">
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    aria-label={rest.map(describeViewer).join(". ")}
                    className="pm-presence-avatar bg-muted text-muted-foreground focus-visible:ring-ring relative inline-flex size-6 items-center justify-center rounded-md text-[10px] font-semibold ring-1 ring-black/10 outline-none ring-inset focus-visible:ring-2 dark:ring-white/15"
                  />
                }
              >
                +{rest.length}
              </TooltipTrigger>
              <TooltipContent
                side="bottom"
                className="flex-col items-start gap-0.5"
              >
                {rest.map((v) => (
                  <span key={v.userId}>{describeViewer(v)}</span>
                ))}
              </TooltipContent>
            </Tooltip>
          </li>
        ) : null}
      </ul>
      <span className="text-muted-foreground hidden text-xs lg:inline">
        {viewers.length === 1 ? "also here" : "here now"}
      </span>
    </div>
  );
}

/** Drop-in: join this project's presence and show the others. */
export function ProjectPresence({
  projectId,
  view,
  className,
}: {
  projectId: string;
  view: string | null;
  className?: string;
}) {
  const viewers = useProjectPresence(projectId, view);
  return <ProjectPresenceAvatars viewers={viewers} className={className} />;
}

/**
 * The Gantt pop-out has no project header: it shows no avatars, but the
 * person watching it still counts as on the project for everyone else.
 */
export function ProjectPresenceBeacon({
  projectId,
  view,
}: {
  projectId: string;
  view: string;
}) {
  useProjectPresence(projectId, view, "g");
  return null;
}
