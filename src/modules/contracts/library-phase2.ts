import { isSeeded, markSeeded, persistentArray } from "@/lib/persistence/state";
import type {
  ContractClauseRef,
  ContractRule,
  ContractTaskTemplate,
} from "@/modules/contracts/store";

/** Same system ids as library.ts — duplicated to avoid a circular import. */
const IDS = {
  red: "c0f00001-0000-4000-8000-000000000001",
  yellow: "c0f00002-0000-4000-8000-000000000001",
  silver: "c0f00003-0000-4000-8000-000000000001",
  red1999: "c0f00101-0000-4000-8000-000000000001",
  red2017: "c0f00102-0000-4000-8000-000000000002",
  yellow1999: "c0f00103-0000-4000-8000-000000000003",
  yellow2017: "c0f00104-0000-4000-8000-000000000004",
  silver1999: "c0f00105-0000-4000-8000-000000000005",
  silver2017: "c0f00106-0000-4000-8000-000000000006",
} as const;

/** Additive seed after MVP library. Later seeds only add or supersede. */
const LIBRARY_FLAG_V2 = "contract-library-v2";

const ALERT_THRESHOLDS = [14, 7, 3, 1, 0];
const SECURITY_ALERTS = [30, 14, 7, 3, 1, 0];

type Pack = {
  editionId: string;
  formId: string;
  year: number;
  variationClause: string;
  eotClause: string;
  ipcDays: number;
  payDays: number;
};

const PACKS: Pack[] = [
  {
    editionId: IDS.red1999,
    formId: IDS.red,
    year: 1999,
    variationClause: "13",
    eotClause: "8.4",
    ipcDays: 28,
    payDays: 56,
  },
  {
    editionId: IDS.red2017,
    formId: IDS.red,
    year: 2017,
    variationClause: "13.1",
    eotClause: "8.5",
    ipcDays: 28,
    payDays: 56,
  },
  {
    editionId: IDS.yellow1999,
    formId: IDS.yellow,
    year: 1999,
    variationClause: "13",
    eotClause: "8.4",
    ipcDays: 28,
    payDays: 56,
  },
  {
    editionId: IDS.yellow2017,
    formId: IDS.yellow,
    year: 2017,
    variationClause: "13.1",
    eotClause: "8.5",
    ipcDays: 28,
    payDays: 56,
  },
  {
    editionId: IDS.silver1999,
    formId: IDS.silver,
    year: 1999,
    variationClause: "13",
    eotClause: "8.4",
    ipcDays: 28,
    payDays: 56,
  },
  {
    editionId: IDS.silver2017,
    formId: IDS.silver,
    year: 2017,
    variationClause: "13.1",
    eotClause: "8.5",
    ipcDays: 28,
    payDays: 56,
  },
];

