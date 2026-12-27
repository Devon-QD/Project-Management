import { persistentArray, touch } from "@/lib/persistence/state";

export type ContractOurSide = "contractor" | "employer" | "engineer";

export type ProjectContract = {
  id: string;
  org_id: string;
  project_id: string;
  edition_id: string;
  our_side: ContractOurSide;
  our_side_changed_at?: string | null;
  default_view_key?: string | null;
  reference: string;
  title: string;
  employer_company_id?: string | null;
  contractor_company_id?: string | null;
  engineer_company_id?: string | null;
  loa_date?: string | null;
  contract_agreement_date?: string | null;
  base_date?: string | null;
  commencement_date?: string | null;
  time_for_completion_days?: number | null;
  accepted_contract_amount?: number | null;
  currency?: string | null;
  is_primary: boolean;
  status: "draft" | "active" | "completed" | "closed";
  locked_at?: string | null;
  locked_by?: string | null;
};

export type ProjectContractParameter = {
  id: string;
  org_id: string;
  contract_id: string;
  rule_key: string;
  rule_id?: string | null;
  section_id?: string | null;
  value_number?: number | null;
  value_text?: string | null;
  unit?: string | null;
  source: "contract_data" | "particular_conditions" | "addendum" | "confirmed_default";
  pc_reference?: string | null;
  effective_from?: string | null;
  confirmed_by?: string | null;
  confirmed_at?: string | null;
  superseded_by_id?: string | null;
};

export type ProjectContractParty = {
  id: string;
  org_id: string;
  contract_id: string;
  role_id: string;
  user_id?: string | null;
  company_id?: string | null;
  contact_id?: string | null;
  is_our_side: boolean;
  landing_view_key?: string | null;
  valid_from?: string | null;
  valid_to?: string | null;
  delegated_from_id?: string | null;
  authority_notes?: string | null;
};

export type ContractNotice = {
  id: string;
  org_id: string;
  contract_id: string;
  project_id: string;
  number: string;
  direction: "issued" | "received";
  from_role_key?: string | null;
  to_role_key?: string | null;
  notice_type: string;
  clause_ref_id?: string | null;
  subject: string;
  issued_at?: string | null;
  received_at?: string | null;
  method?: string | null;
  document_id?: string | null;
  response_due_at?: string | null;
  responded_at?: string | null;
  claim_id?: string | null;
  status: string;
};

export type ContractClaim = {
  id: string;
  org_id: string;
  contract_id: string;
  project_id: string;
  number: string;
  claimant: "contractor" | "employer";
  kind: "time" | "money" | "both";
  event_summary: string;
  aware_date: string;
  notice_id?: string | null;
  detailed_submitted_at?: string | null;
  is_continuing?: boolean;
  status: string;
  claimed_amount_base?: number | null;
  claimed_days?: number | null;
  agreed_amount_base?: number | null;
  agreed_days?: number | null;
  cost_code_id?: string | null;
  section_id?: string | null;
};

export type ContractDeadline = {
  id: string;
  org_id: string;
  contract_id: string;
  project_id: string;
  source_type: string;
  source_id: string;
  rule_key: string;
  rule_id?: string | null;
  parameter_id?: string | null;
  clause_ref_id?: string | null;
  anchor_date: string;
  due_date: string;
  responsible_role_key?: string | null;
  responsible_side?: string | null;
  is_ours: boolean;
  consequence?: string | null;
  status: "open" | "met" | "missed" | "waived" | "superseded";
  met_at?: string | null;
  waived_reason?: string | null;
  computed_from?: Record<string, unknown>;
  superseded_by_id?: string | null;
  dates_locked?: boolean;
  /** Threshold keys already sent — first-class column, not extra jsonb. */
  alerted?: string[];
  /** Read-model cache of dates_locked + alerted. */
  extra?: { alerted?: string[]; dates_locked?: boolean };
};

export type TaskContractLink = {
  id: string;
  org_id?: string | null;
  task_id: string;
  entity_type: string;
  entity_id: string;
  relation: string;
};

export type ContractCompletionDate = {
  id: string;
  org_id: string;
  contract_id: string;
  project_id: string;
  section_id?: string | null;
  claim_id?: string | null;
  change_order_id?: string | null;
  number: string;
  days_granted: number;
  new_completion_date: string;
  approved_at: string;
  baseline_id?: string | null;
  notes?: string | null;
};

export type CertificateLine = {
  line_type: string;
  source_type?: string | null;
  source_id?: string | null;
  description: string;
  amount_base: number;
};

