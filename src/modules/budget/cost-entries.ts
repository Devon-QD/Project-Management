import { randomUUID } from "node:crypto";
import { dismissLinkedNotices } from "@/modules/notifications/dismiss";

import { adjustActual, requireCostCode } from "@/modules/budget/store";
import { memoryRepo } from "@/lib/persistence/repo";
import { persistentArray, touch } from "@/lib/persistence/state";

export type CostEntry = {
  id: string;
  org_id: string;
  project_id: string;
  cost_code_id: string;
  amount_base: number;
  description: string;
  entry_date: string;
  po_id: string | null;
  /** The approved timesheet row this cost came from. */
  timesheet_id?: string | null;
  updated_at?: string | null;
};

export type ForecastLine = {
  id: string;
  project_id: string;
  cost_code_id: string;
  forecast_base: number;
  as_of: string;
};

const entries: CostEntry[] = persistentArray<CostEntry>("cost_entries", () => []);
const forecasts: ForecastLine[] = persistentArray<ForecastLine>("forecast_lines", () => []);
const costEntryRepo = memoryRepo(entries, "cost_entries");
const forecastRepo = memoryRepo(forecasts, "forecast_lines");

export function addCostEntry(input: Omit<CostEntry, "id">) {
  requireCostCode(input.cost_code_id);
  const row: CostEntry = {
    ...input,
    id: randomUUID(),
    updated_at: new Date().toISOString(),
  };
  costEntryRepo.create(row);
  adjustActual(input.project_id, input.cost_code_id, input.amount_base);
  return row;
}

export function listCostEntries(projectId: string) {
  return costEntryRepo.list((e) => e.project_id === projectId);
}

export function getCostEntry(id: string) {
  return costEntryRepo.get(id);
}

export function updateCostEntry(
  id: string,
  patch: {
    description?: string;
    amount_base?: number;
    cost_code_id?: string;
    entry_date?: string;
  }
) {
  const existing = costEntryRepo.get(id);
  if (!existing) return null;
  if (patch.cost_code_id) requireCostCode(patch.cost_code_id);
  const nextCode = patch.cost_code_id ?? existing.cost_code_id;
  const nextAmount = patch.amount_base ?? existing.amount_base;
  if (
    nextCode !== existing.cost_code_id ||
    nextAmount !== existing.amount_base
  ) {
    adjustActual(existing.project_id, existing.cost_code_id, -existing.amount_base);
    adjustActual(existing.project_id, nextCode, nextAmount);
    touch("budget_lines");
  }
  return costEntryRepo.update(id, {
    description: patch.description ?? existing.description,
    amount_base: nextAmount,
    cost_code_id: nextCode,
    entry_date: patch.entry_date ?? existing.entry_date,
    updated_at: new Date().toISOString(),
  });
}

/** Hard-delete an unattached cost entry and reverse its actual. */
export function deleteCostEntry(id: string) {
  const existing = costEntryRepo.get(id);
  if (!existing) return null;
  adjustActual(existing.project_id, existing.cost_code_id, -existing.amount_base);
  touch("budget_lines");
  costEntryRepo.remove(id);
  dismissLinkedNotices({ entityType: "cost_entry", entityId: id });
  return existing;
}

export function setForecast(input: {
  project_id: string;
  cost_code_id: string;
  forecast_base: number;
}) {
  const existing = forecastRepo
    .list(
      (f) =>
        f.project_id === input.project_id && f.cost_code_id === input.cost_code_id
    )[0];
  if (existing) {
    return (
      forecastRepo.update(existing.id, {
        forecast_base: input.forecast_base,
        as_of: new Date().toISOString(),
      }) ?? existing
    );
  }
  const row: ForecastLine = {
    id: randomUUID(),
    ...input,
    as_of: new Date().toISOString(),
  };
  return forecastRepo.create(row);
}

export function listForecasts(projectId: string) {
  return forecastRepo.list((f) => f.project_id === projectId);
}
