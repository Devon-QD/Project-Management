import { persistentArray, persistentMap, touch } from "@/lib/persistence/state";
export type NotificationRule = {
  event_key: string;
  channels: ("in_app" | "email" | "toast")[];
  priority: "low" | "normal" | "high";
  mandatory?: boolean;
  batchable?: boolean;
};

/** Defaults from SPEC §11.4 (subset for Phase 1). */
const RULE_SEED: NotificationRule[] = [
  {
    event_key: "task.updated",
    channels: ["in_app", "toast", "email"],
    priority: "normal",
    batchable: true,
  },
  {
    event_key: "task.commented",
    channels: ["in_app", "toast", "email"],
    priority: "high",
  },
  {
    event_key: "task.overdue_digest",
    channels: ["in_app", "email"],
    priority: "high",
  },
  // At risk / Blocked episodes (1.46.0): the team when the back-on-track
  // date has passed, the assignee the day before it.
  {
    event_key: "task.at_risk_overdue",
    channels: ["in_app", "toast", "email"],
    priority: "high",
  },
  {
    event_key: "task.at_risk_due_soon",
    channels: ["in_app", "email"],
    priority: "normal",
  },
  // Task change notices (1.54.0): every project member hears what someone
  // else changed. Flags email at once; quiet changes stay in the bell and
  // the daily digest.
  {
    event_key: "task.flagged",
    channels: ["in_app", "toast", "email"],
    priority: "high",
  },
  {
    event_key: "task.back_on_track",
    channels: ["in_app", "toast"],
    priority: "normal",
  },
  {
    event_key: "task.completed",
    channels: ["in_app", "toast"],
    priority: "normal",
  },
  {
    event_key: "task.progress",
    channels: ["in_app"],
    priority: "low",
    batchable: true,
  },
  {
    event_key: "task.dates_moved",
    channels: ["in_app"],
    priority: "low",
    batchable: true,
  },
  {
    event_key: "task.changes_summary",
    channels: ["in_app", "toast"],
    priority: "normal",
  },
  {
    event_key: "mention.created",
    channels: ["in_app", "toast", "email"],
    priority: "high",
  },
  // Needs my input (1.12.0): someone asks you, you answer them.
  {
    event_key: "input_request.created",
    channels: ["in_app", "toast", "email"],
    priority: "high",
  },
  {
    event_key: "input_request.answered",
    channels: ["in_app", "toast", "email"],
    priority: "high",
  },
  {
    event_key: "input_request.acknowledged",
    channels: ["in_app"],
    priority: "normal",
  },
  {
    event_key: "input_request.cancelled",
    channels: ["in_app", "toast"],
    priority: "normal",
  },
  {
    event_key: "mention.replied",
    channels: ["in_app", "toast"],
    priority: "high",
  },
  {
    event_key: "ball_in_court.replied",
    channels: ["in_app", "toast"],
    priority: "normal",
  },
  {
    event_key: "member.added",
    channels: ["in_app", "toast", "email"],
    priority: "high",
  },
  {
    event_key: "member.removed",
    channels: ["in_app", "toast"],
    priority: "normal",
  },
  {
    event_key: "user.invited",
    channels: ["email"],
    priority: "high",
    mandatory: true,
  },
  {
    event_key: "project.created",
    channels: ["in_app", "toast"],
    priority: "normal",
  },
  {
    event_key: "project.completed",
    channels: ["in_app", "toast", "email"],
    priority: "high",
  },
  {
    event_key: "security.suspicious_login",
    channels: ["in_app", "email", "toast"],
    priority: "high",
    mandatory: true,
  },
  {
    event_key: "contract.deadline.upcoming",
    channels: ["in_app", "email", "toast"],
    priority: "high",
  },
  {
    event_key: "contract.deadline.due_today",
    channels: ["in_app", "email", "toast"],
    priority: "high",
    mandatory: true,
  },
  {
    event_key: "contract.deadline.missed",
    channels: ["in_app", "email", "toast"],
    priority: "high",
    mandatory: true,
  },
  {
    event_key: "contract.deadline.counterparty_missed",
    channels: ["in_app", "toast"],
    priority: "normal",
  },
];

export const DEFAULT_RULES: NotificationRule[] = persistentArray<NotificationRule>(
  "notification_rules",
  () => RULE_SEED.map((r) => ({ ...r, channels: [...r.channels] }))
);

/** Live DB already has rules; insert any seed keys that were added later. */
export function ensureNotificationRules() {
  let added = 0;
  for (const rule of RULE_SEED) {
    if (DEFAULT_RULES.some((r) => r.event_key === rule.event_key)) continue;
    DEFAULT_RULES.push({ ...rule, channels: [...rule.channels] });
    added += 1;
  }
  if (added) touch("notification_rules");
  return added;
}

export type UserNotificationPrefs = {
  user_id: string;
  email_enabled: boolean;
  quiet_hours_start: string | null; // HH:mm
  quiet_hours_end: string | null;
  digest: "off" | "daily" | "weekly";
  muted_events: string[];
  /** When the last digest email went out (1.54.0). */
  last_digest_at?: string | null;
};

const prefs = persistentMap<UserNotificationPrefs>(
  "user_notification_prefs",
  () => new Map(),
  (r) => r.user_id
);

export function getPrefs(userId: string): UserNotificationPrefs {
  if (!prefs.has(userId)) {
    prefs.set(userId, {
      user_id: userId,
      email_enabled: true,
      quiet_hours_start: "19:00",
      quiet_hours_end: "06:00",
      digest: "daily",
      muted_events: [],
    });
  }
  return { ...prefs.get(userId)! };
}

export function savePrefs(userId: string, patch: Partial<UserNotificationPrefs>) {
  const current = getPrefs(userId);
  const next = { ...current, ...patch, user_id: userId };
  prefs.set(userId, next);
  touch("user_notification_prefs");
  return next;
}

export function deletePrefsForUser(userId: string) {
  const had = prefs.delete(userId);
  if (had) touch("user_notification_prefs");
  return had;
}

export function resolveChannels(
  eventKey: string,
  userId: string
): NotificationRule["channels"] {
  ensureNotificationRules();
  const rule = DEFAULT_RULES.find((r) => r.event_key === eventKey);
  if (!rule) return ["in_app"];
  const userPrefs = getPrefs(userId);
  if (userPrefs.muted_events.includes(eventKey) && !rule.mandatory) {
    return ["in_app"];
  }
  let channels = [...rule.channels];
  if (!userPrefs.email_enabled && !rule.mandatory) {
    channels = channels.filter((c) => c !== "email");
  }
  return channels;
}
