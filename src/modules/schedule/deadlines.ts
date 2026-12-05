import { getDeadline, type ContractDeadline } from "@/modules/contracts/store";

/**
 * Follow a superseded contract deadline to the one that replaced it. A
 * waived deadline no longer applies, so it gives no date.
 */
function liveContractDeadline(id: string): ContractDeadline | null {
  let row = getDeadline(id);
  for (let hops = 0; row && hops < 10; hops++) {
    if (row.status === "superseded" && row.superseded_by_id) {
      const next = getDeadline(row.superseded_by_id);
      if (!next) break;
      row = next;
      continue;
    }
    break;
  }
  if (!row || row.status === "waived") return null;
  return row;
}

/**
 * Task id → its contract deadline's due date, for tasks generated from a
 * contract deadline (`contract_deadline_id`). Feeds `deadlineOf`, which
 * labels these "from contract".
 */
export function contractDeadlineDates(
  tasks: readonly { id: string; contract_deadline_id?: string | null }[]
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const t of tasks) {
    if (!t.contract_deadline_id) continue;
    const due = liveContractDeadline(t.contract_deadline_id)?.due_date;
    if (due && /^\d{4}-\d{2}-\d{2}/.test(due)) out[t.id] = due.slice(0, 10);
  }
  return out;
}