export type ContractPaymentCertificate = {
  id: string;
  org_id: string;
  contract_id: string;
  project_id: string;
  statement_id?: string | null;
  kind: "advance" | "interim" | "completion" | "final";
  number: string;
  statement_received_at?: string | null;
  certify_due_at?: string | null;
  certified_at?: string | null;
  amount_certified_base: number;
  retention_base: number;
  advance_recovery_base: number;
  delay_damages_base: number;
  pay_due_at?: string | null;
  paid_at?: string | null;
  paid_amount_base?: number | null;
  currency: string;
  status: "draft" | "certified" | "paid";
  lines?: CertificateLine[];
};

export type ContractSecurity = {
  id: string;
  org_id: string;
  contract_id: string;
  project_id: string;
  kind:
    | "performance"
    | "advance_payment"
    | "retention"
    | "parent_guarantee"
    | "insurance";
  issuer_company_id?: string | null;
  issuer_name?: string | null;
  amount: number;
  currency: string;
  issued_at?: string | null;
  required_by?: string | null;
  expires_at?: string | null;
  released_at?: string | null;
  document_id?: string | null;
  status: "active" | "expired" | "released";
};

export type ContractRule = {
  id: string;
  org_id?: string | null;
  edition_id: string;
  rule_key: string;
  clause_ref_id?: string | null;
  kind: string;
  value_number?: number | null;
  value_text?: string | null;
  unit?: string | null;
  anchor_event_key: string;
  offset_direction: "after" | "before";
  responsible_role_key?: string | null;
  responsible_side?: string | null;
  consequence?: string | null;
  requires_contract_value?: boolean;
  version: number;
  effective_from?: string | null;
  superseded_by_id?: string | null;
  is_system?: boolean;
  alert_thresholds?: { days_before: number }[];
};

export type ContractEdition = {
  id: string;
  org_id?: string | null;
  form_id: string;
  label: string;
  published_year: number;
  status: string;
  day_basis: string;
  notes?: string | null;
};

export type ContractForm = {
  id: string;
  org_id?: string | null;
  family_id: string;
  code: string;
  name: string;
  admin_role_key: string;
  design_responsibility: string;
  is_system?: boolean;
};

export type ContractClauseRef = {
  id: string;
  org_id?: string | null;
  edition_id: string;
  clause_ref: string;
  descriptor: string;
  topic: string;
};

export type ContractTaskTemplate = {
  id: string;
  org_id?: string | null;
  edition_id?: string | null;
  form_id?: string | null;
  trigger_event_key: string;
  rule_key: string;
  title: string;
  task_type: string;
  target_offset_days?: number | null;
  owner_role_key?: string | null;
  approver_role_key?: string | null;
  perspective: "contractor" | "employer" | "engineer" | "any";
  is_system?: boolean;
  checklist?: { text: string }[];
};

export type ContractRole = {
  id: string;
  key: string;
  label: string;
  side: string;
};

export type ContractCompletionEvent = {
  id: string;
  org_id: string;
  contract_id: string;
  project_id: string;
  kind: "application" | "taking_over" | "deemed_taking_over";
  number: string;
  applied_at: string | null;
  issued_at: string | null;
  clause_ref: string;
  status: "applied" | "issued" | "deemed";
  notes: string | null;
};

export type ContractDnp = {
  id: string;
  org_id: string;
  contract_id: string;
  project_id: string;
  taking_over_id: string;
  start_date: string;
  duration_days: number;
  expires_at: string;
  performance_cert_due_at: string | null;
  performance_cert_issued_at: string | null;
  status: "running" | "expired" | "certified";
  clause_ref: string;
};

export type ContractDispute = {
  id: string;
  org_id: string;
  contract_id: string;
  project_id: string;
  number: string;
  kind: "dab" | "daab";
  clause_ref: string;
  subject: string;
  referred_at: string;
  decision_due_at: string;
  decided_at: string | null;
  nod_due_at: string | null;
  nod_issued_at: string | null;
  amicable_until: string | null;
  status: "referred" | "decided" | "nod" | "amicable" | "closed";
};