function nid(n: number) {
  return `c0f50000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

export function ensureContractLibraryPhase2() {
  if (isSeeded(LIBRARY_FLAG_V2)) return;

  const clauseRefs = persistentArray<ContractClauseRef>("contract_clause_refs", () => []);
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
  const extraEvents = [
    {
      id: "c0f02006-0000-4000-8000-000000000006",
      key: "statement_submitted",
      label: "Statement submitted",
      applies_to: "payment_application",
    },
    {
      id: "c0f02007-0000-4000-8000-000000000007",
      key: "ipc_issued",
      label: "Payment certificate issued",
      applies_to: "contract_payment_certificate",
    },
    {
      id: "c0f02008-0000-4000-8000-000000000008",
      key: "variation_instructed",
      label: "Variation instructed",
      applies_to: "change_order",
    },
    {
      id: "c0f02009-0000-4000-8000-000000000009",
      key: "eot_approved",
      label: "Extension of Time approved",
      applies_to: "contract_completion_date",
    },
    {
      id: "c0f0200a-0000-4000-8000-00000000000a",
      key: "security_recorded",
      label: "Security recorded",
      applies_to: "contract_security",
    },
  ];
  for (const e of extraEvents) {
    if (!haveEvents.has(e.key)) eventTypes.push(e);
  }

  let n = 0;
  for (const pack of PACKS) {
    const existing = new Set(
      clauseRefs.filter((c) => c.edition_id === pack.editionId).map((c) => c.clause_ref)
    );
    const clauses: { id: string; clause_ref: string; descriptor: string; topic: string }[] = [
      {
        id: nid((n += 1)),
        clause_ref: pack.variationClause,
        descriptor: "Variation instruction or proposal",
        topic: "variations",
      },
      {
        id: nid((n += 1)),
        clause_ref: "14.6",
        descriptor: "Interim payment certificate after Statement",
        topic: "payment",
      },
      {
        id: nid((n += 1)),
        clause_ref: "14.7",
        descriptor: "Payment after Statement received",
        topic: "payment",
      },
      {
        id: nid((n += 1)),
        clause_ref: "14.2",
        descriptor: "Advance payment",
        topic: "payment",
      },
      {
        id: nid((n += 1)),
        clause_ref: pack.eotClause,
        descriptor: "Extension of Time",
        topic: "time",
      },
      {
        id: nid((n += 1)),
        clause_ref: "4.2",
        descriptor: "Performance security",
        topic: "securities",
      },
    ];
    for (const c of clauses) {
      if (existing.has(c.clause_ref)) continue;
      clauseRefs.push({
        id: c.id,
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

    const ruleDefs: ContractRule[] = [
      {
        id: nid((n += 1)),
        org_id: null,
        edition_id: pack.editionId,
        rule_key: "payment.ipc.engineer",
        clause_ref_id: clauseId("14.6"),
        kind: "deadline",
        value_number: pack.ipcDays,
        unit: "calendar_days",
        anchor_event_key: "statement_submitted",
        offset_direction: "after",
        responsible_role_key: pack.year >= 2017 && pack.formId === IDS.silver ? "employers_rep" : "engineer",
        responsible_side: "engineer",
        consequence: "none",
        requires_contract_value: false,
        version: 1,
        effective_from: null,
        superseded_by_id: null,
        is_system: true,
        alert_thresholds: ALERT_THRESHOLDS.map((days_before) => ({ days_before })),
      },
      {
        id: nid((n += 1)),
        org_id: null,
        edition_id: pack.editionId,
        rule_key: "payment.pay.employer",
        clause_ref_id: clauseId("14.7"),
        kind: "deadline",
        value_number: pack.payDays,
        unit: "calendar_days",
        anchor_event_key: "statement_submitted",
        offset_direction: "after",
        responsible_role_key: "employer",
        responsible_side: "employer",
        consequence: "financing_charges",
        requires_contract_value: false,
        version: 1,
        effective_from: null,
        superseded_by_id: null,
        is_system: true,
        alert_thresholds: ALERT_THRESHOLDS.map((days_before) => ({ days_before })),
      },
      {
        id: nid((n += 1)),
        org_id: null,
        edition_id: pack.editionId,
        rule_key: "variation.proposal.contractor",
        clause_ref_id: clauseId(pack.variationClause),
        kind: "deadline",
        value_number: 21,
        unit: "calendar_days",
        anchor_event_key: "variation_instructed",
        offset_direction: "after",
        responsible_role_key: "contractors_rep",
        responsible_side: "contractor",
        consequence: "none",
        requires_contract_value: false,
        version: 1,
        effective_from: null,
        superseded_by_id: null,
        is_system: true,
        alert_thresholds: ALERT_THRESHOLDS.map((days_before) => ({ days_before })),
      },
      {
        id: nid((n += 1)),
        org_id: null,
        edition_id: pack.editionId,
        rule_key: "security.expiry",
        clause_ref_id: clauseId("4.2"),
        kind: "deadline",
        value_number: 0,
        unit: "calendar_days",
        anchor_event_key: "security_recorded",
        offset_direction: "after",
        responsible_role_key: "contractors_rep",
        responsible_side: "contractor",
        consequence: "none",
        requires_contract_value: false,
        version: 1,
        effective_from: null,
        superseded_by_id: null,
        is_system: true,
        alert_thresholds: SECURITY_ALERTS.map((days_before) => ({ days_before })),
      },
    ];

    const haveRule = new Set(
      rules.filter((r) => r.edition_id === pack.editionId).map((r) => r.rule_key)
    );
    for (const r of ruleDefs) {
      if (!haveRule.has(r.rule_key)) rules.push(r);
    }

    const templates: ContractTaskTemplate[] = [
      {
        id: nid((n += 1)),
        org_id: null,
        edition_id: pack.editionId,
        form_id: pack.formId,
        trigger_event_key: "statement_submitted",
        rule_key: "payment.ipc.engineer",
        title: "Certify interim payment certificate",
        task_type: "certificate",
        target_offset_days: 0,
        owner_role_key: "engineer",
        approver_role_key: "engineer",
        perspective: "engineer",
        is_system: true,
        checklist: [
          { text: "Check measured work, variations, and claims lines" },
          { text: "Apply retention and advance recovery" },
        ],
      },
      {
        id: nid((n += 1)),
        org_id: null,
        edition_id: pack.editionId,
        form_id: pack.formId,
        trigger_event_key: "statement_submitted",
        rule_key: "payment.pay.employer",
        title: "Pay certified amount",
        task_type: "certificate",
        target_offset_days: 0,
        owner_role_key: "employer",
        approver_role_key: "employer",
        perspective: "employer",
        is_system: true,
        checklist: [{ text: "Pay net of retention and advance recovery" }],
      },
      {
        id: nid((n += 1)),
        org_id: null,
        edition_id: pack.editionId,
        form_id: pack.formId,
        trigger_event_key: "statement_submitted",
        rule_key: "payment.pay.employer",
        title: "Track payment received",
        task_type: "certificate",
        target_offset_days: 0,
        owner_role_key: "contractors_rep",
        approver_role_key: "contractors_rep",
        perspective: "contractor",
        is_system: true,
        checklist: [{ text: "Record date and amount paid against the Statement" }],
      },
      {
        id: nid((n += 1)),
        org_id: null,
        edition_id: pack.editionId,
        form_id: pack.formId,
        trigger_event_key: "variation_instructed",
        rule_key: "variation.proposal.contractor",
        title: "Price variation / submit proposal",
        task_type: "contract_action",
        target_offset_days: -3,
        owner_role_key: "contractors_rep",
        approver_role_key: "contractors_rep",
        perspective: "contractor",
        is_system: true,
        checklist: [
          { text: "Price the instruction and update the programme" },
          { text: "Cite the clause on the proposal" },
        ],
      },
      {
        id: nid((n += 1)),
        org_id: null,
        edition_id: pack.editionId,
        form_id: pack.formId,
        trigger_event_key: "variation_instructed",
        rule_key: "variation.proposal.contractor",
        title: "Value variation and issue",
        task_type: "contract_action",
        target_offset_days: 0,
        owner_role_key: "engineer",
        approver_role_key: "engineer",
        perspective: "engineer",
        is_system: true,
        checklist: [{ text: "Value the variation; instruct if within authority" }],
      },
      {
        id: nid((n += 1)),
        org_id: null,
        edition_id: pack.editionId,
        form_id: pack.formId,
        trigger_event_key: "variation_instructed",
        rule_key: "variation.proposal.contractor",
        title: "Approve variation (above authority)",
        task_type: "contract_action",
        target_offset_days: 0,
        owner_role_key: "employer",
        approver_role_key: "employer",
        perspective: "employer",
        is_system: true,
        checklist: [{ text: "Confirm funding and authority before approval" }],
      },
      {
        id: nid((n += 1)),
        org_id: null,
        edition_id: pack.editionId,
        form_id: pack.formId,
        trigger_event_key: "security_recorded",
        rule_key: "security.expiry",
        title: "Renew or extend security",
        task_type: "contract_action",
        target_offset_days: -30,
        owner_role_key: "contractors_rep",
        approver_role_key: "contractors_rep",
        perspective: "any",
        is_system: true,
        checklist: [{ text: "Confirm expiry and arrange extension or return" }],
      },
    ];

    const haveTmpl = new Set(
      taskTemplates
        .filter((t) => t.edition_id === pack.editionId)
        .map((t) => `${t.trigger_event_key}:${t.rule_key}:${t.perspective}:${t.title}`)
    );
    for (const t of templates) {
      const key = `${t.trigger_event_key}:${t.rule_key}:${t.perspective}:${t.title}`;
      if (!haveTmpl.has(key)) taskTemplates.push(t);
    }
  }

  markSeeded(LIBRARY_FLAG_V2);
}
