import { addCalendarDays } from "@/modules/contracts/calendar";
import { currentTimeForCompletion } from "@/modules/contracts/money";
import {
  listCompletionDates,
  listCompletionEvents,
  listDnps,
  type ProjectContract,
} from "@/modules/contracts/store";

export type ContractMilestone = {
  id: string;
  label: string;
  date: string;
  kind: "commencement" | "completion" | "eot";
};

export function contractMilestones(contract: ProjectContract | null): ContractMilestone[] {
  if (!contract?.commencement_date) return [];
  const out: ContractMilestone[] = [
    {
      id: `${contract.id}-commencement`,
      label: "Commencement (contract)",
      date: contract.commencement_date,
      kind: "commencement",
    },
  ];
  if (contract.time_for_completion_days) {
    out.push({
      id: `${contract.id}-completion`,
      label: "Time for Completion (original)",
      date: addCalendarDays(
        contract.commencement_date,
        contract.time_for_completion_days
      ),
      kind: "completion",
    });
  }
  for (const eot of listCompletionDates(contract.id)) {
    out.push({
      id: eot.id,
      label: `${eot.number} (+${eot.days_granted} d)`,
      date: eot.new_completion_date,
      kind: "eot",
    });
  }
  const current = currentTimeForCompletion(contract);
  if (current.currentDate && current.grantedDays > 0) {
    out.push({
      id: `${contract.id}-current-completion`,
      label: "Time for Completion (current)",
      date: current.currentDate,
      kind: "completion",
    });
  }
  for (const e of listCompletionEvents(contract.project_id, contract.id)) {
    if (!e.issued_at) continue;
    out.push({
      id: e.id,
      label: `TOC ${e.number}`,
      date: e.issued_at,
      kind: "completion",
    });
  }
  for (const d of listDnps(contract.project_id, contract.id)) {
    out.push({
      id: d.id,
      label: "DNP ends",
      date: d.expires_at,
      kind: "completion",
    });
  }
  return out;
}