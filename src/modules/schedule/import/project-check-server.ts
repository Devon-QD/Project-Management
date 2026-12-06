import path from "node:path";

import { MPXJ_JAR_REL } from "@/modules/schedule/import/mpp-sidecar";
import { checkForProject, type ProjectCheck } from "@/modules/schedule/import/project-check";
import { loadMspdiSchema, type MspdiSchema } from "@/modules/schedule/import/mspdi-schema";

let schema: MspdiSchema | null | undefined;

/** Microsoft's MSPDI schema from MPXJ's jar, read once per process; null without the jar. */
function mspdiSchema(): MspdiSchema | null {
  if (schema === undefined) {
    try {
      schema = loadMspdiSchema(path.join(process.cwd(), MPXJ_JAR_REL));
    } catch {
      schema = null;
    }
  }
  return schema;
}

/** Check an exported MSPDI file the way Microsoft Project will read it (1.34). */
export function checkExportForProject(xml: string, limit = 25): ProjectCheck {
  return checkForProject(xml, { schema: mspdiSchema(), limit });
}
