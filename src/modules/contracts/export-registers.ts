import { toCsv } from "@/lib/html/escape";
import type { ChangeOrder } from "@/modules/field-control/store";
import type {
  ContractClaim,
  ContractCompletionDate,
  ContractDeadline,
  ContractNotice,
  ContractPaymentCertificate,
  ContractSecurity,
} from "@/modules/contracts/store";
import { certificateNetDue } from "@/modules/contracts/store";

export type RegisterKind =
  | "claims"
  | "notices"
  | "variations"
  | "certificates"
  | "securities"
  | "eot";

export function registerCsv(
  kind: RegisterKind,
  data: {
    claims: ContractClaim[];
    notices: ContractNotice[];
    variations: ChangeOrder[];
    certificates: ContractPaymentCertificate[];
    securities: ContractSecurity[];
    eot: ContractCompletionDate[];
    deadlines: ContractDeadline[];
  }
) {
  switch (kind) {
    case "claims":
      return toCsv(
        [
          "Number",
          "Claimant",
          "Kind",
          "Summary",
          "Aware",
          "Status",
          "Claimed amount",
          "Claimed days",
          "Clause / deadline",
        ],
        data.claims.map((c) => {
          const dl = data.deadlines
            .filter((d) => d.source_id === c.id && d.status === "open")
            .sort((a, b) => a.due_date.localeCompare(b.due_date))[0];
          return [
            c.number,
            c.claimant,
            c.kind,
            c.event_summary,
            c.aware_date,
            c.status,
            c.claimed_amount_base ?? "",
            c.claimed_days ?? "",
            dl ? `${dl.rule_key} · ${dl.due_date}` : "",
          ];
        })
      );
    case "notices":
      return toCsv(
        ["Number", "Direction", "Type", "Subject", "Issued", "Status", "Clause"],
        data.notices.map((n) => [
          n.number,
          n.direction,
          n.notice_type,
          n.subject,
          n.issued_at ?? n.received_at ?? "",
          n.status,
          n.clause_ref_id ?? "",
        ])
      );
    case "variations":
      return toCsv(
        ["Number", "Title", "Kind", "Amount", "Days", "Instructed", "Status"],
        data.variations.map((v) => [
          v.number,
          v.title,
          v.variation_kind ?? "",
          v.amount_base,
          v.schedule_impact_days,
          v.instructed_at ?? "",
          v.status,
        ])
      );
    case "certificates":
      return toCsv(
        [
          "Number",
          "Kind",
          "Certified",
          "Retention",
          "Advance recovery",
          "Delay damages",
          "Net",
          "Pay due",
          "Paid",
          "Status",
        ],
        data.certificates.map((c) => [
          c.number,
          c.kind,
          c.amount_certified_base,
          c.retention_base,
          c.advance_recovery_base,
          c.delay_damages_base,
          certificateNetDue(c),
          c.pay_due_at ?? "",
          c.paid_amount_base ?? "",
          c.status,
        ])
      );
    case "securities":
      return toCsv(
        ["Kind", "Issuer", "Amount", "Issued", "Expires", "Status"],
        data.securities.map((s) => [
          s.kind,
          s.issuer_name ?? "",
          s.amount,
          s.issued_at ?? "",
          s.expires_at ?? "",
          s.status,
        ])
      );
    case "eot":
      return toCsv(
        ["Number", "Days granted", "New completion", "Approved", "Notes"],
        data.eot.map((e) => [
          e.number,
          e.days_granted,
          e.new_completion_date,
          e.approved_at,
          e.notes ?? "",
        ])
      );
  }
}
