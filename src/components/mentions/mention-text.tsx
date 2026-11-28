"use client";

import { Fragment } from "react";

import { useMentionDirectory } from "@/components/mentions/mention-directory";
import { splitMentionSegments } from "@/lib/mentions/tokens";
import { cn } from "@/lib/utils";

/** Renders stored text with `@[Name](id)` tokens as chips showing the live name. */
export function MentionText({
  text,
  className,
}: {
  text: string | null | undefined;
  className?: string;
}) {
  const { byId, viewerId } = useMentionDirectory();
  if (!text) return null;
  const segments = splitMentionSegments(text);
  return (
    <span className={cn("break-words whitespace-pre-wrap", className)}>
      {segments.map((seg, i) => {
        if (seg.type === "text") return <Fragment key={i}>{seg.text}</Fragment>;
        const user = byId.get(seg.userId);
        const name = user?.name ?? seg.name;
        return (
          <span
            key={i}
            className="mention-chip"
            data-self={seg.userId === viewerId ? "" : undefined}
            data-inactive={user && !user.active ? "" : undefined}
            title={user?.email}
          >
            @{name}
          </span>
        );
      })}
    </span>
  );
}
