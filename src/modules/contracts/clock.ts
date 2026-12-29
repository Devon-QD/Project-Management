import { formatIsoDate } from "@/lib/format";
import { persistentArray, touch } from "@/lib/persistence/state";
import { listLocalUsers } from "@/lib/auth/local-users";
import { DEFAULT_RULES } from "@/modules/notifications/rules";
import { calendarDaysBetween, todayIsoAst } from "@/modules/contracts/calendar";
import {
  getContract,
  listParties,
  type ContractDeadline,
  type ContractRule,
} from "@/modules/contracts/store";
import { pushNotification } from "@/modules/notifications/store";
import { resolveChannels } from "@/modules/notifications/rules";
import { getProject, listProjectMembers } from "@/modules/projects/store";

function allDeadlines() {
  return persistentArray<ContractDeadline>("contract_deadlines", () => []);
}

function allRules() {
  return persistentArray<ContractRule>("contract_rules", () => []);
}

function thresholdsFor(ruleId: string | null | undefined): number[] {
  if (!ruleId) return [14, 7, 3, 1, 0];
  const rule = allRules().find((r) => r.id === ruleId);
  const t = rule?.alert_thresholds?.map((x) => x.days_before) ?? [];
  return t.length ? t : [14, 7, 3, 1, 0];
}

function alertedList(d: ContractDeadline) {
  if (!Array.isArray(d.alerted)) d.alerted = d.extra?.alerted ?? [];
  d.extra = { ...(d.extra ?? {}), alerted: d.alerted, dates_locked: d.dates_locked };
  return d.alerted;
}

function alertedSet(d: ContractDeadline) {
  return new Set(alertedList(d));
}

function markAlerted(d: ContractDeadline, key: string) {
  const list = alertedList(d);
  if (!list.includes(key)) list.push(key);
  touch("contract_deadlines");
}

function recipients(projectId: string, contractId: string) {
  const memberIds = new Set(listProjectMembers(projectId).map((m) => m.user_id));
  for (const p of listParties(contractId).filter((x) => x.is_our_side && x.user_id)) {
    memberIds.add(p.user_id!);
  }
  return listLocalUsers().filter((u) => memberIds.has(u.id));
}

export async function runContractClock() {
  const today = todayIsoAst();
  let alerts = 0;
  let missed = 0;

  for (const d of allDeadlines()) {
    if (d.status === "superseded" || d.status === "met" || d.status === "waived") {
      continue;
    }
    const project = getProject(d.project_id);
    if (!project || project.status === "completed" || project.status === "cancelled") {
      continue;
    }

    const daysLeft = calendarDaysBetween(today, d.due_date);
    const contract = getContract(d.contract_id);

    if (d.status === "open" && daysLeft < 0) {
      d.status = "missed";
      touch("contract_deadlines");
      missed += 1;
      const eventKey = d.is_ours
        ? "contract.deadline.missed"
        : "contract.deadline.counterparty_missed";
      await notify(d, eventKey, 0, contract?.project_id);
      continue;
    }

    if (d.status !== "open") continue;

    const thresholds = thresholdsFor(d.rule_id);
    const alerted = alertedSet(d);
    for (const before of thresholds) {
      if (daysLeft !== before) continue;
      const key = `upcoming:${before}`;
      if (alerted.has(key)) continue;
      const mandatory =
        d.is_ours &&
        (d.consequence === "time_bar" || d.consequence === "final_and_binding");
      const eventKey =
        before === 0 ? "contract.deadline.due_today" : "contract.deadline.upcoming";
      await notify(d, eventKey, before, contract?.project_id, mandatory);
      markAlerted(d, key);
      alerts += 1;
    }
  }

  return { today, alerts, missed };
}

async function notify(
  d: ContractDeadline,
  eventKey: string,
  daysBefore: number,
  projectId?: string,
  forceMandatory?: boolean
) {
  if (!projectId) return;
  const users = recipients(projectId, d.contract_id);
  const title =
    daysBefore === 0
      ? `Contract deadline today: ${d.rule_key}`
      : `Contract deadline in ${daysBefore}d: ${d.rule_key}`;

  for (const user of users) {
    const rule = DEFAULT_RULES.find((r) => r.event_key === eventKey);
    const mandatoryRule = Boolean(rule?.mandatory);
    const channels = resolveChannels(eventKey, user.id);
    const mandatory =
      forceMandatory ?? mandatoryRule ?? (d.is_ours && d.consequence === "time_bar");
    if (mandatory && channels.length === 0) {
      // mandatory events always in-app
    }
    pushNotification({
      org_id: d.org_id,
      user_id: user.id,
      title,
      body: `Due ${formatIsoDate(d.due_date)}${d.is_ours ? "" : " (counterparty)"}`,
      event_key: eventKey,
      project_id: projectId,
      entity_type: "contract_deadline",
      entity_id: d.id,
      channels: mandatory ? ["in_app", "email", "toast"] : channels,
    });
  }
}