"use server";

import { z } from "zod";

import { requireSession } from "@/modules/auth/actions";
import { requirePermission } from "@/lib/permissions/check";
import { requireProjectOrNotFound } from "@/lib/live/resolve-project";
import { runHowManyByDate } from "@/modules/insights/build";
import { plainLanguageByDate } from "@/modules/insights/copy";

const schema = z.object({
  projectId: z.string().min(1),
  targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export async function howManyByDateAction(input: {
  projectId: string;
  targetDate: string;
}) {
  const session = await requireSession();
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    return { ok: false as const, error: "invalid_input" as const };
  }
  await requirePermission(session, "tasks.view", {
    projectId: parsed.data.projectId,
  });
  await requireProjectOrNotFound(parsed.data.projectId);
  const result = runHowManyByDate(
    parsed.data.projectId,
    parsed.data.targetDate
  );
  if ("error" in result) {
    return { ok: false as const, error: result.error };
  }
  return {
    ok: true as const,
    result,
    summary: plainLanguageByDate(
      result.percentiles,
      result.targetDate,
      result.weeks
    ),
  };
}
