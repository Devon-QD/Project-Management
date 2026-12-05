"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { checkFormula } from "@/lib/formula/check";
import {
  builtinFields,
  FIELD_TYPE_LABEL,
  FORMULA_TYPES,
  isFormula,
  keyFromLabel,
  rollupsFor,
  ROLLUP_LABEL,
  scopeOf,
  type CustomFieldDef,
  type FieldScope,
  type FieldType,
  type Rollup,
} from "@/lib/formula/fields";
import { FUNCTIONS, FUNCTION_NAMES } from "@/lib/formula/functions";
import {
  ICON_LABEL,
  ICON_SETS,
  INDICATOR_ICONS,
  OP_LABEL,
  opsFor,
  MAX_INDICATOR_RULES,
  type IndicatorIcon as Icon,
  type IndicatorRule,
  type IndicatorSpec,
} from "@/lib/formula/indicators";
import { MAX_FORMULA_LENGTH } from "@/lib/formula/tokenizer";
import { cn } from "@/lib/utils";
import {
  previewFormulaAction,
  saveFieldDefAction,
  type PreviewResult,
} from "@/modules/custom-fields/actions";
import { fieldCellView } from "@/modules/custom-fields/display";
import { FieldCell, IndicatorIcon } from "@/modules/custom-fields/indicator-icon";

type Kind = FieldType | "formula";

const KIND_OPTIONS: { value: Kind; label: string }[] = [
  { value: "text", label: "Text" },
  { value: "number", label: "Number" },
  { value: "cost", label: "Cost" },
  { value: "date", label: "Date" },
  { value: "flag", label: "Yes/No" },
  { value: "list", label: "List (pick from choices)" },
  { value: "formula", label: "Formula" },
];

