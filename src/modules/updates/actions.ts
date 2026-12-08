"use server";

import { logAudit } from "@/lib/audit/log";
import { APP_VERSION } from "@/lib/constants";
import { sessionIsAdmin } from "@/lib/permissions/session-roles";
import { flushPersistence } from "@/lib/persistence/sync";
import { requireSession } from "@/modules/auth/actions";
import {
  checkForUpdate,
  readUpdateRequest,
  readUpdateStatus,
  readUpdaterInfo,
  updateOverview,
  writeUpdateRequest,
  type UpdateOverview,
} from "@/modules/updates/store";

type Result = { ok: true; overview: UpdateOverview } | { ok: false; error: string };

async function requireAdmin() {
  const session = await requireSession();
  if (!sessionIsAdmin(session)) throw new Error("Only Admins can manage updates.");
  return session;
}

/** "Check now": ask GitHub straight away (at most every 30 seconds). */
export async function checkForUpdatesNowAction(): Promise<Result> {
  try {
    await requireAdmin();
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  await checkForUpdate({ force: true });
  return { ok: true, overview: updateOverview() };
}

/**
 * "Install update": the only way an update starts. Writes the request the
 * host updater acts on; the app itself never downloads or installs.
 */
export async function installUpdateAction(version: string): Promise<Result> {
  let session;
  try {
    session = await requireAdmin();
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  const check = await checkForUpdate();
  if (!check.available || !check.latest || check.latest.version !== version) {
    return {
      ok: false,
      error: "That version is no longer the latest update. Check again.",
    };
  }
  if (!readUpdaterInfo()) {
    return {
      ok: false,
      error:
        "This machine has no updater running, so updates are installed by hand (run install.sh from the new bundle).",
    };
  }
  const pending = readUpdateRequest();
  const status = readUpdateStatus();
  if (pending || (status && ["queued", "downloading", "installing"].includes(status.state))) {
    return { ok: false, error: "An update is already under way." };
  }
  const requested_at = new Date().toISOString();
  writeUpdateRequest({
    version,
    from_version: APP_VERSION,
    requested_by: session.email,
    requested_at,
  });
  await logAudit({
    session,
    org_id: session.org_id,
    action: "update_requested",
    entity_type: "system",
    entity_id: version,
    entity_label: `EdgeProjects ${version}`,
    before_data: { version: APP_VERSION },
    after_data: { version },
  });
  // The updater may replace this app within seconds: save the audit row now,
  // not on the next batched write.
  await flushPersistence(null);
  return { ok: true, overview: updateOverview() };
}
