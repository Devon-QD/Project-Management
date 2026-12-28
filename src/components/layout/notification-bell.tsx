"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { AtSign, Bell } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";

import { subscribeLive } from "@/components/live/live-connection";
import { LIVE_EVENT_NAME } from "@/components/live/use-live-refresh";
import { MentionText } from "@/components/mentions/mention-text";
import { useMentionDirectory } from "@/components/mentions/mention-directory";
import { RoleAvatar } from "@/components/role-avatar";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { markAllNotificationsReadAction } from "@/modules/notifications/actions";
import type { FeedItem } from "@/modules/notifications/feed";
import { openNotification } from "@/modules/notifications/open-notification";

/**
 * The live stream pushes a "talk" message the moment a notification for me
 * is saved, on any worker (1.20.0); this poll is only for when it drops.
 */
const FALLBACK_POLL_MS = 60_000;
const MAX_TOASTS = 3;
const TOAST_EVENTS = new Set([
  "mention.created",
  "member.added",
  "member.removed",
  // Needs my input (1.12.0)
  "input_request.created",
  "input_request.answered",
  "input_request.cancelled",
  "mention.replied",
  "ball_in_court.replied",
  // Task change notices (1.54.0): someone on the team changed a task.
  "task.flagged",
  "task.back_on_track",
  "task.completed",
  "task.changes_summary",
]);

/** Invisible hit target covering the toast; close X sits above it (z-index 1). */
function NotificationToastHit({ onOpen }: { onOpen: () => void }) {
  return (
    <button
      type="button"
      data-testid="notification-toast-open"
      aria-label="Open notification"
      className="absolute inset-0 z-0 cursor-pointer appearance-none border-0 bg-transparent p-0 shadow-none"
      onClick={onOpen}
    />
  );
}

function relativeTime(iso: string) {
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return new Date(iso).toLocaleDateString("en-TT", {
    timeZone: "America/Port_of_Spain",
    day: "numeric",
    month: "short",
  });
}