const EXAMPLES: Record<FieldScope, string> = {
  task: 'IIf([Total Slack] < 0, "Late", IIf([Total Slack] < 5, "Watch", "On time"))',
  project: 'IIf([Overdue Tasks] > 5, "Red", IIf([Overdue Tasks] > 0, "Amber", "Green"))',
};

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function FieldEditor({
  defs,
  editing,
  defaultScope = "task",
  projectId,
  today,
  onSaved,
  onCancel,
}: {
  defs: CustomFieldDef[];
  /** The field to change; null = a new field. */
  editing: CustomFieldDef | null;
  defaultScope?: FieldScope;
  /** Preview on this project's tasks (else the busiest active project). */
  projectId?: string | null;
  today: string;
  onSaved: (def: CustomFieldDef, renamedIn: string[]) => void;
  onCancel: () => void;
}) {
  const [label, setLabel] = useState(editing?.label ?? "");
  const [scope, setScope] = useState<FieldScope>(editing ? scopeOf(editing) : defaultScope);
  const [kind, setKind] = useState<Kind>(
    editing ? (isFormula(editing) ? "formula" : ((editing.field_type as FieldType) ?? "text")) : "text"
  );
  const [resultType, setResultType] = useState<FieldType>(
    editing && isFormula(editing) ? ((editing.field_type as FieldType) ?? "number") : "number"
  );
  const [formula, setFormula] = useState(editing?.formula ?? "");
  const [options, setOptions] = useState((editing?.options ?? []).join("\n"));
  const [rollup, setRollup] = useState<Rollup>(editing?.rollup ?? "none");
  const [decimals, setDecimals] = useState<string>(editing?.decimals != null ? String(editing.decimals) : "");
  const [rules, setRules] = useState<IndicatorRule[]>(editing?.indicators?.rules ?? []);
  const [otherwise, setOtherwise] = useState<Icon | null>(editing?.indicators?.otherwise ?? null);
  const [showValue, setShowValue] = useState(editing?.indicators?.show_value ?? false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const formulaRef = useRef<HTMLTextAreaElement>(null);

  const fieldType: FieldType = kind === "formula" ? resultType : kind;
  const key = editing?.key ?? keyFromLabel(label || "new field");
  const others = useMemo(() => defs.filter((d) => d.id !== editing?.id), [defs, editing?.id]);

  const check = useMemo(
    () =>
      kind === "formula"
        ? checkFormula({ formula, type: fieldType, scope, defs: others, self: { key, label: label || "This field" } })
        : null,
    [kind, formula, fieldType, scope, others, key, label]
  );

  const indicators: IndicatorSpec | null =
    rules.length || otherwise ? { rules, otherwise, show_value: showValue } : null;
  const draft = {
    id: editing?.id,
    label: label.trim(),
    scope,
    field_type: fieldType,
    formula: kind === "formula" ? formula : null,
    indicators,
    options:
      kind === "list"
        ? options
            .split("\n")
            .map((o) => o.trim())
            .filter(Boolean)
        : null,
    rollup: scope === "task" ? rollup : null,
    decimals: decimals.trim() === "" ? null : Number(decimals),
  };

  // Preview on 5 real tasks once the formula reads cleanly (and when indicators change).
  const previewKey = JSON.stringify({ ...draft, check: check?.ok ?? true, projectId });
  const debouncedKey = useDebounced(previewKey, 450);
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [previewing, setPreviewing] = useState(false);
  useEffect(() => {
    if (kind !== "formula" || !check?.ok) {
      setPreview(null);
      return;
    }
    let live = true;
    setPreviewing(true);
    const input = JSON.parse(debouncedKey) as typeof draft & { projectId?: string | null };
    void previewFormulaAction({ ...input, label: input.label || "This field", key, projectId: projectId ?? null })
      .then((res) => {
        if (live) setPreview(res);
      })
      .catch(() => {
        if (live) setPreview({ ok: false, error: "Could not reach the server for a preview." });
      })
      .finally(() => {
        if (live) setPreviewing(false);
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedKey]);

  const insert = (text: string) => {
    const el = formulaRef.current;
    if (!el) {
      setFormula((f) => f + text);
      return;
    }
    const s = el.selectionStart ?? formula.length;
    const e = el.selectionEnd ?? formula.length;
    const next = formula.slice(0, s) + text + formula.slice(e);
    setFormula(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(s + text.length, s + text.length);
    });
  };

  const save = () => {
    setError(null);
    start(async () => {
      const res = await saveFieldDefAction(draft);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      onSaved(res.def, res.renamedIn);
    });
  };

  const ops = opsFor(fieldType);
  const fieldNames = [...builtinFields(scope).map((f) => f.name), ...others.filter((d) => scopeOf(d) === scope).map((d) => d.label)];

  return (
    <div className="grid gap-4" data-testid="field-editor">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label htmlFor="cf-label">Name</Label>
          <Input
            id="cf-label"
            value={label}
            maxLength={60}
            placeholder={scope === "task" ? "Schedule RAG" : "Portfolio RAG"}
            onChange={(e) => setLabel(e.target.value)}
            data-testid="field-label"
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="cf-scope">Applies to</Label>
          <Select
            id="cf-scope"
            value={scope}
            disabled={Boolean(editing)}
            onChange={(e) => setScope(e.target.value as FieldScope)}
            data-testid="field-scope"
          >
            <option value="task">Tasks</option>
            <option value="project">Projects</option>
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="cf-kind">Type</Label>
          <Select id="cf-kind" value={kind} onChange={(e) => setKind(e.target.value as Kind)} data-testid="field-kind">
            {KIND_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
        </div>
        {kind === "formula" ? (
          <div className="grid gap-1.5">
            <Label htmlFor="cf-result">The formula gives</Label>
            <Select
              id="cf-result"
              value={resultType}
              onChange={(e) => setResultType(e.target.value as FieldType)}
              data-testid="field-result-type"
            >
              {FORMULA_TYPES.map((t) => (
                <option key={t} value={t}>
                  {FIELD_TYPE_LABEL[t]}
                </option>
              ))}
            </Select>
          </div>
        ) : null}
        {fieldType === "number" || fieldType === "cost" ? (
          <div className="grid gap-1.5">
            <Label htmlFor="cf-decimals">Decimal places</Label>
            <Select id="cf-decimals" value={decimals} onChange={(e) => setDecimals(e.target.value)}>
              <option value="">As needed{fieldType === "cost" ? " (2 for money)" : ""}</option>
              {[0, 1, 2, 3, 4].map((n) => (
                <option key={n} value={String(n)}>
                  {n}
                </option>
              ))}
            </Select>
          </div>
        ) : null}
        {scope === "task" && rollupsFor(fieldType).length > 1 ? (
          <div className="grid gap-1.5">
            <Label htmlFor="cf-rollup">Summary tasks show</Label>
            <Select id="cf-rollup" value={rollup} onChange={(e) => setRollup(e.target.value as Rollup)} data-testid="field-rollup">
              {rollupsFor(fieldType).map((r) => (
                <option key={r} value={r}>
                  {r === "none" && kind === "formula" ? "The formula's own result" : ROLLUP_LABEL[r]}
                </option>
              ))}
            </Select>
          </div>
        ) : null}
      </div>

      {kind === "list" ? (
        <div className="grid gap-1.5">
          <Label htmlFor="cf-options">Choices, one per line</Label>
          <Textarea id="cf-options" rows={4} value={options} onChange={(e) => setOptions(e.target.value)} />
        </div>
      ) : null}

      {kind === "formula" ? (
        <div className="grid gap-2">
          <div className="flex items-baseline justify-between gap-2">
            <Label htmlFor="cf-formula">Formula</Label>
            <span className="text-muted-foreground text-xs tabular-nums">
              {formula.length.toLocaleString("en")} / {MAX_FORMULA_LENGTH.toLocaleString("en")}
            </span>
          </div>
          <Textarea
            id="cf-formula"
            ref={formulaRef}
            rows={3}
            spellCheck={false}
            maxLength={MAX_FORMULA_LENGTH}
            className="font-mono text-[13px]"
            placeholder={EXAMPLES[scope]}
            value={formula}
            onChange={(e) => setFormula(e.target.value)}
            aria-invalid={check && !check.ok && formula.trim() ? true : undefined}
            data-testid="field-formula"
          />
          <FormulaStatus formula={formula} check={check} />
          <details className="text-xs">
            <summary className="text-muted-foreground cursor-pointer select-none">Fields and functions (click to insert)</summary>
            <div className="mt-2 grid gap-2">
              <div className="flex flex-wrap gap-1">
                {fieldNames.map((n) => (
                  <button
                    key={n}
                    type="button"
                    className="bg-muted hover:bg-muted/70 rounded px-1.5 py-0.5 font-mono"
                    onClick={() => insert(`[${n}]`)}
                  >
                    [{n}]
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap gap-1">
                {FUNCTION_NAMES.map((n) => (
                  <button
                    key={n}
                    type="button"
                    title={FUNCTIONS.get(n.toLowerCase())?.help}
                    className="bg-muted hover:bg-muted/70 rounded px-1.5 py-0.5 font-mono"
                    onClick={() => insert(`${n}(`)}
                  >
                    {n}
                  </button>
                ))}
              </div>
              <p className="text-muted-foreground">
                Operators: <code>&amp; + - * / \ ^ Mod = &lt;&gt; &lt; &gt; &lt;= &gt;= And Or Not</code>. Durations and
                ProjDateDiff count working days on the project calendar. Write dates as <code>#2026-01-31#</code>.
              </p>
            </div>
          </details>
        </div>
      ) : null}

      <IndicatorRules
        fieldType={fieldType}
        ops={ops}
        rules={rules}
        setRules={setRules}
        otherwise={otherwise}
        setOtherwise={setOtherwise}
        showValue={showValue}
        setShowValue={setShowValue}
      />

      {kind === "formula" && check?.ok ? (
        <div className="grid gap-1.5" data-testid="field-preview">
          <p className="text-sm font-medium">
            Preview{" "}
            <span className="text-muted-foreground font-normal">
              {preview?.ok ? `on 5 ${scope === "task" ? `tasks of ${preview.source}` : "projects"}` : ""}
              {previewing ? " · working…" : ""}
            </span>
          </p>
          {preview && !preview.ok ? <p className="text-destructive text-xs">{preview.error}</p> : null}
          {preview?.ok ? (
            <table className="w-full text-left text-xs">
              <tbody>
                {preview.rows.map((r) => (
                  <tr key={r.id} className="border-b last:border-0">
                    <td className="max-w-0 truncate py-1 pr-3">{r.title}</td>
                    <td className="w-1/3 py-1">
                      <FieldCell
                        view={fieldCellView(
                          { id: "preview", key, label, field_type: fieldType, scope, formula, indicators },
                          r.value,
                          today
                        )}
                        testId="field-preview-value"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </div>
      ) : null}

      {error ? (
        <p className="text-destructive text-sm" role="alert" data-testid="field-error">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
        <Button
          type="button"
          onClick={save}
          disabled={pending || !label.trim() || (kind === "formula" && !check?.ok)}
          data-testid="field-save"
        >
          {pending ? "Saving…" : editing ? "Save field" : "Add field"}
        </Button>
      </div>
    </div>
  );
}

function FormulaStatus({ formula, check }: { formula: string; check: ReturnType<typeof checkFormula> | null }) {
  if (!check || !formula.trim()) {
    return <p className="text-muted-foreground text-xs">Checked as you type. Field names go in [square brackets].</p>;
  }
  if (!check.ok) {
    return (
      <div className="text-destructive text-xs" role="status" data-testid="formula-check">
        <p>{check.error}</p>
        {check.pos != null ? (
          <pre className="text-muted-foreground mt-1 overflow-x-auto font-mono text-[11px] leading-tight">
            {formula.replace(/\s/g, " ")}
            {"\n"}
            {" ".repeat(Math.min(check.pos, formula.length))}^
          </pre>
        ) : null}
      </div>
    );
  }
  return (
    <p className={cn("text-xs", check.warning ? "text-[var(--status-at-risk)]" : "text-[var(--status-complete)]")} role="status" data-testid="formula-check">
      {check.warning ?? `Looks right${check.resultType !== "any" ? `: it gives ${check.resultType === "flag" ? "Yes/No" : check.resultType === "text" ? "text" : `a ${check.resultType}`}` : ""}.`}
    </p>
  );
}

function IconSelect({
  value,
  onChange,
  allowNone,
  testId,
}: {
  value: Icon | null;
  onChange: (icon: Icon | null) => void;
  allowNone?: boolean;
  testId?: string;
}) {
  return (
    <div className="flex items-center gap-1.5">
      <span className="inline-flex size-4 items-center justify-center">{value ? <IndicatorIcon icon={value} size={14} /> : null}</span>
      <Select
        size="sm"
        value={value ?? ""}
        onChange={(e) => onChange((e.target.value || null) as Icon | null)}
        data-testid={testId}
        className="min-w-36"
      >
        {allowNone ? <option value="">No icon</option> : null}
        {ICON_SETS.map((set) => (
          <optgroup key={set.key} label={set.label}>
            {set.icons.map((i) => (
              <option key={i} value={i}>
                {ICON_LABEL[i]}
              </option>
            ))}
          </optgroup>
        ))}
      </Select>
    </div>
  );
}

function IndicatorRules({
  fieldType,
  ops,
  rules,
  setRules,
  otherwise,
  setOtherwise,
  showValue,
  setShowValue,
}: {
  fieldType: FieldType;
  ops: ReturnType<typeof opsFor>;
  rules: IndicatorRule[];
  setRules: (r: IndicatorRule[]) => void;
  otherwise: Icon | null;
  setOtherwise: (i: Icon | null) => void;
  showValue: boolean;
  setShowValue: (v: boolean) => void;
}) {
  const update = (i: number, patch: Partial<IndicatorRule>) => setRules(rules.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const placeholder = fieldType === "date" ? "2026-01-31 or today" : fieldType === "flag" ? "Yes" : fieldType === "number" || fieldType === "cost" ? "0" : "text";
  return (
    <fieldset className="grid gap-2 rounded-md border p-3" data-testid="field-indicators">
      <legend className="px-1 text-sm font-medium">Graphic indicators</legend>
      <p className="text-muted-foreground text-xs">
        Show an icon instead of (or as well as) the value. Rules are tried in order; the first that matches picks the icon.
      </p>
      {rules.map((r, i) => (
        <div key={i} className="flex flex-wrap items-center gap-2" data-testid="indicator-rule">
          <span className="text-muted-foreground w-12 text-xs">{i === 0 ? "When" : "Else if"}</span>
          <Select size="sm" className="w-auto" value={r.op} onChange={(e) => update(i, { op: e.target.value as IndicatorRule["op"] })} data-testid="indicator-op">
            {ops.map((op) => (
              <option key={op} value={op}>
                {OP_LABEL[op]}
              </option>
            ))}
          </Select>
          {r.op === "empty" || r.op === "not_empty" ? null : fieldType === "flag" ? (
            <Select size="sm" className="w-20" value={/^(yes|true|1)$/i.test(r.value) ? "Yes" : "No"} onChange={(e) => update(i, { value: e.target.value })}>
              <option>Yes</option>
              <option>No</option>
            </Select>
          ) : (
            <Input
              className="h-7 w-32 text-[0.8rem]"
              value={r.value}
              placeholder={placeholder}
              onChange={(e) => update(i, { value: e.target.value })}
              data-testid="indicator-value"
            />
          )}
          <span className="text-muted-foreground text-xs">→</span>
          <IconSelect value={r.icon} onChange={(icon) => update(i, { icon: icon ?? "circle-grey" })} testId="indicator-icon" />
          <Button type="button" size="sm" variant="ghost" onClick={() => setRules(rules.filter((_, j) => j !== i))} aria-label="Remove rule">
            Remove
          </Button>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={rules.length >= MAX_INDICATOR_RULES}
          onClick={() =>
            setRules([
              ...rules,
              {
                op: ops.includes("lt") ? "lt" : "eq",
                value: fieldType === "flag" ? "Yes" : fieldType === "number" || fieldType === "cost" ? "0" : "",
                icon: INDICATOR_ICONS[rules.length === 0 ? 2 : rules.length === 1 ? 1 : 0]!,
              },
            ])
          }
          data-testid="indicator-add"
        >
          Add rule
        </Button>
        <div className="flex items-center gap-1.5 text-xs">
          <span className="text-muted-foreground">Otherwise</span>
          <IconSelect value={otherwise} onChange={setOtherwise} allowNone testId="indicator-otherwise" />
        </div>
        <label className="flex items-center gap-1.5 text-xs">
          <input type="checkbox" checked={showValue} onChange={(e) => setShowValue(e.target.checked)} data-testid="indicator-show-value" />
          Show the value too
        </label>
      </div>
    </fieldset>
  );
}