function mem() {
  return {
    families: persistentArray("contract_families", () => []),
    forms: persistentArray<ContractForm>("contract_forms", () => []),
    editions: persistentArray<ContractEdition>("contract_editions", () => []),
    clauseRefs: persistentArray<ContractClauseRef>("contract_clause_refs", () => []),
    eventTypes: persistentArray("contract_event_types", () => []),
    rules: persistentArray<ContractRule>("contract_rules", () => []),
    roles: persistentArray<ContractRole>("contract_roles", () => []),
    formRoles: persistentArray("contract_form_roles", () => []),
    taskTemplates: persistentArray<ContractTaskTemplate>(
      "contract_task_templates",
      () => []
    ),
    contracts: persistentArray<ProjectContract>("project_contracts", () => []),
    parameters: persistentArray<ProjectContractParameter>(
      "project_contract_parameters",
      () => []
    ),
    parties: persistentArray<ProjectContractParty>("project_contract_parties", () => []),
    notices: persistentArray<ContractNotice>("contract_notices", () => []),
    claims: persistentArray<ContractClaim>("contract_claims", () => []),
    deadlines: persistentArray<ContractDeadline>("contract_deadlines", () => []),
    taskLinks: persistentArray<TaskContractLink>("task_contract_links", () => []),
    completionDates: persistentArray<ContractCompletionDate>(
      "contract_completion_dates",
      () => []
    ),
    certificates: persistentArray<ContractPaymentCertificate>(
      "contract_payment_certificates",
      () => []
    ),
    securities: persistentArray<ContractSecurity>("contract_securities", () => []),
    completionEvents: persistentArray<ContractCompletionEvent>(
      "contract_completion_events",
      () => []
    ),
    dnps: persistentArray<ContractDnp>("contract_dnps", () => []),
    disputes: persistentArray<ContractDispute>("contract_disputes", () => []),
  };
}

export function listEditions() {
  return [...mem().editions];
}

export function listForms() {
  return [...mem().forms];
}

export function getEdition(id: string) {
  return mem().editions.find((e) => e.id === id) ?? null;
}

export function listRules(editionId: string) {
  return mem().rules.filter(
    (r) => r.edition_id === editionId && !r.superseded_by_id
  );
}

export function getRule(ruleId: string) {
  return mem().rules.find((r) => r.id === ruleId) ?? null;
}

export function listClauseRefs(editionId: string) {
  return mem().clauseRefs.filter((c) => c.edition_id === editionId);
}

export function listTaskTemplates(editionId?: string | null) {
  return mem().taskTemplates.filter(
    (t) => !t.edition_id || t.edition_id === editionId
  );
}

export function listContractRoles() {
  return [...mem().roles];
}

export function getContractRoleByKey(key: string) {
  return mem().roles.find((r) => r.key === key) ?? null;
}

export function getPrimaryContract(projectId: string) {
  return (
    mem().contracts.find(
      (c) => c.project_id === projectId && c.is_primary && c.status !== "closed"
    ) ?? null
  );
}

export function getContract(id: string) {
  return mem().contracts.find((c) => c.id === id) ?? null;
}

export function listContracts(projectId: string) {
  return mem().contracts.filter((c) => c.project_id === projectId);
}

export function listParameters(contractId: string) {
  return mem().parameters.filter(
    (p) => p.contract_id === contractId && !p.superseded_by_id
  );
}

export function listParties(contractId: string) {
  return mem().parties.filter((p) => p.contract_id === contractId);
}

export function listClaims(projectId: string, contractId?: string) {
  return mem().claims.filter(
    (c) =>
      c.project_id === projectId && (!contractId || c.contract_id === contractId)
  );
}

export function getClaim(id: string) {
  return mem().claims.find((c) => c.id === id) ?? null;
}

export function getDeadline(id: string) {
  return mem().deadlines.find((d) => d.id === id) ?? null;
}

export function listNotices(projectId: string, contractId?: string) {
  return mem().notices.filter(
    (n) =>
      n.project_id === projectId && (!contractId || n.contract_id === contractId)
  );
}

export function listDeadlines(contractId: string, onlyOpen = false) {
  return mem().deadlines.filter(
    (d) =>
      d.contract_id === contractId &&
      (!onlyOpen || d.status === "open" || d.status === "missed")
  );
}

export function listProjectDeadlines(projectId: string) {
  return mem().deadlines.filter((d) => d.project_id === projectId);
}

export function upsertContract(row: ProjectContract) {
  const rows = mem().contracts;
  const i = rows.findIndex((c) => c.id === row.id);
  if (i >= 0) rows[i] = row;
  else rows.push(row);
  touch("project_contracts");
  return row;
}

export function upsertParameter(row: ProjectContractParameter) {
  const rows = mem().parameters;
  const i = rows.findIndex((p) => p.id === row.id);
  if (i >= 0) rows[i] = row;
  else rows.push(row);
  touch("project_contract_parameters");
  return row;
}

export function upsertParty(row: ProjectContractParty) {
  const rows = mem().parties;
  const i = rows.findIndex((p) => p.id === row.id);
  if (i >= 0) rows[i] = row;
  else rows.push(row);
  touch("project_contract_parties");
  return row;
}

