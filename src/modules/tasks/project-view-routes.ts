import fs from "node:fs";
import path from "node:path";

import {
  PROJECT_VIEWS,
  type ProjectViewAvailability,
  type ProjectViewId,
} from "@/modules/tasks/project-views";

const APP_PROJECT =
  path.join(process.cwd(), "src/app/(app)/projects/[id]") + path.sep;

function pageExists(suffix: string): boolean {
  const file = path.join(APP_PROJECT, ...suffix.split("/"), "page.tsx");
  return fs.existsSync(file);
}

/**
 * Discover which PHASE/view pages exist on disk.
 * Re-runs each call so parallel agents lighting up routes activate links.
 */
export function discoverProjectViewAvailability(): ProjectViewAvailability {
  const out: ProjectViewAvailability = {};
  for (const view of PROJECT_VIEWS) {
    for (const suffix of view.suffixes) {
      if (pageExists(suffix)) {
        out[view.id as ProjectViewId] = { suffix };
        break;
      }
    }
  }
  return out;
}
