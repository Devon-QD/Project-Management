import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Every server action that asks for a permission on project data must also say
 * which project, or check the user is on it. A role alone let a person open or
 * change records of projects they are not on.
 */
const PROJECT_KEYS =
  /^(projects|tasks|schedule|documents|field|punch|rfis|submittals|change_orders|meetings|contracts|procurement|budget|costs)\./;

/** These check the user's projects themselves. */
const GUARDS =
  /projectId|projectAcl|filterVisible|canViewProject|canSeeMaster|projectInOrg|canWriteProject|projectForSession|bundleProjectForSession|isProjectVisibleTo|resolveProjectId|authorizeFieldControlProject/;

/** Company-wide on purpose: no project's data is read or changed. */
const COMPANY_WIDE = new Set([
  "createProjectAction",
  "createProjectFromImportAction",
  "previewNewProjectScheduleAction",
  "listFieldDefsAction",
  "saveFieldDefAction",
  "deleteFieldDefAction",
  "escalateApprovalsAction",
  "sendProcurementDigestAction",
  "listCostCodesAction",
  "wizardMetaAction",
  "listViewsAction",
  "listOrgUsersForProjectAction",
]);

function actionFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return actionFiles(p);
    return /\.ts$/.test(e.name) &&
      !/\.test\.ts$/.test(e.name) &&
      /^"use server"/.test(readFileSync(p, "utf8"))
      ? [p]
      : [];
  });
}

describe("server actions on project data", () => {
  it("name the project they check", () => {
    const missing: string[] = [];
    for (const file of actionFiles("src")) {
      const src = readFileSync(file, "utf8");
      for (const m of src.matchAll(/^export async function (\w+)/gm)) {
        const body = src.slice(m.index, src.indexOf("\n}\n", m.index));
        const keys = [...body.matchAll(/requirePermission\(\s*session,\s*"([\w.]+)"/g)].map(
          (k) => k[1]!
        );
        if (!keys.some((k) => PROJECT_KEYS.test(k))) continue;
        if (GUARDS.test(body) || COMPANY_WIDE.has(m[1]!)) continue;
        missing.push(`${file}: ${m[1]}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
