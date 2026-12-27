"use client";

import { Plus, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

export type DraftLine = {
  key: string;
  description: string;
  qty: string;
  unit: string;
  price: string;
  cost_code_id: string;
};

let nextKey = 0;

export function blankLine(codeId = ""): DraftLine {
  return { key: `l${nextKey++}`, description: "", qty: "1", unit: "ea", price: "", cost_code_id: codeId };
}

/** What the server reads (`parseLines`). */
export function linesPayload(lines: DraftLine[]) {
  return JSON.stringify(
    lines.map((l) => ({
      description: l.description,
      qty: l.qty,
      unit: l.unit,
      // An empty price is a missing price, not zero.
      price: l.price === "" ? "missing" : l.price,
      cost_code_id: l.cost_code_id,
    }))
  );
}

export function linesTotal(lines: DraftLine[]) {
  return lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.price) || 0), 0);
}

export function linesReady(lines: DraftLine[]) {
  return (
    lines.length > 0 &&
    lines.every((l) => l.description.trim() && Number(l.qty) > 0 && l.price !== "" && l.cost_code_id)
  );
}

/** Rows of a purchase request or order. */
export function LineItemsEditor({
  lines,
  onChange,
  codes,
  disabled,
  currency = "TT$",
  withUnit = false,
  testPrefix,
}: {
  lines: DraftLine[];
  onChange: (lines: DraftLine[]) => void;
  codes: { id: string; code: string; name: string }[];
  disabled?: boolean;
  currency?: string;
  withUnit?: boolean;
  testPrefix: string;
}) {
  const set = (key: string, patch: Partial<DraftLine>) =>
    onChange(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const total = linesTotal(lines);
  return (
    <fieldset className="min-w-0 space-y-3">
      <legend className="mb-1 text-sm font-medium">Items</legend>
      {lines.map((l, i) => {
        const n = lines.length > 1 ? ` ${i + 1}` : "";
        return (
          <div key={l.key} className="space-y-2 rounded-md border p-3">
            <div className="flex items-start gap-2">
              <Input
                required
                value={l.description}
                onChange={(e) => set(l.key, { description: e.target.value })}
                disabled={disabled}
                placeholder="What is being bought"
                aria-label={`Description${n}`}
                className="min-w-0 flex-1"
                data-testid={i === 0 ? `${testPrefix}-description` : undefined}
              />
              {lines.length > 1 ? (
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  disabled={disabled}
                  aria-label={`Remove item${n}`}
                  onClick={() => onChange(lines.filter((x) => x.key !== l.key))}
                >
                  <X />
                </Button>
              ) : null}
            </div>
            <div className={`grid gap-2 ${withUnit ? "grid-cols-3" : "grid-cols-2"}`}>
              <label className="text-muted-foreground space-y-1 text-xs">
                Quantity
                <Input
                  type="number"
                  min="0"
                  step="any"
                  required
                  value={l.qty}
                  onChange={(e) => set(l.key, { qty: e.target.value })}
                  disabled={disabled}
                />
              </label>
              {withUnit ? (
                <label className="text-muted-foreground space-y-1 text-xs">
                  Unit
                  <Input
                    value={l.unit}
                    maxLength={20}
                    onChange={(e) => set(l.key, { unit: e.target.value })}
                    disabled={disabled}
                  />
                </label>
              ) : null}
              <label className="text-muted-foreground space-y-1 text-xs">
                Unit price {currency}
                <Input
                  type="number"
                  min="0"
                  step="any"
                  required
                  value={l.price}
                  onChange={(e) => set(l.key, { price: e.target.value })}
                  disabled={disabled}
                />
              </label>
            </div>
            <Select
              required
              value={l.cost_code_id}
              onChange={(e) => set(l.key, { cost_code_id: e.target.value })}
              disabled={disabled}
              aria-label={`Cost code${n}`}
              data-testid={i === 0 ? `${testPrefix}-cost-code` : undefined}
            >
              <option value="" disabled>
                Cost code
              </option>
              {codes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} · {c.name}
                </option>
              ))}
            </Select>
          </div>
        );
      })}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled}
          onClick={() => onChange([...lines, blankLine(lines.at(-1)?.cost_code_id)])}
        >
          <Plus />
          Add another item
        </Button>
        <p className="text-sm font-medium tabular-nums">
          Total {currency}{" "}
          {total.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
        </p>
      </div>
    </fieldset>
  );
}
