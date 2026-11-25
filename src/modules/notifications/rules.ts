export type NotificationRule = {
  event_key: string;
  channels: ("in_app" | "email" | "toast")[];
  priority: "low" | "normal" | "high";
  mandatory?: boolean;
  batchable?: boolean;
};

/** Defaults from SPEC §11.4 (subset for Phase 1). */
export const DEFAULT_RULES: NotificationRule[] = [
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
    event_key: "security.suspicious_login",
    channels: ["in_app", "email", "toast"],
    priority: "high",
    mandatory: true,
  },
];

export type UserNotificationPrefs = {
  user_id: string;
  email_enabled: boolean;
  quiet_hours_start: string | null; // HH:mm
  quiet_hours_end: string | null;
  digest: "off" | "daily" | "weekly";
  muted_events: string[];
};

const prefs = new Map<string, UserNotificationPrefs>();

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
  return next;
}

export function resolveChannels(
  eventKey: string,
  userId: string
): NotificationRule["channels"] {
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
