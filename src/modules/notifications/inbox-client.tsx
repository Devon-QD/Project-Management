"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { MentionText } from "@/components/mentions/mention-text";
import { RoleAvatar } from "@/components/role-avatar";
import { Button } from "@/components/ui/button";
import {
  markAllNotificationsReadAction,
  markNotificationReadAction,
} from "@/modules/notifications/actions";
import type { FeedItem } from "@/modules/notifications/feed";
import { openNotification } from "@/modules/notifications/open-notification";

type Props = {
  initial: FeedItem[];
  initialUnread: number;
};

export function InboxClient({ initial, initialUnread }: Props) {
  const router = useRouter();
  const [items, setItems] = useState(initial);
  const [unread, setUnread] = useState(initialUnread);
  const [pending, start] = useTransition();

  function markLocal(id: string) {
    setItems((list) =>
      list.map((x) =>
        x.id === id
          ? { ...x, read_at: x.read_at ?? new Date().toISOString() }
          : x
      )
    );
  }

  function openAndRead(n: FeedItem) {
    if (!n.read_at) {
      markLocal(n.id);
      setUnread((u) => Math.max(0, u - 1));
    }
    void openNotification({
      id: n.id,
      href: n.href ?? "/inbox",
      event_key: n.event_key,
      project_id: n.project_id,
      entity_type: n.entity_type,
      entity_id: n.entity_id,
      parent_id: n.parent_id,
      readAt: n.read_at,
      router,
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <span className="bg-primary text-primary-foreground inline-flex min-w-6 justify-center rounded-md px-2 py-0.5 text-xs font-semibold">
          {unread}
        </span>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={pending || unread === 0}
          onClick={() =>
            start(async () => {
              await markAllNotificationsReadAction();
              setItems((list) =>
                list.map((n) => ({
                  ...n,
                  read_at: n.read_at ?? new Date().toISOString(),
                }))
              );
              setUnread(0);
            })
          }
        >
          Mark all read
        </Button>
      </div>
      <ul className="divide-y rounded-md border">
        {items.length === 0 ? (
          <li className="text-muted-foreground p-4 text-sm">Inbox empty.</li>
        ) : (
          items.map((n) => (
            <li
              key={n.id}
              data-testid="inbox-item"
              data-read={n.read_at ? "1" : "0"}
              className={
                n.read_at
                  ? "flex items-start justify-between gap-3 p-4"
                  : "bg-primary/[0.05] flex items-start justify-between gap-3 p-4"
              }
            >
              <button
                type="button"
                className="flex min-w-0 flex-1 gap-3 text-left"
                onClick={() => openAndRead(n)}
              >
                {n.actor ? (
                  <RoleAvatar
                    name={n.actor.name}
                    role={n.actor.role}
                    size="sm"
                  />
                ) : null}
                <div className="min-w-0">
                  <div className="font-medium">{n.title}</div>
                  <div className="text-muted-foreground text-sm">
                    <MentionText text={n.body} />
                  </div>
                  <div className="text-muted-foreground mt-1 text-xs">
                    {new Date(n.created_at).toLocaleString("en-TT", {
                      timeZone: "America/Port_of_Spain",
                    })}{" "}
                    · {n.channels.join(", ")}
                  </div>
                </div>
              </button>
              <div className="flex shrink-0 gap-1">
                {n.href ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    data-testid="inbox-open"
                    onClick={() => openAndRead(n)}
                  >
                    Open
                  </Button>
                ) : null}
                {!n.read_at ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={pending}
                    onClick={() =>
                      start(async () => {
                        const res = await markNotificationReadAction(n.id);
                        markLocal(n.id);
                        setUnread(res.unread);
                      })
                    }
                  >
                    Mark read
                  </Button>
                ) : null}
              </div>
            </li>
          ))
        )}
      </ul>
    </div>
  );
}
