/**
 * One plain label and one colour for every status word the app stores, so
 * nobody reads "in_progress" and the same state looks the same everywhere.
 */

export type StatusTone = "neutral" | "active" | "waiting" | "good" | "bad";

const LABELS: Record<string, [string, StatusTone]> = {
  // Work
  todo: ["To do", "neutral"],
  not_started: ["Not started", "neutral"],
  in_progress: ["In progress", "active"],
  blocked: ["Blocked", "bad"],
  done: ["Done", "good"],
  complete: ["Complete", "good"],
  completed: ["Completed", "good"],
  cancelled: ["Cancelled", "neutral"],
  na: ["N/A", "neutral"],
  // Projects
  planning: ["Planning", "neutral"],
  active: ["Active", "active"],
  on_hold: ["On hold", "waiting"],
  archived: ["Archived", "neutral"],
  // Requests, approvals and orders
  draft: ["Draft", "neutral"],
  submitted: ["Submitted", "waiting"],
  pending: ["Pending", "waiting"],
  pending_approval: ["Awaiting approval", "waiting"],
  escalated: ["Overdue, with an Admin", "bad"],
  approved: ["Approved", "good"],
  approved_as_noted: ["Approved as noted", "good"],
  revise_resubmit: ["Revise and resubmit", "waiting"],
  rejected: ["Rejected", "bad"],
  executed: ["Approved, in budget", "good"],
  converted: ["Ordered", "good"],
  sent: ["Sent", "active"],
  partially_received: ["Partly received", "waiting"],
  received: ["Received", "good"],
  scheduled: ["Scheduled", "neutral"],
  partial: ["Part received", "waiting"],
  late: ["Late", "bad"],
  awarded: ["Awarded", "good"],
  // Site and control
  open: ["Open", "active"],
  answered: ["Answered", "good"],
  closed: ["Closed", "good"],
  ready_for_inspection: ["Ready for inspection", "waiting"],
  pass: ["Passed", "good"],
  fail: ["Failed", "bad"],
  // Email and jobs
  queued: ["Waiting to send", "waiting"],
  failed: ["Failed", "bad"],
  parsed: ["Ready to apply", "waiting"],
  applied: ["Applied", "good"],
  valid: ["Valid", "good"],
  expiring: ["Expiring soon", "waiting"],
  expired: ["Expired", "bad"],
};

/** "in_progress" → "In progress". Unknown words are made readable, never raw. */
export function statusLabel(status: string | null | undefined): string {
  if (!status) return "—";
  const known = LABELS[status];
  if (known) return known[0];
  const words = status.replace(/_/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function statusTone(status: string | null | undefined): StatusTone {
  return (status && LABELS[status]?.[1]) || "neutral";
}
