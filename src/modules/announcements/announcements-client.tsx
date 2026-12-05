"use client";

import { useState, useTransition } from "react";

import { MentionText } from "@/components/mentions/mention-text";
import { MentionTextarea } from "@/components/mentions/mention-textarea";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { createAnnouncementAction } from "@/modules/announcements/actions";
import type { Announcement } from "@/modules/announcements/store";

export function AnnouncementsClient({
  initial,
  canManage,
  sendDigest,
}: {
  initial: Announcement[];
  canManage: boolean;
  sendDigest: () => Promise<{ ok: boolean; count?: number }>;
}) {
  const [items, setItems] = useState(initial);
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const res = await sendDigest();
              setMsg(`Digest queued to ${res.count ?? 0} recipients.`);
            })
          }
        >
          Send procurement digest
        </Button>
        {msg ? <p className="text-muted-foreground text-sm">{msg}</p> : null}
      </div>

      {canManage ? (
        <form
          className="grid max-w-lg gap-2 rounded-none border p-4"
          action={(fd) =>
            start(async () => {
              const res = await createAnnouncementAction(fd);
              if (res.ok) setItems((list) => [res.row, ...list]);
            })
          }
        >
          <Input name="title" placeholder="Title" required />
          <MentionTextarea
            name="body"
            rows={3}
            aria-label="Body"
            placeholder="Body — type @ to mention someone"
            required
          />
          <select
            name="severity"
            className="border-input bg-background h-9 rounded-none border px-3 text-sm"
            defaultValue="info"
          >
            <option value="info">Info</option>
            <option value="warning">Warning</option>
            <option value="critical">Critical</option>
          </select>
          <Button type="submit" disabled={pending}>
            Post announcement
          </Button>
        </form>
      ) : null}

      <ul className="divide-y rounded-none border">
        {items.map((a) => (
          <li key={a.id} id={`announcement-${a.id}`} className="p-4 text-sm">
            <div className="font-medium">
              {a.severity !== "info" ? `${a.severity.toUpperCase()} · ` : ""}
              {a.title}
            </div>
            <p className="text-muted-foreground mt-1">
              <MentionText text={a.body} />
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}
