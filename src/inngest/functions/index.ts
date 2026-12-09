import { consumeOutbox } from "@/inngest/functions/consume-outbox";
import { helloWorld } from "@/inngest/functions/hello";
import { contractClock } from "@/inngest/functions/contract-clock";
import { episodeReminders } from "@/inngest/functions/episode-reminders";
import { notificationDigest } from "@/inngest/functions/notification-digest";
import { overdueDigest } from "@/inngest/functions/overdue-digest";
import { sendQueuedEmail } from "@/inngest/functions/send-email";
import { weeklyProgressReport } from "@/inngest/functions/weekly-report";

export const functions = [
  helloWorld,
  consumeOutbox,
  sendQueuedEmail,
  weeklyProgressReport,
  overdueDigest,
  contractClock,
  episodeReminders,
  notificationDigest,
];
