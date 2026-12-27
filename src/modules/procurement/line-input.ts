import { z } from "zod";

/** One line of a request or an order, as the form sends it. */
export type LineInput = {
  description: string;
  qty: number;
  unit: string;
  price: number;
  cost_code_id: string;
};

const linesSchema = z
  .array(
    z.object({
      description: z.string().trim().min(1).max(500),
      qty: z.coerce.number().positive().finite(),
      unit: z.string().trim().max(20).default("ea"),
      price: z.coerce.number().nonnegative().finite(),
      cost_code_id: z.string().min(1),
    })
  )
  .min(1)
  .max(100);

/** Lines from the form's `lines` field; null when any line is incomplete. */
export function parseLines(raw: unknown): LineInput[] | null {
  let json: unknown;
  try {
    json = JSON.parse(String(raw ?? ""));
  } catch {
    return null;
  }
  const parsed = linesSchema.safeParse(json);
  return parsed.success
    ? parsed.data.map((l) => ({ ...l, unit: l.unit || "ea" }))
    : null;
}
