import { DEMO_ORG_ID } from "@/lib/permissions";
import { LOCAL_USERS } from "@/lib/auth/local-users";
import { isSeeded, markSeeded, skipDemoSeed } from "@/lib/persistence/state";
import {
  _seedProject,
  BLANK_TEMPLATE_ID,
  getProject,
  listTemplates,
  type Project,
  type ProjectMember,
} from "@/modules/projects/store";
import { _seedTasks, type Task } from "@/modules/tasks/store";
import { CONTRACT_LIBRARY_IDS, ensureContractLibrary } from "@/modules/contracts/library";
import { onClaimAware } from "@/modules/contracts/task-generator";
import {
  getContract,
  getContractRoleByKey,
  upsertClaim,
  upsertContract,
  upsertParty,
} from "@/modules/contracts/store";
import {
  draftCertificateFromStatement,
  grantExtensionOfTime,
  onSecurityRecorded,
  onVariationInstructed,
} from "@/modules/contracts/money";
import { createChangeOrder } from "@/modules/field-control/store";
import { createPayApp, submitPayApp, getPayApp } from "@/modules/scale/store";

const DEMO_PROJECT_ID = "00000000-0000-4000-8000-000000000501";
const DEMO_BLANK_PROJECT_ID = "00000000-0000-4000-8000-000000000502";

const DEMO_SEED_FLAG = "demo.projects";
const DEMO_CONTRACT_ID = "c0fdemo1-0000-4000-8000-000000000001";
const FIDIC_DEMO_FLAG = "demo.fidic";
const FIDIC_PHASE2_FLAG = "demo.fidic-phase2";

/**
 * Idempotent local demo seed for Phase 1.16 / E2E. Runs once on a first-empty
 * database. If Postgres / `.data` already has live rows, this is a no-op
 * (`skipDemoSeed` + demo-seed mode) so a rebuild, restart, or feature QA
 * never inserts CHAG-01 / BLANK-01 / QSL / CAP / CMU / DEMO sample rows.
 */
