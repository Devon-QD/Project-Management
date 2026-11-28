"use client";

import { useLiveRefresh } from "@/components/live/use-live-refresh";

export function LiveRefresh({
  projectId,
}: {
  projectId?: string | null;
  actorId?: string | null;
}) {
  useLiveRefresh({ projectId });
  return (
    <span
      hidden
      data-testid="live-refresh"
      data-live-refresh="1"
      aria-hidden
    />
  );
}
