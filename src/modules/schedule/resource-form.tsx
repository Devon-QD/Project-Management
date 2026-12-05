"use client";

import { useEffect, useState, useTransition } from "react";
import { X } from "lucide-react";

import { useMentionDirectory } from "@/components/mentions/mention-directory";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatIsoDate } from "@/lib/format";
import { rateInForce } from "@/lib/schedule/cost-loading";
import {
  createScheduleResourceAction,
  resourceRatesAction,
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

/** One rate table row as typed; `from` "" = from the start (first row only). */
type RateDraft = { key: string; from: string; standard: string; overtime: string };

const newKey = () => Math.random().toString(36).slice(2, 10);

function toDraft(rows: { effective_from: string | null; standard_rate: number; overtime_rate: number | null }[]): RateDraft[] {
  if (!rows.length) return [{ key: newKey(), from: "", standard: "", overtime: "" }];
  return rows.map((r, i) => ({
    key: newKey(),
    from: i === 0 ? "" : (r.effective_from ?? ""),
    standard: String(r.standard_rate),
    overtime: r.overtime_rate != null ? String(r.overtime_rate) : "",
  }));
}

type ParsedRates =
  | { ok: true; rows: { effective_from: string | null; standard_rate: number; overtime_rate: number | null }[] }
  | { ok: false; error: string };

/**
 * The table as typed → rows to save. The first row applies from the start;
 * every later row needs a date and an amount. A lone empty first row means
 * "no rate".
 */
function parseRates(drafts: RateDraft[]): ParsedRates {
  const [first, ...later] = drafts;
  if (!first || (first.standard.trim() === "" && !later.length)) return { ok: true, rows: [] };
  const rows: { effective_from: string | null; standard_rate: number; overtime_rate: number | null }[] = [];
  for (const [i, d] of drafts.entries()) {
    const std = numberOrNull(d.standard);
    const ot = numberOrNull(d.overtime);
    if (std == null) return { ok: false, error: i === 0 ? "Give the first rate an amount." : "Give each rate change an amount." };
    if (!Number.isFinite(std) || std < 0 || (ot != null && (!Number.isFinite(ot) || ot < 0))) {
      return { ok: false, error: "Rates must be zero or more." };
    }
    if (i > 0 && !/^\d{4}-\d{2}-\d{2}$/.test(d.from)) return { ok: false, error: "Give each rate change a date." };
    rows.push({ effective_from: i === 0 ? null : d.from, standard_rate: std, overtime_rate: ot });
  }
  const dates = rows.slice(1).map((r) => r.effective_from);
  if (new Set(dates).size !== dates.length) return { ok: false, error: "Two rates start on the same date." };
  return { ok: true, rows };
}

/**
 * The resource's rates over time: the first row applies from the start, each
 * later row from its date. Schedule cost uses the rate in force on each
 * working day.
 */
function RateTable({
  drafts,
  onChange,
  perLabel,
  showOvertime,
  today,
  disabled,
}: {
  drafts: RateDraft[];
  onChange: (next: RateDraft[]) => void;
  perLabel: string;
  showOvertime: boolean;
  today: string | null;
  disabled: boolean;
}) {
  const set = (key: string, patch: Partial<RateDraft>) =>
    onChange(drafts.map((d) => (d.key === key ? { ...d, ...patch } : d)));
  // Which typed row is in force today (only meaningful once dates are valid).
  const parsed = parseRates(drafts);
  const inForceIdx =
    today && parsed.ok && parsed.rows.length > 1
      ? parsed.rows.indexOf(rateInForce(parsed.rows, today)!)
      : -1;
  return (
    <div className="grid gap-1.5 text-xs sm:col-span-2" data-testid="resource-rates">
      <span className="text-muted-foreground font-medium">Rates (TT$ {perLabel})</span>
      <table className="w-full table-fixed text-left">
        <thead className="text-muted-foreground">
          <tr>
            <th className="pb-1 font-normal">From</th>
            <th className="w-[4.5rem] pb-1 font-normal">Standard</th>
            {showOvertime ? <th className="w-[4.5rem] pb-1 font-normal">Overtime</th> : null}
            <th className="w-6" />
          </tr>
        </thead>
        <tbody>
          {drafts.map((d, i) => (
            <tr key={d.key} data-rate-row={i}>
              <td className="py-0.5 pr-2">
                {i === 0 ? (
                  <span className="text-muted-foreground">From the start</span>
                ) : (
                  <Input
                    type="date"
                    value={d.from}
                    onChange={(e) => set(d.key, { from: e.target.value })}
                    aria-label={`Rate change ${i} from`}
                    className="h-8 rounded-md px-1.5 text-xs"
                    disabled={disabled}
                    required
                  />
                )}
                {i === inForceIdx ? (
                  <span className="text-primary block text-[11px] font-medium">In force today</span>
                ) : null}
              </td>
              <td className="py-0.5 pr-2">
                <Input
                  type="number"
                  min={0}
                  step="0.01"
                  inputMode="decimal"
                  value={d.standard}
                  onChange={(e) => set(d.key, { standard: e.target.value })}
                  aria-label={i === 0 ? "Standard rate" : `Rate change ${i} standard rate`}
                  className="h-8 rounded-md text-xs"
                  disabled={disabled}
                />
              </td>
              {showOvertime ? (
                <td className="py-0.5 pr-2">
                  <Input
                    type="number"
                    min={0}
                    step="0.01"
                    inputMode="decimal"
                    value={d.overtime}
                    onChange={(e) => set(d.key, { overtime: e.target.value })}
                    aria-label={i === 0 ? "Overtime rate" : `Rate change ${i} overtime rate`}
                    className="h-8 rounded-md text-xs"
                    disabled={disabled}
                  />
                </td>
              ) : null}
              <td className="py-0.5 text-right">
                {i > 0 ? (
                  <button
                    type="button"
                    className="text-muted-foreground hover:text-foreground p-0.5"
                    aria-label={`Remove rate change ${i}`}
                    onClick={() => onChange(drafts.filter((x) => x.key !== d.key))}
                    disabled={disabled}
                  >
                    <X className="size-3.5" aria-hidden />
                  </button>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 rounded-md text-xs"
          data-testid="rate-add"
          disabled={disabled}
          onClick={() => {
            const last = drafts[drafts.length - 1];
            onChange([
              ...drafts,
              { key: newKey(), from: today ?? "", standard: last?.standard ?? "", overtime: last?.overtime ?? "" },
            ]);
          }}
        >
          Add a rate change
        </Button>
      </div>
      <span className="text-muted-foreground text-[11px]">
        A new rate applies from its date{today ? ` (today is ${formatIsoDate(today)})` : ""}. Schedule cost uses the rate in force on each working day.
        {showOvertime ? " Overtime hours cost the overtime rate in force that day; with none set, 1.5 × the standard rate." : ""}
      </span>
    </div>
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
  /** Null while an existing resource's table loads. */
  const [rates, setRates] = useState<RateDraft[] | null>(
    resource ? null : toDraft([])
  );
  const [today, setToday] = useState<string | null>(null);
  const [calendarId, setCalendarId] = useState(resource?.calendar_id ?? "");
  const [otCap, setOtCap] = useState(resource?.max_overtime_week != null ? String(resource.max_overtime_week) : "");
  const [unit, setUnit] = useState(resource?.unit_label ?? "");
  const [perUse, setPerUse] = useState(resource?.cost_per_use != null ? String(resource.cost_per_use) : "");
  const [costCodeId, setCostCodeId] = useState(resource?.cost_code_id ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, run] = useTransition();
  const isWork = type === "work";
  const idBase = resource ? `res-${resource.id}` : "res-new";

  const resourceId = resource?.id ?? null;
  const savedRate = resource?.standard_rate ?? null;
  // Load the saved table once per resource (not on every parent re-render,
  // which would wipe what is being typed).
  useEffect(() => {
    if (!resourceId) return;
    let live = true;
    const fallback = () =>
      toDraft(
        savedRate != null
          ? [{ effective_from: null, standard_rate: savedRate, overtime_rate: null }]
          : []
      );
    resourceRatesAction(resourceId)
      .then((res) => {
        if (!live) return;
        if (res.ok) {
          setRates(toDraft(res.rates));
          setToday(res.today);
        } else setRates(fallback());
      })
      .catch(() => live && setRates(fallback()));
    return () => {
      live = false;
    };
  }, [resourceId, savedRate]);

  function save() {
    const max = numberOrNull(maxPct);
    const perUseN = numberOrNull(perUse);
    const otCapN = numberOrNull(otCap);
    if (!name.trim()) {
      setError("Give the resource a name.");
      return;
    }
    if ([max, perUseN, otCapN].some((n) => n != null && (!Number.isFinite(n) || n < 0))) {
      setError("Numbers must be zero or more.");
      return;
    }
    if (rates == null) return;
    const parsedRates = type === "cost" ? ({ ok: true, rows: [] } as const) : parseRates(rates);
    if (!parsedRates.ok) {
      setError(parsedRates.error);
      return;
    }
    const fields = {
      name: name.trim(),
      type,
      user_id: isWork ? userId || null : null,
      calendar_id: isWork ? calendarId || null : null,
      max_units: isWork ? (max == null ? 1 : max / 100) : null,
      max_overtime_week: isWork ? otCapN : null,
      // The server keeps standard_rate as the rate in force today.
      rates: parsedRates.rows.map((r) => ({
        ...r,
        overtime_rate: isWork ? r.overtime_rate : null,
      })),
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
          <Field
            label="Overtime cap (h/week)"
            hint="Most overtime hours a week. Above it the resource shows as over-allocated. Empty = no cap."
          >
            <Input
              type="number"
              min={0}
              max={168}
              step="any"
              inputMode="decimal"
              value={otCap}
              onChange={(e) => setOtCap(e.target.value)}
              aria-label="Overtime cap hours per week"
              className="h-8 rounded-md text-xs"
              data-testid="resource-overtime-cap"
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
        rates ? (
          <RateTable
            drafts={rates}
            onChange={setRates}
            perLabel={isWork ? "per hour" : `per ${unit.trim() || "unit"}`}
            showOvertime={isWork}
            today={today}
            disabled={pending}
          />
        ) : (
          <p className="text-muted-foreground text-xs sm:col-span-2">Loading rates…</p>
        )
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
        Rates, cost per use and the cost code drive schedule cost: the budget&apos;s Schedule cost
        column, earned value and the cash-flow curve.
      </p>
      {error ? (
        <p role="alert" className="text-destructive text-xs sm:col-span-2">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit" size="sm" className="rounded-md" disabled={pending || (type !== "cost" && rates == null)}>
          {pending ? "Saving…" : resource ? "Save resource" : "Add resource"}
        </Button>
        <Button type="button" size="sm" variant="outline" className="rounded-md" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
