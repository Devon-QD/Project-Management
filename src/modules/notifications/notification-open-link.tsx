"use client";

import { usePathname, useRouter } from "next/navigation";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";
import { resolveNotificationHref } from "@/modules/notifications/notification-href";
import { openNotification } from "@/modules/notifications/open-notification";

/** Click marks the notice read immediately, then opens the source. */
export function NotificationOpenLink({
  id,
  href,
  event_key,
  project_id,
  entity_type,
  entity_id,
  parent_id,
  readAt,
  className,
  children,
  testId,
}: {
  id: string;
  href?: string | null;
  event_key?: string | null;
  project_id?: string | null;
  entity_type?: string | null;
  entity_id?: string | null;
  parent_id?: string | null;
  readAt?: string | null;
  className?: string;
  children: ReactNode;
  testId?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const target =
    resolveNotificationHref({
      event_key,
      href,
      project_id,
      entity_type,
      entity_id,
      parent_id,
    }) || "/inbox";
  return (
    <a
      href={target}
      data-testid={testId ?? "notification-open"}
      className={cn("font-medium hover:underline", className)}
      onClick={(e) => {
        e.preventDefault();
        void openNotification({
          id,
          href: target,
          event_key,
          project_id,
          entity_type,
          entity_id,
          parent_id,
          readAt: readAt ?? null,
          pathname,
          router,
        });
      }}
    >
      {children}
    </a>
  );
}