export function NotificationBell({ controlClass }: { controlClass: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const { viewerId } = useMentionDirectory();
  const [items, setItems] = useState<FeedItem[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = useState<React.CSSProperties | null>(
    null
  );
  const buttonRef = useRef<HTMLButtonElement>(null);
  /** Locally opened as read; keep badge correct until feed confirms. */
  const pendingReadIds = useRef(new Set<string>());
  const panelId = "notifications-panel";
  const storageKey = `pm-tu:mention-toasted:${viewerId ?? "anon"}`;

  const openItem = useCallback(
    (item: FeedItem) => {
      setOpen(false);
      if (!item.read_at) {
        pendingReadIds.current.add(item.id);
        setItems((list) =>
          list.map((n) =>
            n.id === item.id ? { ...n, read_at: new Date().toISOString() } : n
          )
        );
        setUnread((u) => Math.max(0, u - 1));
      }
      void openNotification({
        id: item.id,
        href: item.href,
        event_key: item.event_key,
        project_id: item.project_id,
        entity_type: item.entity_type,
        entity_id: item.entity_id,
        parent_id: item.parent_id,
        readAt: item.read_at,
        pathname,
        router,
      });
    },
    [pathname, router]
  );

  /** Newest fetch wins: a slow older response must not undo a newer one. */
  const pollSeq = useRef(0);

  const poll = useCallback(async () => {
    const seq = ++pollSeq.current;
    let data: { items: FeedItem[]; unread: number };
    try {
      const res = await fetch("/api/notifications?limit=20", {
        cache: "no-store",
      });
      if (!res.ok) return;
      data = await res.json();
    } catch {
      return;
    }
    if (seq !== pollSeq.current) return;
    const pending = pendingReadIds.current;
    let unconfirmed = 0;
    for (const id of [...pending]) {
      const row = data.items.find((n) => n.id === id);
      if (row?.read_at) {
        pending.delete(id);
      } else {
        unconfirmed += 1;
      }
    }
    const merged = data.items.map((n) =>
      pending.has(n.id) && !n.read_at
        ? { ...n, read_at: n.read_at ?? new Date().toISOString() }
        : n
    );
    setItems(merged);
    setUnread(Math.max(0, data.unread - unconfirmed));

    // First visit on this browser: only surface the last day's backlog.
    const since =
      localStorage.getItem(storageKey) ??
      new Date(Date.now() - 86_400_000).toISOString();
    const fresh = data.items
      .filter(
        (n) =>
          !n.read_at &&
          n.created_at > since &&
          n.channels.includes("toast") &&
          (n.kind === "mention" || TOAST_EVENTS.has(n.event_key))
      )
      .slice(0, MAX_TOASTS);
    const newest = data.items[0]?.created_at;
    if (newest && newest > since) localStorage.setItem(storageKey, newest);
    for (const n of fresh.reverse()) {
      const title =
        n.actor && n.title.startsWith(n.actor.name) ? (
          <span className="font-normal">
            <strong className="font-semibold">{n.actor.name}</strong>
            {n.title.slice(n.actor.name.length)}
          </span>
        ) : (
          n.title
        );
      toast(title, {
        id: n.id,
        testId: "notification-toast",
        icon:
          n.kind === "mention" ? (
            <AtSign className="text-primary size-4" />
          ) : (
            <Bell className="size-4" />
          ),
        description: <MentionText text={n.body} className="line-clamp-2" />,
        duration: 12_000,
        className: n.href ? "mention-toast mention-toast-open" : "mention-toast",
        action: n.href ? (
          <NotificationToastHit onOpen={() => openItem(n)} />
        ) : undefined,
      });
    }
  }, [storageKey, openItem]);

  useEffect(() => {
    void poll();
    let fallback: ReturnType<typeof setInterval> | null = null;

    const startFallback = () => {
      if (fallback) return;
      fallback = setInterval(() => {
        if (document.visibilityState === "visible") void poll();
      }, FALLBACK_POLL_MS);
    };

    const stopFallback = () => {
      if (fallback) {
        clearInterval(fallback);
        fallback = null;
      }
    };

    // Shared per-browser live stream (no second EventSource per tab).
    const unsubscribeLive = subscribeLive((msg) => {
      if (
        msg.type === "notify" ||
        msg.type === "resync" ||
        (msg.type === "talk" && msg.talk.forMe)
      ) {
        // Hidden tabs catch up when they are shown (visibilitychange below).
        if (document.visibilityState === "visible") void poll();
      } else if (msg.type === "status") {
        if (msg.status === "sse") stopFallback();
        else startFallback();
      }
    });

    const onFocus = () => void poll();
    const onVis = () => {
      if (document.visibilityState === "visible") void poll();
    };
    const onLive = () => {
      if (document.visibilityState === "visible") void poll();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener(LIVE_EVENT_NAME, onLive);
    return () => {
      unsubscribeLive();
      stopFallback();
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener(LIVE_EVENT_NAME, onLive);
    };
  }, [poll]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!rootRef.current?.contains(t) && !panelRef.current?.contains(t)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <Button
        ref={buttonRef}
        type="button"
        variant="ghost"
        size="icon"
        className={cn(controlClass, "relative")}
        aria-label={
          unread ? `Notifications, ${unread} unread` : "Notifications"
        }
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => {
          const r = buttonRef.current?.getBoundingClientRect();
          if (r)
            setAnchor(
              // At the foot of the sidebar the panel opens up and to the right.
              r.left < window.innerWidth / 2
                ? { left: r.right + 12, bottom: window.innerHeight - r.bottom }
                : { top: r.bottom + 8, right: window.innerWidth - r.right }
            );
          setOpen((o) => !o);
          if (!open) void poll();
        }}
      >
        <Bell className="size-5" />
        {unread > 0 ? (
          <span
            data-testid="notification-badge"
            className="bg-primary text-primary-foreground absolute -top-0.5 -right-0.5 inline-flex h-4 min-w-4 items-center justify-center px-1 text-xs leading-none font-semibold tabular-nums"
          >
            {unread > 99 ? "99+" : unread}
          </span>
        ) : null}
      </Button>

      {open && anchor
        ? createPortal(
            <div
              ref={panelRef}
              id={panelId}
              style={anchor}
              role="dialog"
              aria-label="Notifications"
              className="bg-popover text-popover-foreground border-border panel-float fixed z-50 flex w-[min(24rem,calc(100vw-1.5rem))] flex-col border"
            >
              <div className="border-border flex items-center justify-between gap-2 border-b px-3 py-2">
                <span className="text-sm font-semibold">
                  Notifications{unread ? ` · ${unread} unread` : ""}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 rounded-md text-xs"
                  disabled={unread === 0}
                  onClick={async () => {
                    pendingReadIds.current.clear();
                    await markAllNotificationsReadAction();
                    const now = new Date().toISOString();
                    setItems((list) =>
                      list.map((n) => ({ ...n, read_at: n.read_at ?? now }))
                    );
                    setUnread(0);
                  }}
                >
                  Mark all read
                </Button>
              </div>
              <ul className="max-h-[min(28rem,70vh)] divide-y overflow-y-auto">
                {items.length === 0 ? (
                  <li className="text-muted-foreground px-3 py-6 text-center text-sm">
                    You’re all caught up.
                  </li>
                ) : null}
                {items.map((n) => (
                  <li key={n.id}>
                    <button
                      type="button"
                      data-testid="notification-bell-item"
                      data-read={n.read_at ? "1" : "0"}
                      onClick={() => openItem(n)}
                      className={cn(
                        "hover:bg-muted/60 focus-visible:bg-muted/60 flex w-full items-start gap-2.5 px-3 py-2.5 text-left outline-none",
                        !n.read_at && "bg-primary/[0.06]"
                      )}
                    >
                      {n.actor ? (
                        <RoleAvatar
                          name={n.actor.name}
                          role={n.actor.role}
                          size="sm"
                        />
                      ) : (
                        <span className="bg-muted text-muted-foreground inline-flex size-7 shrink-0 items-center justify-center rounded-md">
                          <Bell className="size-3.5" />
                        </span>
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm leading-snug font-medium">
                          {n.title}
                        </span>
                        {n.body ? (
                          <MentionText
                            text={n.body}
                            className="text-muted-foreground mt-0.5 line-clamp-2 block text-xs"
                          />
                        ) : null}
                        <span className="text-muted-foreground mt-1 block text-xs">
                          {relativeTime(n.created_at)}
                        </span>
                      </span>
                      {!n.read_at ? (
                        <span
                          className="bg-primary mt-1.5 size-2 shrink-0"
                          aria-label="Unread"
                        />
                      ) : null}
                    </button>
                  </li>
                ))}
              </ul>
              <div className="border-border border-t px-3 py-2 text-right">
                <Link
                  href="/inbox"
                  className="text-primary text-xs font-medium hover:underline"
                  onClick={() => setOpen(false)}
                >
                  View all in Inbox
                </Link>
              </div>
            </div>,
            document.body
          )
        : null}
    </div>
  );
}
