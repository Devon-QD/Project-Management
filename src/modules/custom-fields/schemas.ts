import { z } from "zod";

import { FIELD_SCOPES, FIELD_TYPES, ROLLUPS } from "@/lib/formula/fields";
import { INDICATOR_ICONS, INDICATOR_OPS, MAX_INDICATOR_RULES } from "@/lib/formula/indicators";
import { MAX_FORMULA_LENGTH } from "@/lib/formula/tokenizer";

export const indicatorSpecSchema = z.object({
  rules: z
    .array(
      z.object({
        op: z.enum(INDICATOR_OPS),
        value: z.string().trim().max(100),
        icon: z.enum(INDICATOR_ICONS),
      })
    )
    .max(MAX_INDICATOR_RULES),
  otherwise: z.enum(INDICATOR_ICONS).nullable(),
  show_value: z.boolean(),
});

/** What the field editor sends. `id` set = change that field. */
export const fieldDefInputSchema = z.object({
  id: z.string().min(1).max(80).optional(),
  label: z
    .string()
    .trim()
    .min(1, "Give the field a name.")
    .max(60, "Keep the name to 60 characters.")
    .refine((v) => !/[[\]]/.test(v), "A field name cannot contain [ or ]."),
  scope: z.enum(FIELD_SCOPES),
  field_type: z.enum(FIELD_TYPES),
  formula: z.string().max(MAX_FORMULA_LENGTH, `Keep the formula to ${MAX_FORMULA_LENGTH} characters.`).nullish(),
  indicators: indicatorSpecSchema.nullish(),
  options: z.array(z.string().trim().min(1).max(60)).max(50, "A list can have up to 50 choices.").nullish(),
  rollup: z.enum(ROLLUPS).nullish(),
  decimals: z.number().int().min(0).max(6).nullish(),
});

export type FieldDefInput = z.infer<typeof fieldDefInputSchema>;
