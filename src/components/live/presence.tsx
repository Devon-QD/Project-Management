"use client";

import { useEffect, useRef, useState } from "react";

import { RoleAvatar } from "@/components/role-avatar";
import { cn } from "@/lib/utils";

type Viewer = { userId: string; name: string; role: string | null; editing: boolean };

const HEARTBEAT_MS = 15_000;

/** One id per browser tab (sessionStorage survives reloads, not new tabs). */
export function tabId() {
  try {
    const k = "pm-tu:presence-tab";
    let id = sessionStorage.getItem(k);
    if (!id) {
      id = crypto.randomUUID();
      sessionStorage.setItem(k, id);
    }
    return id;
  } catch {
    return "tab-" + Math.random().toString(36).slice(2, 12);
  }
}

/**
 * Heartbeat "I'm on this record" every 15 s while the tab is visible and
 * return everyone else on it. `editing` flips immediately (no wait for the
 * next beat) so others see "editing" as soon as a form is dirty.
 */
export function usePresence(entityType: string, entityId: string | null, editing = false) {
  const [viewers, setViewers] = useState<Viewer[]>([]);
  const editingRef = useRef(editing);
  editingRef.current = editing;
  const beatRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (!entityId) return;
    const tab = tabId();
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const send = async (leave = false) => {
      if (!leave && document.visibilityState !== "visible") return;
      const body = JSON.stringify({ tabId: tab, entityType, entityId, editing: editingRef.current, leave });
      if (leave) {
        navigator.sendBeacon?.("/api/presence", new Blob([body], { type: "application/json" }));
        return;
      }
      try {
        const res = await fetch("/api/presence", { method: "POST", body, headers: { "content-type": "application/json" }, keepalive: true });
        if (res.ok && !stopped) setViewers(((await res.json()) as { viewers: Viewer[] }).viewers ?? []);
      } catch {
        /* offline: keep last list */
      }
    };
    const loop = () => {
      void send();
      timer = setTimeout(loop, HEARTBEAT_MS);
    };
    beatRef.current = () => void send();
    loop();
    const onVis = () => {
      if (document.visibilityState === "visible") void send();
    };
    const onHide = () => void send(true);
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pagehide", onHide);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pagehide", onHide);
      void send(true);
      setViewers([]);
    };
  }, [entityType, entityId]);

  useEffect(() => {
    beatRef.current();
  }, [editing]);

  return viewers;
}

export function PresenceAvatars({ viewers, className }: { viewers: Viewer[]; className?: string }) {
  if (!viewers.length) return null;
  const editors = viewers.filter((v) => v.editing);
  const label = editors.length
    ? `${editors.map((v) => v.name).join(", ")} ${editors.length === 1 ? "is" : "are"} editing`
    : `${viewers.map((v) => v.name).join(", ")} also viewing`;
  return (
    <div className={cn("flex items-center gap-1.5 text-xs", className)} data-testid="presence" title={label}>
      <span className="flex -space-x-1.5">
        {viewers.slice(0, 4).map((v) => (
          <span key={v.userId} className={cn("rounded-md", v.editing && "ring-2 ring-amber-500")}>
            <RoleAvatar name={v.name} role={v.role} size="xs" />
          </span>
        ))}
      </span>
      <span className={editors.length ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground"}>{label}</span>
    </div>
  );
}

/** Drop-in for server pages: heartbeat + avatars for one record. */
export function RecordPresence({
  entityType,
  entityId,
  className,
}: {
  entityType: string;
  entityId: string;
  className?: string;
}) {
  const viewers = usePresence(entityType, entityId);
  return <PresenceAvatars viewers={viewers} className={className} />;
}
