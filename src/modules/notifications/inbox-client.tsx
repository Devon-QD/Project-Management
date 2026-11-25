"use client";

import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import {
  markAllNotificationsReadAction,
  markNotificationReadAction,
} from "@/modules/notifications/actions";
import type { AppNotification } from "@/modules/notifications/store";

type Props = {
  initial: AppNotification[];
  initialUnread: number;
};

export function InboxClient({ initial, initialUnread }: Props) {
  const [items, setItems] = useState(initial);
  const [unread, setUnread] = useState(initialUnread);
  const [pending, start] = useTransition();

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
            <li key={n.id} className="flex items-start justify-between gap-3 p-4">
              <div>
                <div className="font-medium">{n.title}</div>
                <div className="text-muted-foreground text-sm">{n.body}</div>
                <div className="text-muted-foreground mt-1 text-xs">
                  {new Date(n.created_at).toLocaleString("en-TT", {
                    timeZone: "America/Port_of_Spain",
                  })}{" "}
                  · {n.channels.join(", ")}
                </div>
              </div>
              {!n.read_at ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={pending}
                  onClick={() =>
                    start(async () => {
                      const res = await markNotificationReadAction(n.id);
                      setItems((list) =>
                        list.map((x) =>
                          x.id === n.id
                            ? { ...x, read_at: new Date().toISOString() }
                            : x
                        )
                      );
                      setUnread(res.unread);
                    })
                  }
                >
                  Mark read
                </Button>
              ) : null}
            </li>
          ))
        )}
      </ul>
    </div>
  );
}
