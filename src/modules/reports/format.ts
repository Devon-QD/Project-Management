import { formatDate, formatIsoDate, formatMoney, formatMonth } from "@/lib/format";

/** The app's own formats, and the few that only a project report needs. */
export { formatDate, formatIsoDate, formatMoney, formatMonth as monthLabel };

/** Whole dollars, for headline figures: "TT$147,000". */
export function wholeMoney(amount: number, currency = "TTD"): string {
  return formatMoney(Math.round(amount), currency).replace(/\.00$/, "");
}

/** A headline figure: whole dollars, or "TT$1.9B" once the digits wouldn't fit. */
export function headlineMoney(amount: number): string {
  return Math.abs(amount) >= 1e8 ? formatMoney(amount, "TTD", { compact: true }) : wholeMoney(amount);
}

/** An amount without its currency, for a table that names it once. */
export function plainAmount(amount: number): string {
  return amount.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/**
 * A task's dates. A task made for a deadline that had already passed can be
 * stored starting after it finishes; only its due date means anything.
 */
export function shownStart<T extends string | null | undefined>(start: T, end: string | null | undefined): T | string {
  return start && end && start.slice(0, 10) > end.slice(0, 10) ? end : start;
}

const DEADLINE_LABEL: Record<string, string> = {
  "claim.notice.contractor": "Notice of claim",
  "claim.notice.employer": "Employer's notice of claim",
  "claim.detailed.contractor": "Fully detailed claim",
  "claim.late_notice.engineer": "Engineer's reply on a late notice",
  "payment.ipc.engineer": "Payment certificate",
  "payment.pay.employer": "Payment by the Employer",
  "variation.proposal.contractor": "Variation proposal",
  "security.expiry": "Security expires",
  toc_issue: "Taking-over certificate",
  daab_decision: "Dispute board decision",
};

/** "variation.proposal.contractor" → "Variation proposal". */
export function deadlineLabel(ruleKey: string): string {
  const known = DEADLINE_LABEL[ruleKey];
  if (known) return known;
  const words = ruleKey.replace(/[._]+/g, " ").trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : "Deadline";
}

const CONSEQUENCE_LABEL: Record<string, string> = {
  time_bar: "The right to claim is lost",
  financing_charges: "Interest is due on the late payment",
  deemed_approval: "Counts as accepted",
  deemed_rejection: "Counts as rejected",
  final_and_binding: "Becomes final and binding",
};

export function consequenceLabel(consequence: string | null | undefined): string {
  if (!consequence || consequence === "none") return "—";
  const words = consequence.replace(/_/g, " ");
  return CONSEQUENCE_LABEL[consequence] ?? words[0]!.toUpperCase() + words.slice(1);
}
