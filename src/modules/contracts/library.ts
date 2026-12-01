import { clearSeeded, isSeeded, markSeeded, persistentArray } from "@/lib/persistence/state";
import type {
  ContractClauseRef,
  ContractEdition,
  ContractForm,
  ContractRole,
  ContractRule,
  ContractTaskTemplate,
} from "@/modules/contracts/store";
import { listEditions, listForms } from "@/modules/contracts/store";
import { ensureContractLibraryPhase2 } from "@/modules/contracts/library-phase2";
import { ensureContractLibraryPhase3 } from "@/modules/contracts/library-phase3";

const LIBRARY_FLAG = "contract-library-v1";

type ContractFamily = {
  id: string;
  org_id: string | null;
  code: string;
  publisher: string;
  name: string;
  is_system: boolean;
};

type ContractEventType = {
  id: string;
  key: string;
  label: string;
  applies_to: string;
};

type ContractFormRole = {
  id: string;
  form_id: string;
  edition_id: string | null;
  role_id: string;
  is_required: boolean;
  label_override: string | null;
};

const IDS = {
  family: "c0f00000-0000-4000-8000-000000000001",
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

const ALERT_THRESHOLDS = [14, 7, 3, 1, 0];

type EditionPack = {
  editionId: string;
  formId: string;
  label: string;
  year: number;
  detailedClaimDays: number;
  employerNoticeDays: number | null;
  clause20: string;
  clause20det: string;
  clause20late?: string;
  clauseNoticeId: string;
  clauseDetailedId: string;
  clauseLateId?: string;
};

const EDITIONS: EditionPack[] = [
  {
    editionId: IDS.red1999,
    formId: IDS.red,
    label: "1999",
    year: 1999,
    detailedClaimDays: 42,
    employerNoticeDays: null,
    clause20: "20.1",
    clause20det: "20.1",
    clauseNoticeId: "c0f1a101-0000-4000-8000-000000000001",
    clauseDetailedId: "c0f1a102-0000-4000-8000-000000000001",
  },
  {
    editionId: IDS.red2017,
    formId: IDS.red,
    label: "2017",
    year: 2017,
    detailedClaimDays: 84,
    employerNoticeDays: 28,
    clause20: "20.2.1",
    clause20det: "20.2.4",
    clause20late: "20.2.2",
    clauseNoticeId: "c0f1b101-0000-4000-8000-000000000001",
    clauseDetailedId: "c0f1b102-0000-4000-8000-000000000001",
    clauseLateId: "c0f1b103-0000-4000-8000-000000000001",
  },
  {
    editionId: IDS.yellow1999,
    formId: IDS.yellow,
    label: "1999",
    year: 1999,
    detailedClaimDays: 42,
    employerNoticeDays: null,
    clause20: "20.1",
    clause20det: "20.1",
    clauseNoticeId: "c0f1c101-0000-4000-8000-000000000001",
    clauseDetailedId: "c0f1c102-0000-4000-8000-000000000001",
  },
  {
    editionId: IDS.yellow2017,
    formId: IDS.yellow,
    label: "2017",
    year: 2017,
    detailedClaimDays: 84,
    employerNoticeDays: 28,
    clause20: "20.2.1",
    clause20det: "20.2.4",
    clause20late: "20.2.2",
    clauseNoticeId: "c0f1d101-0000-4000-8000-000000000001",
    clauseDetailedId: "c0f1d102-0000-4000-8000-000000000001",
    clauseLateId: "c0f1d103-0000-4000-8000-000000000001",
  },
  {
    editionId: IDS.silver1999,
    formId: IDS.silver,
    label: "1999",
    year: 1999,
    detailedClaimDays: 42,
    employerNoticeDays: null,
    clause20: "20.1",
    clause20det: "20.1",
    clauseNoticeId: "c0f1e101-0000-4000-8000-000000000001",
    clauseDetailedId: "c0f1e102-0000-4000-8000-000000000001",
  },
  {
    editionId: IDS.silver2017,
    formId: IDS.silver,
    label: "2017",
    year: 2017,
    detailedClaimDays: 84,
    employerNoticeDays: 28,
    clause20: "20.2.1",
    clause20det: "20.2.4",
    clause20late: "20.2.2",
    clauseNoticeId: "c0f1f101-0000-4000-8000-000000000001",
    clauseDetailedId: "c0f1f102-0000-4000-8000-000000000001",
    clauseLateId: "c0f1f103-0000-4000-8000-000000000001",
  },
];

/** Push only rows whose id is not already present (library re-seed is a repair). */
function addOnce<T extends { id: string }>(arr: T[], ...rows: T[]) {
  const have = new Set(arr.map((r) => r.id));
  for (const r of rows) {
    if (!have.has(r.id)) {
      arr.push(r);
      have.add(r.id);
    }
  }
}

export function ensureContractLibrary() {
  // Repair: an old save-order bug FK-quarantined every seeded rule on some
  // live databases while the library flag stayed set, so time bars never
  // generated. No rules at all → re-run every (idempotent) seed phase.
  const existingRules = persistentArray<ContractRule>("contract_rules", () => []);
  const repair = existingRules.length === 0;
  if (repair) {
    clearSeeded(LIBRARY_FLAG);
    clearSeeded("contract-library-v2");
    clearSeeded("contract-library-v3");
  }
  if (isSeeded(LIBRARY_FLAG)) {
    ensureContractLibraryPhase2();
    ensureContractLibraryPhase3();
    return;
  }

  const families = persistentArray<ContractFamily>("contract_families", () => []);
  if (families.length > 0 && !repair) {
    markSeeded(LIBRARY_FLAG);
    return;
  }
  const forms = persistentArray<ContractForm>("contract_forms", () => []);
  const editions = persistentArray<ContractEdition>("contract_editions", () => []);
  const clauseRefs = persistentArray<ContractClauseRef>("contract_clause_refs", () => []);
  const eventTypes = persistentArray<ContractEventType>("contract_event_types", () => []);
  const rules = persistentArray<ContractRule>("contract_rules", () => []);
  const roles = persistentArray<ContractRole>("contract_roles", () => []);
  const formRoles = persistentArray<ContractFormRole>("contract_form_roles", () => []);
  const taskTemplates = persistentArray<ContractTaskTemplate>("contract_task_templates", () => []);

  addOnce(families, {
    id: IDS.family,
    org_id: null,
    code: "FIDIC",
    publisher: "FIDIC",
    name: "FIDIC suite",
    is_system: true,
  });

  const formDefs: ContractForm[] = [
    {
      id: IDS.red,
      org_id: null,
      family_id: IDS.family,
      code: "RED",
      name: "Conditions of Contract for Construction (Red Book)",
      admin_role_key: "engineer",
      design_responsibility: "employer",
      is_system: true,
    },
    {
      id: IDS.yellow,
      org_id: null,
      family_id: IDS.family,
      code: "YELLOW",
      name: "Plant and Design-Build (Yellow Book)",
      admin_role_key: "engineer",
      design_responsibility: "contractor",
      is_system: true,
    },
    {
      id: IDS.silver,
      org_id: null,
      family_id: IDS.family,
      code: "SILVER",
      name: "EPC/Turnkey (Silver Book)",
      admin_role_key: "employers_rep",
      design_responsibility: "contractor",
      is_system: true,
    },
  ];
  addOnce(forms, ...formDefs);

  const roleRows: ContractRole[] = [
    { id: "c0f01001-0000-4000-8000-000000000001", key: "employer", label: "Employer", side: "employer" },
    {
      id: "c0f01002-0000-4000-8000-000000000001",
      key: "contractor",
      label: "Contractor",
      side: "contractor",
    },
    {
      id: "c0f01003-0000-4000-8000-000000000001",
      key: "contractors_rep",
      label: "Contractor's Representative",
      side: "contractor",
    },
    { id: "c0f01004-0000-4000-8000-000000000001", key: "engineer", label: "Engineer", side: "neutral" },
    {
      id: "c0f01005-0000-4000-8000-000000000001",
      key: "employers_rep",
      label: "Employer's Representative",
      side: "employer",
    },
  ];
  addOnce(roles, ...roleRows);

  let formRoleN = 0;
  for (const form of formDefs) {
    for (const role of roleRows) {
      formRoleN += 1;
      addOnce(formRoles, {
        id: `c0f010f0-0000-4000-8000-${String(formRoleN).padStart(12, "0")}`,
        form_id: form.id,
        edition_id: null,
        role_id: role.id,
        is_required: role.key === "employer" || role.key === "contractor",
        label_override: null,
      });
    }
  }

  addOnce(eventTypes, 
    {
      id: "c0f02001-0000-4000-8000-000000000001",
      key: "claim_aware",
      label: "Claim event (aware)",
      applies_to: "contract_claim",
    },
    {
      id: "c0f02002-0000-4000-8000-000000000002",
      key: "notice_issued",
      label: "Notice issued",
      applies_to: "contract_notice",
    },
    {
      id: "c0f02003-0000-4000-8000-000000000003",
      key: "detailed_claim_submitted",
      label: "Detailed claim submitted",
      applies_to: "contract_claim",
    },
    {
      id: "c0f02004-0000-4000-8000-000000000004",
      key: "commencement",
      label: "Commencement",
      applies_to: "project_contract",
    },
    {
      id: "c0f02005-0000-4000-8000-000000000005",
      key: "loa_received",
      label: "Letter of acceptance",
      applies_to: "project_contract",
    }
  );

  let ruleSeq = 0;
  let tmplSeq = 0;

  for (const pack of EDITIONS) {
    addOnce(editions, {
      id: pack.editionId,
      org_id: null,
      form_id: pack.formId,
      label: pack.label,
      published_year: pack.year,
      status: "active",
      day_basis: "calendar",
      notes: "Defaults only — confirm against Particular Conditions.",
    });

    const clauses: ContractClauseRef[] = [
      {
        id: pack.clauseNoticeId,
        org_id: null,
        edition_id: pack.editionId,
        clause_ref: pack.clause20,
        descriptor: "Notice of claim after becoming aware",
        topic: "claims",
      },
      {
        id: pack.clauseDetailedId,
        org_id: null,
        edition_id: pack.editionId,
        clause_ref: pack.clause20det,
        descriptor: "Fully detailed claim submission",
        topic: "claims",
      },
    ];
    if (pack.clauseLateId && pack.clause20late) {
      clauses.push({
        id: pack.clauseLateId,
        org_id: null,
        edition_id: pack.editionId,
        clause_ref: pack.clause20late,
        descriptor: "Response to late notice of claim",
        topic: "claims",
      });
    }
    addOnce(clauseRefs, ...clauses);

    ruleSeq += 1;
    const noticeRuleId = `c0f2000${pack.editionId.slice(8, 9)}-0000-4000-8000-${String(ruleSeq).padStart(12, "0")}`;
    const rulesForEdition: ContractRule[] = [
      {
        id: noticeRuleId,
        org_id: null,
        edition_id: pack.editionId,
        rule_key: "claim.notice.contractor",
        clause_ref_id: pack.clauseNoticeId,
        kind: "deadline",
        value_number: 28,
        unit: "calendar_days",
        anchor_event_key: "claim_aware",
        offset_direction: "after",
        responsible_role_key: "contractors_rep",
        responsible_side: "contractor",
        consequence: "time_bar",
        requires_contract_value: false,
        version: 1,
        effective_from: null,
        superseded_by_id: null,
        is_system: true,
        alert_thresholds: ALERT_THRESHOLDS.map((days_before) => ({ days_before })),
      },
      {
        id: `c0f2001${pack.editionId.slice(8, 9)}-0000-4000-8000-${String(ruleSeq + 1).padStart(12, "0")}`,
        org_id: null,
        edition_id: pack.editionId,
        rule_key: "claim.detailed.contractor",
        clause_ref_id: pack.clauseDetailedId,
        kind: "deadline",
        value_number: pack.detailedClaimDays,
        unit: "calendar_days",
        anchor_event_key: "notice_issued",
        offset_direction: "after",
        responsible_role_key: "contractors_rep",
        responsible_side: "contractor",
        consequence: pack.year >= 2017 ? "time_bar" : "none",
        requires_contract_value: false,
        version: 1,
        effective_from: null,
        superseded_by_id: null,
        is_system: true,
        alert_thresholds: ALERT_THRESHOLDS.map((days_before) => ({ days_before })),
      },
    ];

    if (pack.employerNoticeDays != null) {
      rulesForEdition.push({
        id: `c0f2002${pack.editionId.slice(8, 9)}-0000-4000-8000-${String(ruleSeq + 2).padStart(12, "0")}`,
        org_id: null,
        edition_id: pack.editionId,
        rule_key: "claim.notice.employer",
        clause_ref_id: pack.clauseNoticeId,
        kind: "deadline",
        value_number: pack.employerNoticeDays,
        unit: "calendar_days",
        anchor_event_key: "claim_aware",
        offset_direction: "after",
        responsible_role_key: "employer",
        responsible_side: "employer",
        consequence: "time_bar",
        requires_contract_value: false,
        version: 1,
        effective_from: null,
        superseded_by_id: null,
        is_system: true,
        alert_thresholds: ALERT_THRESHOLDS.map((days_before) => ({ days_before })),
      });
    }

    if (pack.clauseLateId) {
      rulesForEdition.push({
        id: `c0f2003${pack.editionId.slice(8, 9)}-0000-4000-8000-${String(ruleSeq + 3).padStart(12, "0")}`,
        org_id: null,
        edition_id: pack.editionId,
        rule_key: "claim.late_notice.engineer",
        clause_ref_id: pack.clauseLateId,
        kind: "deadline",
        value_number: 14,
        unit: "calendar_days",
        anchor_event_key: "notice_issued",
        offset_direction: "after",
        responsible_role_key: "engineer",
        responsible_side: "engineer",
        consequence: "deemed_approval",
        requires_contract_value: false,
        version: 1,
        effective_from: null,
        superseded_by_id: null,
        is_system: true,
        alert_thresholds: ALERT_THRESHOLDS.map((days_before) => ({ days_before })),
      });
    }

    addOnce(rules, ...rulesForEdition);

    tmplSeq += 1;
    addOnce(taskTemplates, 
      {
        id: `c0f3000${pack.editionId.slice(8, 9)}-0000-4000-8000-${String(tmplSeq).padStart(12, "0")}`,
        org_id: null,
        edition_id: pack.editionId,
        form_id: pack.formId,
        trigger_event_key: "claim_aware",
        rule_key: "claim.notice.contractor",
        title: "Issue Notice of Claim",
        task_type: "notice",
        target_offset_days: -7,
        owner_role_key: "contractors_rep",
        approver_role_key: "contractors_rep",
        perspective: "contractor",
        is_system: true,
        checklist: [
          { text: "States the event and cites the clause" },
          { text: "Marked as a Notice per contract" },
          { text: "Sent by agreed method; copy filed in Documents" },
        ],
      },
      {
        id: `c0f3001${pack.editionId.slice(8, 9)}-0000-4000-8000-${String(tmplSeq + 1).padStart(12, "0")}`,
        org_id: null,
        edition_id: pack.editionId,
        form_id: pack.formId,
        trigger_event_key: "notice_issued",
        rule_key: "claim.detailed.contractor",
        title: "Submit fully detailed claim",
        task_type: "claim",
        target_offset_days: -7,
        owner_role_key: "contractors_rep",
        approver_role_key: "contractors_rep",
        perspective: "contractor",
        is_system: true,
        checklist: [{ text: "Contemporary records attached" }],
      },
      {
        id: `c0f3002${pack.editionId.slice(8, 9)}-0000-4000-8000-${String(tmplSeq + 2).padStart(12, "0")}`,
        org_id: null,
        edition_id: pack.editionId,
        form_id: pack.formId,
        trigger_event_key: "claim_aware",
        rule_key: "claim.notice.employer",
        title: "Issue Employer's notice of claim",
        task_type: "notice",
        target_offset_days: -7,
        owner_role_key: "employer",
        approver_role_key: "employer",
        perspective: "employer",
        is_system: true,
        checklist: [{ text: "Identify as Notice; served on Contractor" }],
      },
      {
        id: `c0f3003${pack.editionId.slice(8, 9)}-0000-4000-8000-${String(tmplSeq + 3).padStart(12, "0")}`,
        org_id: null,
        edition_id: pack.editionId,
        form_id: pack.formId,
        trigger_event_key: "notice_issued",
        rule_key: "claim.late_notice.engineer",
        title: "Respond to notice of claim (late notice)",
        task_type: "contract_action",
        target_offset_days: 0,
        owner_role_key: "engineer",
        approver_role_key: "engineer",
        perspective: "engineer",
        is_system: true,
        checklist: [{ text: "Confirm notice validity within 14 days" }],
      }
    );
  }

  markSeeded(LIBRARY_FLAG);
  ensureContractLibraryPhase2();
  ensureContractLibraryPhase3();
}

export function listEditionOptions() {
  ensureContractLibrary();
  return listEditions().map((e) => {
    const form = listForms().find((f) => f.id === e.form_id);
    return {
      id: e.id,
      label: `${form?.code ?? "?"} Book ${e.label}`,
      formCode: form?.code ?? "",
      year: e.published_year,
    };
  });
}

export { IDS as CONTRACT_LIBRARY_IDS };