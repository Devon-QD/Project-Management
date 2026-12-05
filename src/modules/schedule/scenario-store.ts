import { persistGlobal, persistentArray, touch } from "@/lib/persistence/state";
import { getTask } from "@/modules/tasks/store";

export type ScheduleScenario = {
  id: string;
  org_id: string;
  project_id: string | null;
  master_id: string | null;
  name: string;
  created_by: string;
  created_at: string;
  updated_at: string;
};

export type ScheduleScenarioDate = {
  id: string;
  org_id?: string | null;
  scenario_id: string;
  task_id: string;
  start_date: string;
  end_date: string | null;
};

export type ScenarioOverlay = {
  task_id: string;
  start: string;
  finish: string | null;
  storedStart: string | null;
  storedFinish: string | null;
  wouldMove: boolean;
};

const scenarios: ScheduleScenario[] = persistentArray<ScheduleScenario>(
  "schedule_scenarios",
  () => []
);
const dates: ScheduleScenarioDate[] = persistentArray<ScheduleScenarioDate>(
  "schedule_scenario_dates",
  () => []
);

function kick() {
  touch("schedule_scenarios");
  touch("schedule_scenario_dates");
  persistGlobal().kick?.();
}

function nowIso() {
  return new Date().toISOString();
}

function toIsoDate(value: string | Date | null | undefined) {
  if (value == null) return null;
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  const s = String(value);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
}

export function listScenarioDates(scenarioId: string) {
  return dates.filter((d) => d.scenario_id === scenarioId);
}

export function getDraftScenario(input: {
  org_id: string;
  project_id?: string | null;
  master_id?: string | null;
}) {
  return (
    scenarios.find(
      (s) =>
        s.org_id === input.org_id &&
        (input.master_id
          ? s.master_id === input.master_id
          : s.project_id === input.project_id && !s.master_id)
    ) ?? null
  );
}

export function ensureDraftScenario(input: {
  org_id: string;
  project_id?: string | null;
  master_id?: string | null;
  created_by: string;
  /** Shown in reports ("what-if overlay “Resource levelling”"). */
  name?: string;
}): ScheduleScenario {
  const existing = getDraftScenario(input);
  if (existing) return existing;
  const ts = nowIso();
  const row: ScheduleScenario = {
    id: crypto.randomUUID(),
    org_id: input.org_id,
    project_id: input.project_id ?? null,
    master_id: input.master_id ?? null,
    name: input.name?.trim() || "What-if",
    created_by: input.created_by,
    created_at: ts,
    updated_at: ts,
  };
  scenarios.push(row);
  kick();
  return row;
}

export function setScenarioDate(input: {
  scenario_id: string;
  task_id: string;
  start_date: string;
  end_date: string | null;
}) {
  const scenario = scenarios.find((s) => s.id === input.scenario_id);
  if (!scenario) return null;
  const start = toIsoDate(input.start_date);
  const end = toIsoDate(input.end_date);
  if (!start) return null;
  const existing = dates.find(
    (d) => d.scenario_id === input.scenario_id && d.task_id === input.task_id
  );
  if (existing) {
    existing.start_date = start;
    existing.end_date = end;
    existing.org_id = existing.org_id ?? scenario.org_id;
  } else {
    dates.push({
      id: crypto.randomUUID(),
      org_id: scenario.org_id,
      scenario_id: input.scenario_id,
      task_id: input.task_id,
      start_date: start,
      end_date: end,
    });
  }
  scenario.updated_at = nowIso();
  kick();
  return listScenarioDates(input.scenario_id);
}

export function overlayForScenario(scenarioId: string): ScenarioOverlay[] {
  return listScenarioDates(scenarioId).map((d) => {
    const task = getTask(d.task_id);
    const storedStart = toIsoDate(task?.start_date);
    const storedFinish = toIsoDate(task?.end_date);
    const start = toIsoDate(d.start_date)!;
    const finish = toIsoDate(d.end_date);
    return {
      task_id: d.task_id,
      start,
      finish,
      storedStart,
      storedFinish,
      wouldMove: storedStart !== start || storedFinish !== finish,
    };
  });
}

export function discardScenario(scenarioId: string) {
  const si = scenarios.findIndex((s) => s.id === scenarioId);
  if (si < 0) return false;
  for (let i = dates.length - 1; i >= 0; i--) {
    if (dates[i]!.scenario_id === scenarioId) dates.splice(i, 1);
  }
  scenarios.splice(si, 1);
  kick();
  return true;
}

export function scenarioView(scenarioId: string) {
  const scenario = scenarios.find((s) => s.id === scenarioId) ?? null;
  if (!scenario) return null;
  return {
    scenario,
    overlay: overlayForScenario(scenarioId),
  };
}
