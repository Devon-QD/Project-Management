import type { LiveEvent } from "@/lib/live/types";

/**
 * Sign-ins, sign-outs and session last-seen ticks. They are published on the
 * my-work topic with no project, so before 1.30.1 every one of them (anyone's,
 * about once a minute on a busy day) refreshed every open page and made an
 * open Gantt reload its whole plan under "Saving…".
 */
export const SESSION_ENTITY_TYPES: ReadonlySet<string> = new Set(["user_session"]);

/** Pages that list sign-in sessions, where session events must refresh. */
export function pathShowsSessions(pathname: string): boolean {
  return pathname.startsWith("/account/sessions") || pathname.startsWith("/admin/users");
}

/** Whether a live event should refresh the page at `pathname`. */
export function liveEventConcernsPath(event: Pick<LiveEvent, "entityType">, pathname: string) {
  return !SESSION_ENTITY_TYPES.has(event.entityType) || pathShowsSessions(pathname);
}

/** A person's own inbox items: nothing on a schedule shows them. */
const PERSONAL_ENTITY_TYPES: ReadonlySet<string> = new Set([
  "user_session",
  "notification",
  "mention",
  "inbox_ack",
  "in_record_alert",
]);

/**
 * Whether a live event can change a Gantt showing `projectIds` (one project,
 * or a master's members plus the master itself). Changes on other projects
 * and people's own inbox items (sessions, notifications) cannot. Anything
 * else without a project still refreshes (a user renamed, shared calendars
 * and resources), and so do unknown payloads, as before.
 */
export function liveEventConcernsGantt(
  event: Pick<LiveEvent, "entityType" | "projectId"> | null | undefined,
  projectIds: ReadonlySet<string>
): boolean {
  if (!event) return true;
  if (PERSONAL_ENTITY_TYPES.has(event.entityType)) return false;
  if (event.projectId) return projectIds.has(event.projectId);
  return true;
}