export function ensureDemoSeed() {
  if (skipDemoSeed(DEMO_SEED_FLAG)) return DEMO_PROJECT_ID;
  console.log("[persistence] inserting first-empty demo seed (CHAG-01)");

  // Templates live in the projects store module; assert blank is wired.
  if (!listTemplates().some((t) => t.id === BLANK_TEMPLATE_ID)) {
    throw new Error("Custom / blank template missing from store seed");
  }

  const pm = LOCAL_USERS.find((u) => u.role_name === "Project Manager")!;
  const site = LOCAL_USERS.find((u) => u.role_name === "Site Staff")!;

  if (!getProject(DEMO_PROJECT_ID)) {
    const project: Project = {
      id: DEMO_PROJECT_ID,
      org_id: DEMO_ORG_ID,
      code: "CHAG-01",
      name: "Chaguaramas Jetty Upgrade",
      description: "Demo renovation for Phase 1 acceptance.",
      status: "active",
      client_company_id: "00000000-0000-4000-8000-000000000301",
      template_id: "00000000-0000-4000-8000-000000000401",
      start_date: "2026-01-06",
      end_date: "2026-04-30",
      health: "green",
      procurement_enabled: true,
      procurement_on_schedule: true,
      custom_fields: { contract_no: "CDA-2026-01", ward: "Diego Martin" },
      created_by: pm.id,
      version: 1,
      deleted_at: null,
    };

    const members: ProjectMember[] = [
      {
        id: "00000000-0000-4000-8000-000000000511",
        project_id: DEMO_PROJECT_ID,
        user_id: pm.id,
        user_name: pm.full_name,
        project_role: "pm",
      },
      {
        id: "00000000-0000-4000-8000-000000000512",
        project_id: DEMO_PROJECT_ID,
        user_id: site.id,
        user_name: site.full_name,
        project_role: "member",
      },
    ];

    const taskDefs: {
      title: string;
      start: string;
      end: string;
      status: Task["status"];
      progress: number;
    }[] = [
      {
        title: "Mobilisation",
        start: "2026-01-06",
        end: "2026-01-10",
        status: "done",
        progress: 100,
      },
      {
        title: "Strip-out",
        start: "2026-01-11",
        end: "2026-01-24",
        status: "in_progress",
        progress: 40,
      },
      {
        title: "Structural works",
        start: "2026-01-25",
        end: "2026-02-20",
        status: "todo",
        progress: 0,
      },
      {
        title: "MEP first fix",
        start: "2026-02-21",
        end: "2026-03-10",
        status: "todo",
        progress: 0,
      },
      {
        title: "Finishes",
        start: "2026-03-11",
        end: "2026-04-10",
        status: "todo",
        progress: 0,
      },
      {
        title: "Handover",
        start: "2026-04-11",
        end: "2026-04-30",
        status: "todo",
        progress: 0,
      },
    ];

    const tasks: Task[] = [];
    for (let i = 0; i < taskDefs.length; i++) {
      const def = taskDefs[i]!;
      tasks.push({
        id: `00000000-0000-4000-8000-00000000052${i}`,
        org_id: DEMO_ORG_ID,
        project_id: DEMO_PROJECT_ID,
        title: def.title,
        description: "",
        status: def.status,
        priority: "medium",
        assignee_id: i === 1 ? site.id : pm.id,
        assignee_name: i === 1 ? site.full_name : pm.full_name,
        start_date: def.start,
        end_date: def.end,
        progress: def.progress,
        parent_id: null,
        dependencies:
          i > 0 ? [{ depends_on_task_id: tasks[i - 1]!.id, type: "FS", lag_days: 0 }] : [],
        checklist: [],
        version: 1,
        deleted_at: null,
        updated_at: new Date().toISOString(),
      });
    }

    _seedProject(project, members);
    _seedTasks(tasks);
  }

  // Empty Custom / blank demo — proves no preset WBS; tasks added via UI.
  if (!getProject(DEMO_BLANK_PROJECT_ID)) {
    const blank: Project = {
      id: DEMO_BLANK_PROJECT_ID,
      org_id: DEMO_ORG_ID,
      code: "BLANK-01",
      name: "Custom blank demo",
      description: "Started from Custom / blank with no preset tasks.",
      status: "active",
      client_company_id: null,
      template_id: BLANK_TEMPLATE_ID,
      start_date: null,
      end_date: null,
      health: "green",
      custom_fields: {},
      created_by: pm.id,
      version: 1,
      deleted_at: null,
    };
    _seedProject(blank, [
      {
        id: "00000000-0000-4000-8000-000000000513",
        project_id: DEMO_BLANK_PROJECT_ID,
        user_id: pm.id,
        user_name: pm.full_name,
        project_role: "pm",
      },
    ]);
  }

  markSeeded(DEMO_SEED_FLAG);
  return DEMO_PROJECT_ID;
}

