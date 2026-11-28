import { persistentArray } from "@/lib/persistence/state";
import { PROCUREMENT_PHASES } from "@/modules/procurement/packages/phases";
import { ensureLiveRoles } from "@/modules/users/roles-store";

/**
 * Mirrors code-defined reference data into the DB so every FK target and
 * lookup lives in SQL too. Roles persist org edits; new catalogue keys merge
 * in on boot without overwriting grants. Procurement phases still rebuild
 * from code.
 */
export function registerReferenceData() {
  ensureLiveRoles();
  persistentArray("procurement_phases", () =>
    PROCUREMENT_PHASES.map((phase) => ({
      id: phase.id,
      name: phase.name,
      summary: phase.summary,
      steps: phase.steps.map((step) => ({
        key: step.key,
        label: step.label,
        defaultWorkingDays: step.defaultWorkingDays,
        notes: step.notes ?? null,
      })),
    }))
  );
}
