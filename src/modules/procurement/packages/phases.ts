/** TURHCL Master Schedule phases A–H → EdgeProjects package steps. */

export type PhaseId = "A" | "B" | "C" | "D" | "E" | "F" | "G" | "H";

export type StepStatus = "not_started" | "in_progress" | "done" | "na";

export type PhaseStepDef = {
  key: string;
  label: string;
  /** Planned duration in inclusive calendar days (0 = method / N/A-friendly same-day gate). */
  defaultWorkingDays: number;
  notes?: string;
};

export type PhaseDef = {
  id: PhaseId;
  name: string;
  summary: string;
  steps: PhaseStepDef[];
};

export const PROCUREMENT_PHASES: PhaseDef[] = [
  {
    id: "A",
    name: "Planning & Needs",
    summary: "PRF, funds check, strategy, method, ToR/BoQ",
    steps: [
      { key: "a_prf", label: "Requisition (PRF)", defaultWorkingDays: 3 },
      { key: "a_funds", label: "Budget / funds check", defaultWorkingDays: 2 },
      { key: "a_strategy", label: "Procurement strategy", defaultWorkingDays: 5 },
      {
        key: "a_method",
        label: "Method selection",
        defaultWorkingDays: 0,
        notes: "0-duration method gate — mark Done or N/A",
      },
      { key: "a_tor_boq", label: "ToR / BoQ", defaultWorkingDays: 5 },
    ],
  },
  {
    id: "B",
    name: "Solicitation docs",
    summary: "Draft ITT/RFP/RFQ, reviews, AO issue approval",
    steps: [
      { key: "b_draft", label: "Draft ITT / RFP / RFQ", defaultWorkingDays: 7 },
      { key: "b_legal_tech", label: "Legal / technical review", defaultWorkingDays: 5 },
      { key: "b_ao_issue", label: "AO approval to issue", defaultWorkingDays: 3 },
      { key: "b_committee", label: "Committee appointments", defaultWorkingDays: 2 },
    ],
  },
  {
    id: "C",
    name: "Solicitation period",
    summary: "Advertise, tender calendar, clarifications",
    steps: [
      { key: "c_issue", label: "Issue / advertise", defaultWorkingDays: 2 },
      {
        key: "c_tender",
        label: "Tender period",
        defaultWorkingDays: 15,
        notes: "Calendar-day tender period",
      },
      { key: "c_addenda", label: "Clarifications / addenda", defaultWorkingDays: 5 },
    ],
  },
  {
    id: "D",
    name: "Opening & prelim",
    summary: "Opening record, Stage-1 compliance",
    steps: [
      { key: "d_opening", label: "Opening record", defaultWorkingDays: 1 },
      { key: "d_stage1", label: "Stage-1 pass/fail compliance", defaultWorkingDays: 3 },
    ],
  },
  {
    id: "E",
    name: "Evaluation",
    summary: "Scores, clarifications, evaluation report",
    steps: [
      { key: "e_scores", label: "Tech / financial scores", defaultWorkingDays: 7 },
      { key: "e_clarify", label: "Bidder clarifications", defaultWorkingDays: 3 },
      { key: "e_report", label: "Evaluation report", defaultWorkingDays: 3 },
    ],
  },
  {
    id: "F",
    name: "Award decision",
    summary: "Approvals, notice, standstill",
    steps: [
      { key: "f_approvals", label: "PDAC / AO / board approvals", defaultWorkingDays: 5 },
      { key: "f_notice", label: "Notice of decision", defaultWorkingDays: 1 },
      {
        key: "f_standstill",
        label: "Standstill period",
        defaultWorkingDays: 10,
        notes: "Calendar days unless method marks N/A",
      },
    ],
  },
  {
    id: "G",
    name: "Contract formation",
    summary: "Prep, securities, execution, LoA, OPR",
    steps: [
      { key: "g_prep", label: "Contract preparation", defaultWorkingDays: 5 },
      { key: "g_securities", label: "Securities / bonds", defaultWorkingDays: 5 },
      { key: "g_execute", label: "Execution / LoA", defaultWorkingDays: 3 },
      { key: "g_opr", label: "OPR publish", defaultWorkingDays: 2 },
    ],
  },
  {
    id: "H",
    name: "Handover & delivery",
    summary: "Kick-off, delivery to schedule tasks, close-out",
    steps: [
      { key: "h_kickoff", label: "Kick-off meeting", defaultWorkingDays: 1 },
      {
        key: "h_delivery",
        label: "Delivery linked to schedule tasks",
        defaultWorkingDays: 10,
      },
      { key: "h_closeout", label: "Close-out file", defaultWorkingDays: 3 },
    ],
  },
];

export const STEP_STATUS_LABEL: Record<StepStatus, string> = {
  not_started: "Not started",
  in_progress: "In progress",
  done: "Done",
  na: "N/A",
};

export function allStepDefs() {
  return PROCUREMENT_PHASES.flatMap((p) =>
    p.steps.map((s) => ({ phaseId: p.id, ...s }))
  );
}