/** Additive seed for existing databases that predated FIDIC MVP. */
export function ensureDemoFidicContract() {
  if (isSeeded(FIDIC_DEMO_FLAG)) {
    ensureDemoFidicPhase2();
    return;
  }
  if (skipDemoSeed(FIDIC_DEMO_FLAG)) {
    markSeeded(FIDIC_PHASE2_FLAG);
    return;
  }
  if (!getProject(DEMO_PROJECT_ID)) return;

  const pm = LOCAL_USERS.find((u) => u.role_name === "Project Manager")!;

  upsertContract({
    id: DEMO_CONTRACT_ID,
    org_id: DEMO_ORG_ID,
    project_id: DEMO_PROJECT_ID,
    edition_id: CONTRACT_LIBRARY_IDS.red2017,
    our_side: "contractor",
    default_view_key: "claims",
    reference: "MC-01",
    title: "Main contract (FIDIC Red 2017)",
    loa_date: "2026-01-02",
    commencement_date: "2026-01-06",
    time_for_completion_days: 120,
    accepted_contract_amount: 2_500_000,
    currency: "TTD",
    is_primary: true,
    status: "active",
    locked_at: null,
    locked_by: null,
  });
  const repRole = getContractRoleByKey("contractors_rep");
  if (repRole) {
    upsertParty({
      id: "c0fdemo2-0000-4000-8000-000000000001",
      org_id: DEMO_ORG_ID,
      contract_id: DEMO_CONTRACT_ID,
      role_id: repRole.id,
      user_id: pm.id,
      company_id: null,
      contact_id: null,
      is_our_side: true,
      landing_view_key: null,
      valid_from: "2026-01-06",
      valid_to: null,
      delegated_from_id: null,
      authority_notes: pm.full_name,
    });
  }
  const demoClaim = {
    id: "c0fdemo3-0000-4000-8000-000000000001",
    org_id: DEMO_ORG_ID,
    contract_id: DEMO_CONTRACT_ID,
    project_id: DEMO_PROJECT_ID,
    number: "CLM-001",
    claimant: "contractor" as const,
    kind: "both" as const,
    event_summary: "Engineer instruction delayed access to jetty",
    aware_date: "2026-11-20",
    notice_id: null,
    detailed_submitted_at: null,
    is_continuing: false,
    status: "open",
    claimed_amount_base: null,
    claimed_days: 14,
    agreed_amount_base: null,
    agreed_days: null,
    cost_code_id: null,
    section_id: null,
  };
  upsertClaim(demoClaim);
  onClaimAware(demoClaim);
  markSeeded(FIDIC_DEMO_FLAG);
  ensureDemoFidicPhase2();
}

/** Additive Phase 2 demo: Statement, variation, EOT, security. */
export function ensureDemoFidicPhase2() {
  if (skipDemoSeed(FIDIC_PHASE2_FLAG)) return;
  ensureContractLibrary();
  const contract = getContract(DEMO_CONTRACT_ID);
  if (!contract) return;

  const statement = createPayApp({
    org_id: DEMO_ORG_ID,
    project_id: DEMO_PROJECT_ID,
    period: "2026-11",
    amount_base: 180_000,
    retention_pct: 0.1,
    contract_id: contract.id,
    statement_kind: "interim",
    period_end: "2026-11-30",
    currency: "TTD",
  });
  submitPayApp(statement.id, "2026-11-25");
  draftCertificateFromStatement({
    contract,
    statement: getPayApp(statement.id) ?? statement,
    orgId: DEMO_ORG_ID,
    kind: "interim",
  });

  const variation = createChangeOrder({
    org_id: DEMO_ORG_ID,
    project_id: DEMO_PROJECT_ID,
    title: "Jetty fender upgrade",
    amount_base: 42_000,
    schedule_impact_days: 7,
    contract_id: contract.id,
    variation_kind: "instruction",
    instructed_at: "2026-11-18",
    instructed_by_role_key: "engineer",
  });
  onVariationInstructed({
    contract,
    variation,
    orgId: DEMO_ORG_ID,
    instructedAt: "2026-11-18",
  });

  grantExtensionOfTime({
    contract,
    orgId: DEMO_ORG_ID,
    daysGranted: 21,
    approvedAt: "2026-11-22",
    notes: "Linked to jetty access delay",
  });

  onSecurityRecorded({
    contract,
    orgId: DEMO_ORG_ID,
    security: {
      id: "c0fdemo4-0000-4000-8000-000000000001",
      org_id: DEMO_ORG_ID,
      contract_id: contract.id,
      project_id: DEMO_PROJECT_ID,
      kind: "performance",
      issuer_company_id: null,
      issuer_name: "Republic Bank",
      amount: 250_000,
      currency: "TTD",
      issued_at: "2026-01-10",
      required_by: "2026-01-30",
      expires_at: "2027-01-15",
      released_at: null,
      document_id: null,
      status: "active",
    },
  });

  markSeeded(FIDIC_PHASE2_FLAG);
}

export { DEMO_PROJECT_ID, DEMO_BLANK_PROJECT_ID, BLANK_TEMPLATE_ID };