export function upsertClaim(row: ContractClaim) {
  const rows = mem().claims;
  const i = rows.findIndex((c) => c.id === row.id);
  if (i >= 0) rows[i] = row;
  else rows.push(row);
  touch("contract_claims");
  return row;
}

export function upsertNotice(row: ContractNotice) {
  const rows = mem().notices;
  const i = rows.findIndex((n) => n.id === row.id);
  if (i >= 0) rows[i] = row;
  else rows.push(row);
  touch("contract_notices");
  return row;
}

export function upsertDeadline(row: ContractDeadline) {
  const rows = mem().deadlines;
  const i = rows.findIndex((d) => d.id === row.id);
  if (i >= 0) rows[i] = row;
  else rows.push(row);
  touch("contract_deadlines");
  return row;
}

export function upsertTaskLink(row: TaskContractLink) {
  const rows = mem().taskLinks;
  const i = rows.findIndex((l) => l.id === row.id);
  if (i >= 0) rows[i] = row;
  else rows.push(row);
  touch("task_contract_links");
  return row;
}

export function findOpenDeadline(
  contractId: string,
  sourceType: string,
  sourceId: string,
  ruleKey: string
) {
  return (
    mem().deadlines.find(
      (d) =>
        d.contract_id === contractId &&
        d.source_type === sourceType &&
        d.source_id === sourceId &&
        d.rule_key === ruleKey &&
        d.status === "open"
    ) ?? null
  );
}

export function listCompletionDates(contractId: string) {
  return mem().completionDates.filter((r) => r.contract_id === contractId);
}

export function upsertCompletionDate(row: ContractCompletionDate) {
  const rows = mem().completionDates;
  const i = rows.findIndex((r) => r.id === row.id);
  if (i >= 0) rows[i] = row;
  else rows.push(row);
  touch("contract_completion_dates");
  return row;
}

export function listCertificates(projectId: string, contractId?: string) {
  return mem().certificates.filter(
    (c) =>
      c.project_id === projectId && (!contractId || c.contract_id === contractId)
  );
}

export function getCertificate(id: string) {
  return mem().certificates.find((c) => c.id === id) ?? null;
}

export function upsertCertificate(row: ContractPaymentCertificate) {
  const rows = mem().certificates;
  const i = rows.findIndex((c) => c.id === row.id);
  if (i >= 0) rows[i] = row;
  else rows.push(row);
  touch("contract_payment_certificates");
  return row;
}

export function listSecurities(projectId: string, contractId?: string) {
  return mem().securities.filter(
    (s) =>
      s.project_id === projectId && (!contractId || s.contract_id === contractId)
  );
}

export function upsertSecurity(row: ContractSecurity) {
  const rows = mem().securities;
  const i = rows.findIndex((s) => s.id === row.id);
  if (i >= 0) rows[i] = row;
  else rows.push(row);
  touch("contract_securities");
  return row;
}

export function certificateNetDue(c: ContractPaymentCertificate) {
  return (
    c.amount_certified_base -
    c.retention_base -
    c.advance_recovery_base -
    c.delay_damages_base
  );
}

export function listCompletionEvents(projectId: string, contractId?: string) {
  return mem().completionEvents.filter(
    (r) =>
      r.project_id === projectId && (!contractId || r.contract_id === contractId)
  );
}

export function upsertCompletionEvent(row: ContractCompletionEvent) {
  const rows = mem().completionEvents;
  const i = rows.findIndex((r) => r.id === row.id);
  if (i >= 0) rows[i] = row;
  else rows.push(row);
  touch("contract_completion_events");
  return row;
}

export function listDnps(projectId: string, contractId?: string) {
  return mem().dnps.filter(
    (r) =>
      r.project_id === projectId && (!contractId || r.contract_id === contractId)
  );
}

export function upsertDnp(row: ContractDnp) {
  const rows = mem().dnps;
  const i = rows.findIndex((r) => r.id === row.id);
  if (i >= 0) rows[i] = row;
  else rows.push(row);
  touch("contract_dnps");
  return row;
}

export function listDisputes(projectId: string, contractId?: string) {
  return mem().disputes.filter(
    (r) =>
      r.project_id === projectId && (!contractId || r.contract_id === contractId)
  );
}

export function upsertDispute(row: ContractDispute) {
  const rows = mem().disputes;
  const i = rows.findIndex((r) => r.id === row.id);
  if (i >= 0) rows[i] = row;
  else rows.push(row);
  touch("contract_disputes");
  return row;
}