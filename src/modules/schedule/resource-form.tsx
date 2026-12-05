"use client";

import { useState, useTransition } from "react";

import { useMentionDirectory } from "@/components/mentions/mention-directory";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  createScheduleResourceAction,
  updateScheduleResourceAction,
} from "@/modules/schedule/import/actions";
import type {
  ScheduleCalendar,
  ScheduleResource,
} from "@/modules/schedule/import/store";
import { RESOURCE_TYPE_LABEL } from "@/modules/schedule/resource-schemas";

export type CostCodeOption = { id: string; code: string; name: string };

const fieldClass =
  "border-input bg-background h-8 w-full rounded-md border px-2 text-xs";

/** "" → null; otherwise a number ≥ 0 (NaN when not a number). */
function numberOrNull(raw: string): number | null {
  const v = raw.trim();
  if (v === "") return null;
  return Number(v);
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="grid gap-1 text-xs">
      <span className="text-muted-foreground font-medium">{label}</span>
      {children}
      {hint ? <span className="text-muted-foreground text-[11px]">{hint}</span> : null}
    </label>
  );
}

/**
 * Add or edit one schedule resource: a person or crew (work), a material or
 * a cost. Work-only fields (linked person, availability, calendar) and the
 * material unit show only for the type they apply to.
 */
export function ResourceForm({
  projectId,
  resource,
  calendars,
  costCodes,
  onSaved,
  onCancel,
}: {
  projectId: string;
  /** Null = new resource. */
  resource: ScheduleResource | null;
  calendars: ScheduleCalendar[];
  costCodes: CostCodeOption[] | null;
  onSaved: (row: ScheduleResource) => void;
  onCancel: () => void;
}) {
  const { users } = useMentionDirectory();
  const [name, setName] = useState(resource?.name ?? "");
  const [type, setType] = useState<ScheduleResource["type"]>(resource?.type ?? "work");
  const [userId, setUserId] = useState(resource?.user_id ?? "");
  const [maxPct, setMaxPct] = useState(
    resource?.max_units != null ? String(Math.round(resource.max_units * 100)) : "100"
  );
  const [rate, setRate] = useState(resource?.standard_rate != null ? String(resource.standard_rate) : "");
  const [calendarId, setCalendarId] = useState(resource?.calendar_id ?? "");
  const [unit, setUnit] = useState(resource?.unit_label ?? "");
  const [perUse, setPerUse] = useState(resource?.cost_per_use != null ? String(resource.cost_per_use) : "");
  const [costCodeId, setCostCodeId] = useState(resource?.cost_code_id ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, run] = useTransition();
  const isWork = type === "work";
  const idBase = resource ? `res-${resource.id}` : "res-new";

  function save() {
    const max = numberOrNull(maxPct);
    const rateN = numberOrNull(rate);
    const perUseN = numberOrNull(perUse);
    if (!name.trim()) {
      setError("Give the resource a name.");
      return;
    }
    if ([max, rateN, perUseN].some((n) => n != null && (!Number.isFinite(n) || n < 0))) {
      setError("Numbers must be zero or more.");
      return;
    }
    const fields = {
      name: name.trim(),
      type,
      user_id: isWork ? userId || null : null,
      calendar_id: isWork ? calendarId || null : null,
      max_units: isWork ? (max == null ? 1 : max / 100) : null,
      standard_rate: type === "cost" ? null : rateN,
      unit_label: type === "material" ? unit.trim() || null : null,
      cost_per_use: perUseN,
      cost_code_id: costCodeId || null,
    };
    run(async () => {
      const res = resource
        ? await updateScheduleResourceAction({ resourceId: resource.id, ...fields })
        : await createScheduleResourceAction({ projectId, ...fields });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setError(null);
      onSaved(res.resource);
    });
  }

  return (
    <form
      className="bg-muted/30 grid gap-3 border p-3 sm:grid-cols-2"
      data-testid={resource ? `resource-form-${resource.id}` : "resource-form-new"}
      aria-label={resource ? `Edit ${resource.name}` : "New resource"}
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <Field label="Name">
        <Input
          id={`${idBase}-name`}
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-label="Resource name"
          className="h-8 rounded-md text-xs"
          maxLength={120}
          autoFocus
          required
        />
      </Field>
      <Field label="Type">
        <select
          aria-label="Resource type"
          className={fieldClass}
          value={type}
          onChange={(e) => setType(e.target.value as ScheduleResource["type"])}
        >
          {(Object.keys(RESOURCE_TYPE_LABEL) as ScheduleResource["type"][]).map((t) => (
            <option key={t} value={t}>
              {RESOURCE_TYPE_LABEL[t]}
            </option>
          ))}
        </select>
      </Field>
      {isWork ? (
        <>
          <Field label="Directory person" hint="Links this resource to a person, so their load counts across projects.">
            <select
              aria-label="Directory person"
              className={fieldClass}
              value={userId}
              onChange={(e) => setUserId(e.target.value)}
            >
              <option value="">Not linked (crew or plant)</option>
              {users
                .filter((u) => u.active || u.id === userId)
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
            </select>
          </Field>
          <Field label="Available (%)" hint="100% = one full-time person or crew; 300% = three crews.">
            <Input
              type="number"
              min={0}
              step="any"
              inputMode="decimal"
              value={maxPct}
              onChange={(e) => setMaxPct(e.target.value)}
              aria-label="Available percent"
              className="h-8 rounded-md text-xs"
            />
          </Field>
          <Field label="Working days">
            <select
              aria-label="Resource calendar"
              className={fieldClass}
              value={calendarId}
              onChange={(e) => setCalendarId(e.target.value)}
            >
              <option value="">Project default</option>
              {calendars.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
        </>
      ) : null}
      {type === "material" ? (
        <Field label="Unit">
          <Input
            value={unit}
            onChange={(e) => setUnit(e.target.value)}
            aria-label="Material unit"
            placeholder="m³"
            maxLength={32}
            className="h-8 rounded-md text-xs"
          />
        </Field>
      ) : null}
      {type !== "cost" ? (
        <Field label={isWork ? "Rate (TT$ per hour)" : `Rate (TT$ per ${unit.trim() || "unit"})`}>
          <Input
            type="number"
            min={0}
            step="0.01"
            inputMode="decimal"
            value={rate}
            onChange={(e) => setRate(e.target.value)}
            aria-label="Standard rate"
            className="h-8 rounded-md text-xs"
          />
        </Field>
      ) : null}
      <Field label="Cost per use (TT$)">
        <Input
          type="number"
          min={0}
          step="0.01"
          inputMode="decimal"
          value={perUse}
          onChange={(e) => setPerUse(e.target.value)}
          aria-label="Cost per use"
          className="h-8 rounded-md text-xs"
        />
      </Field>
      <Field label="Cost code">
        <select
          aria-label="Cost code"
          className={fieldClass}
          value={costCodeId}
          onChange={(e) => setCostCodeId(e.target.value)}
          disabled={costCodes == null}
        >
          <option value="">{costCodes == null ? "Loading…" : "None"}</option>
          {(costCodes ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.code} · {c.name}
            </option>
          ))}
        </select>
      </Field>
      <p className="text-muted-foreground text-[11px] sm:col-span-2">
        Rates, cost per use and cost code are kept with the resource for schedule costing.
      </p>
      {error ? (
        <p role="alert" className="text-destructive text-xs sm:col-span-2">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit" size="sm" className="rounded-md" disabled={pending}>
          {pending ? "Saving…" : resource ? "Save resource" : "Add resource"}
        </Button>
        <Button type="button" size="sm" variant="outline" className="rounded-md" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
