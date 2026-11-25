import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DateText } from "@/components/date-text";
import { MoneyText } from "@/components/money-text";
import { cn } from "@/lib/utils";

export type CustomFieldType =
  "text" | "number" | "money" | "date" | "dropdown" | "person" | "checkbox";

export type CustomFieldDefinition = {
  key: string;
  label: string;
  type: CustomFieldType;
  options?: string[];
  required?: boolean;
};

type CustomFieldRendererProps = {
  field: CustomFieldDefinition;
  value: unknown;
  onChange?: (value: unknown) => void;
  readOnly?: boolean;
  className?: string;
};

/** Renders org-defined custom fields (SPEC §5). */
export function CustomFieldRenderer({
  field,
  value,
  onChange,
  readOnly,
  className,
}: CustomFieldRendererProps) {
  const id = `custom-${field.key}`;

  if (readOnly || !onChange) {
    return (
      <div className={cn("space-y-1", className)}>
        <p className="text-muted-foreground text-xs font-medium">
          {field.label}
        </p>
        <div className="text-foreground text-sm">
          {renderReadOnly(field, value)}
        </div>
      </div>
    );
  }

  return (
    <div className={cn("space-y-1.5", className)}>
      <Label htmlFor={id}>
        {field.label}
        {field.required ? " *" : ""}
      </Label>
      {field.type === "checkbox" ? (
        <div className="flex items-center gap-2">
          <Checkbox
            id={id}
            checked={Boolean(value)}
            onCheckedChange={(checked) => onChange(checked === true)}
          />
        </div>
      ) : field.type === "dropdown" ? (
        <select
          id={id}
          className="border-input h-8 w-full rounded-lg border bg-transparent px-2.5 text-sm"
          value={typeof value === "string" ? value : ""}
          onChange={(e) => onChange(e.target.value)}
        >
          <option value="">Select…</option>
          {(field.options ?? []).map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
      ) : (
        <Input
          id={id}
          type={
            field.type === "number" || field.type === "money"
              ? "number"
              : field.type === "date"
                ? "date"
                : "text"
          }
          value={value == null ? "" : String(value)}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </div>
  );
}

function renderReadOnly(field: CustomFieldDefinition, value: unknown) {
  if (value == null || value === "") return "—";
  switch (field.type) {
    case "money":
      return <MoneyText amount={Number(value)} />;
    case "date":
      return <DateText value={String(value)} />;
    case "checkbox":
      return value ? "Yes" : "No";
    default:
      return String(value);
  }
}
