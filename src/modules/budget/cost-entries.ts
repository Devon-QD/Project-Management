import { randomUUID } from "node:crypto";

import { adjustActual } from "@/modules/budget/store";

export type CostEntry = {
  id: string;
  org_id: string;
  project_id: string;
  cost_code_id: string;
  amount_base: number;
  description: string;
  entry_date: string;
  po_id: string | null;
};

export type ForecastLine = {
  id: string;
  project_id: string;
  cost_code_id: string;
  forecast_base: number;
  as_of: string;
};

const entries: CostEntry[] = [];
const forecasts: ForecastLine[] = [];

export function addCostEntry(input: Omit<CostEntry, "id">) {
  const row: CostEntry = { ...input, id: randomUUID() };
  entries.push(row);
  adjustActual(input.project_id, input.cost_code_id, input.amount_base);
  return row;
}

export function listCostEntries(projectId: string) {
  return entries.filter((e) => e.project_id === projectId);
}

export function setForecast(input: {
  project_id: string;
  cost_code_id: string;
  forecast_base: number;
}) {
  const existing = forecasts.find(
    (f) =>
      f.project_id === input.project_id && f.cost_code_id === input.cost_code_id
  );
  if (existing) {
    existing.forecast_base = input.forecast_base;
    existing.as_of = new Date().toISOString();
    return existing;
  }
  const row: ForecastLine = {
    id: randomUUID(),
    ...input,
    as_of: new Date().toISOString(),
  };
  forecasts.push(row);
  return row;
}

export function listForecasts(projectId: string) {
  return forecasts.filter((f) => f.project_id === projectId);
}
