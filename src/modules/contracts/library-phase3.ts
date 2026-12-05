import { isSeeded, markSeeded, persistentArray } from "@/lib/persistence/state";
import type {
  ContractClauseRef,
  ContractRule,
  ContractTaskTemplate,
} from "@/modules/contracts/store";

const LIBRARY_FLAG_V3 = "contract-library-v3";

const IDS = {
  red1999: "c0f00101-0000-4000-8000-000000000001",
  red2017: "c0f00102-0000-4000-8000-000000000002",
  yellow1999: "c0f00103-0000-4000-8000-000000000003",
  yellow2017: "c0f00104-0000-4000-8000-000000000004",
  silver1999: "c0f00105-0000-4000-8000-000000000005",
  silver2017: "c0f00106-0000-4000-8000-000000000006",
} as const;

function nid(n: number) {
  return `c0f60000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

type Pack = {
  editionId: string;
  year: number;
  tocClause: string;
  dnpClause: string;
  pcClause: string;
  daabClause: string;
  nodClause: string;
  amicableClause: string;
  daabDays: number;
  nodDays: number;
  amicableDays: number;
  tocIssueDays: number;
  dnpDays: number;
  pcDays: number;
};

const PACKS: Pack[] = [
  {
    editionId: IDS.red1999,
    year: 1999,
    tocClause: "10.1",
    dnpClause: "11.1",
    pcClause: "11.9",
    daabClause: "20.4",
    nodClause: "20.4",
    amicableClause: "20.5",
    daabDays: 84,
    nodDays: 28,
    amicableDays: 56,
    tocIssueDays: 28,
    dnpDays: 365,
    pcDays: 28,
  },
  {
    editionId: IDS.red2017,
    year: 2017,
    tocClause: "10.1",
    dnpClause: "11.1",
    pcClause: "11.9",
    daabClause: "21.4.3",
    nodClause: "21.4.4",
    amicableClause: "21.5",
    daabDays: 84,
    nodDays: 28,
    amicableDays: 28,
    tocIssueDays: 28,
    dnpDays: 365,
    pcDays: 28,
  },
  {
    editionId: IDS.yellow1999,
    year: 1999,
    tocClause: "10.1",
    dnpClause: "11.1",
    pcClause: "11.9",
    daabClause: "20.4",
    nodClause: "20.4",
    amicableClause: "20.5",
    daabDays: 84,
    nodDays: 28,
    amicableDays: 56,
    tocIssueDays: 28,
    dnpDays: 365,
    pcDays: 28,
  },
  {
    editionId: IDS.yellow2017,
    year: 2017,
    tocClause: "10.1",
    dnpClause: "11.1",
    pcClause: "11.9",
    daabClause: "21.4.3",
    nodClause: "21.4.4",
    amicableClause: "21.5",
    daabDays: 84,
    nodDays: 28,
    amicableDays: 28,
    tocIssueDays: 28,
    dnpDays: 365,
    pcDays: 28,
  },
  {
    editionId: IDS.silver1999,
    year: 1999,
    tocClause: "10.1",
    dnpClause: "11.1",
    pcClause: "11.9",
    daabClause: "20.4",
    nodClause: "20.4",
    amicableClause: "20.5",
    daabDays: 84,
    nodDays: 28,
    amicableDays: 56,
    tocIssueDays: 28,
    dnpDays: 365,
    pcDays: 28,
  },
  {
    editionId: IDS.silver2017,
    year: 2017,
    tocClause: "10.1",
    dnpClause: "11.1",
    pcClause: "11.9",
    daabClause: "21.4.3",
    nodClause: "21.4.4",
    amicableClause: "21.5",
    daabDays: 84,
    nodDays: 28,
    amicableDays: 28,
    tocIssueDays: 28,
    dnpDays: 365,
    pcDays: 28,
  },
];

/**
 * Drop duplicate (edition, clause number) rows, keeping the FIRST one — the
 * base library's fixed ids that seeded contract_rules point at. Keeping the
 * last one left those rules referencing deleted clauses (FK-quarantined).
 * Rules that pointed at a removed duplicate are re-pointed to the kept row.
 */
function dedupeClauseRefs(clauseRefs: ContractClauseRef[], rules: ContractRule[]) {
  const keptByKey = new Map<string, string>();
  const remap = new Map<string, string>();
  for (let i = 0; i < clauseRefs.length; i++) {
    const row = clauseRefs[i]!;
    const key = `${row.edition_id}\0${row.clause_ref}`;
    const kept = keptByKey.get(key);
    if (kept && kept !== row.id) {
      remap.set(row.id, kept);
      clauseRefs.splice(i, 1);
      i -= 1;
    } else {
      keptByKey.set(key, row.id);
    }
  }
  if (!remap.size) return;
  for (const rule of rules) {
    const to = rule.clause_ref_id ? remap.get(rule.clause_ref_id) : undefined;
    if (to) rule.clause_ref_id = to;
  }
}

/** Additive library seed: taking-over, DNP, disputes. Clause numbers only. */
export function ensureContractLibraryPhase3() {
  const clauseRefs = persistentArray<ContractClauseRef>("contract_clause_refs", () => []);
  dedupeClauseRefs(clauseRefs, persistentArray<ContractRule>("contract_rules", () => []));
  if (isSeeded(LIBRARY_FLAG_V3)) return;

  const eventTypes = persistentArray<{
    id: string;
    key: string;
    label: string;
    applies_to: string;
  }>("contract_event_types", () => []);
  const rules = persistentArray<ContractRule>("contract_rules", () => []);
  const taskTemplates = persistentArray<ContractTaskTemplate>(
    "contract_task_templates",
    () => []
  );

  const haveEvents = new Set(eventTypes.map((e) => e.key));
  for (const e of [
    {
      id: "c0f0200b-0000-4000-8000-00000000000b",
      key: "taking_over_applied",
      label: "Taking-over applied",
      applies_to: "contract_completion_event",
    },
    {
      id: "c0f0200c-0000-4000-8000-00000000000c",
      key: "toc_issued",
      label: "Taking-Over Certificate issued",
      applies_to: "contract_completion_event",
    },
    {
      id: "c0f0200d-0000-4000-8000-00000000000d",
      key: "dnp_started",
      label: "Defects Notification Period started",
      applies_to: "contract_dnp",
    },
    {
      id: "c0f0200e-0000-4000-8000-00000000000e",
      key: "dispute_referred",
      label: "Dispute referred to DAAB/DAB",
      applies_to: "contract_dispute",
    },
  ]) {
    if (!haveEvents.has(e.key)) eventTypes.push(e);
  }

  let n = 0;
  for (const pack of PACKS) {
    const existing = new Set(
      clauseRefs.filter((c) => c.edition_id === pack.editionId).map((c) => c.clause_ref)
    );
    const clauses: { clause_ref: string; descriptor: string; topic: string }[] = [
      { clause_ref: pack.tocClause, descriptor: "Taking-Over Certificate (calendar days)", topic: "taking_over" },
      { clause_ref: pack.dnpClause, descriptor: "Defects Notification Period (calendar days)", topic: "dnp" },
      { clause_ref: pack.pcClause, descriptor: "Performance Certificate after DNP (calendar days)", topic: "dnp" },
      { clause_ref: pack.daabClause, descriptor: "DAAB/DAB decision after referral (calendar days)", topic: "disputes" },
      { clause_ref: pack.nodClause, descriptor: "Notice of dissatisfaction after decision (calendar days)", topic: "disputes" },
      { clause_ref: pack.amicableClause, descriptor: "Amicable settlement before arbitration (calendar days)", topic: "disputes" },
    ];
    for (const c of clauses) {
      if (existing.has(c.clause_ref)) continue;
      existing.add(c.clause_ref);
      clauseRefs.push({
        id: nid((n += 1)),
        org_id: null,
        edition_id: pack.editionId,
        clause_ref: c.clause_ref,
        descriptor: c.descriptor,
        topic: c.topic,
      });
    }

    const clauseId = (ref: string) =>
      clauseRefs.find((c) => c.edition_id === pack.editionId && c.clause_ref === ref)?.id ??
      null;

    const addRule = (
      rule_key: string,
      days: number,
      clause: string,
      anchor: string,
      responsible_side: string
    ) => {
      if (rules.some((r) => r.edition_id === pack.editionId && r.rule_key === rule_key)) {
        return;
      }
      rules.push({
        id: nid((n += 1)),
        org_id: null,
        edition_id: pack.editionId,
        rule_key,
        clause_ref_id: clauseId(clause),
        kind: "days",
        value_number: days,
        value_text: null,
        unit: "calendar_day",
        anchor_event_key: anchor,
        offset_direction: "after",
        responsible_role_key: responsible_side === "engineer" ? "engineer" : "employer",
        responsible_side,
        consequence: null,
        requires_contract_value: false,
        version: 1,
        is_system: true,
        alert_thresholds: [{ days_before: 14 }, { days_before: 7 }, { days_before: 3 }],
      });
    };

    addRule("toc_issue", pack.tocIssueDays, pack.tocClause, "taking_over_applied", "engineer");
    addRule("dnp_duration", pack.dnpDays, pack.dnpClause, "toc_issued", "employer");
    addRule("performance_certificate", pack.pcDays, pack.pcClause, "dnp_started", "engineer");
    addRule("daab_decision", pack.daabDays, pack.daabClause, "dispute_referred", "engineer");
    addRule("nod_after_decision", pack.nodDays, pack.nodClause, "dispute_referred", "contractor");
    addRule("amicable_settlement", pack.amicableDays, pack.amicableClause, "dispute_referred", "contractor");

    const templates: Omit<ContractTaskTemplate, "id">[] = [
      {
        edition_id: pack.editionId,
        trigger_event_key: "taking_over_applied",
        rule_key: "toc_issue",
        title: "Issue Taking-Over Certificate",
        task_type: "contract_action",
        target_offset_days: pack.tocIssueDays,
        owner_role_key: "engineer",
        perspective: "engineer",
        is_system: true,
      },
      {
        edition_id: pack.editionId,
        trigger_event_key: "dispute_referred",
        rule_key: "daab_decision",
        title: "DAAB/DAB decision due",
        task_type: "contract_action",
        target_offset_days: pack.daabDays,
        owner_role_key: "engineer",
        perspective: "any",
        is_system: true,
      },
    ];
    for (const t of templates) {
      if (
        taskTemplates.some(
          (x) =>
            x.edition_id === t.edition_id &&
            x.rule_key === t.rule_key &&
            x.trigger_event_key === t.trigger_event_key
        )
      ) {
        continue;
      }
      taskTemplates.push({ ...t, id: nid((n += 1)) });
    }
  }

  markSeeded(LIBRARY_FLAG_V3);
}
