"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { logAudit } from "@/lib/audit/log";
import { normalizeHex } from "@/lib/color/hsv";
import { requirePermission } from "@/lib/permissions/check";
import { DEFAULT_SIDEBAR_COLOR } from "@/lib/org/sidebar-brand";
import { getOrgSettings, updateOrgSettings } from "@/lib/org/settings-store";
import { flushPersistence, preparePgRequest } from "@/lib/persistence/sync";
import { requireSession } from "@/modules/auth/actions";
import { commitBeforeReply } from "@/lib/persistence/request";

export async function getOrgSettingsAction() {
  const session = await requireSession();
  return getOrgSettings(session.org_id);
}

export async function updateOrgSettingsAction(formData: FormData) {
  const session = await requireSession();
  try {
    await requirePermission(session, "settings.manage");
  } catch {
    return { ok: false as const, error: "Permission denied" };
  }

  const parsed = z
    .object({
      display_name: z.string().max(80).default(""),
      sidebar_color: z.string().default(DEFAULT_SIDEBAR_COLOR),
    })
    .safeParse({
      display_name: String(formData.get("display_name") ?? ""),
      sidebar_color: String(formData.get("sidebar_color") ?? DEFAULT_SIDEBAR_COLOR),
    });

  if (!parsed.success) {
    return { ok: false as const, error: "Invalid settings" };
  }

  const hex = normalizeHex(parsed.data.sidebar_color);
  if (!hex) {
    return { ok: false as const, error: "Enter a valid six-digit hex colour (#RRGGBB)." };
  }

  updateOrgSettings(session.org_id, { ...parsed.data, sidebar_color: hex });
  revalidatePath("/", "layout");
  revalidatePath("/settings/organization");
  await commitBeforeReply(session);
  return { ok: true as const };
}

export async function setOrgMfaEnabledAction(enabled: boolean) {
  const session = await requireSession();
  try {
    await requirePermission(session, "settings.manage");
  } catch {
    return { ok: false as const, error: "Permission denied" };
  }

  await preparePgRequest(null, { forceReload: true });
  const previous = getOrgSettings(session.org_id).mfa_enabled === true;
  const next = Boolean(enabled);
  if (previous === next) return { ok: true as const, enabled: next };

  updateOrgSettings(session.org_id, { mfa_enabled: next });
  await flushPersistence(null);
  await logAudit({
    session,
    org_id: session.org_id,
    action: next ? "org_mfa_enabled" : "org_mfa_disabled",
    entity_type: "org_settings",
    entity_id: session.org_id,
    entity_label: "Two-factor authentication",
    before_data: { mfa_enabled: previous },
    after_data: { mfa_enabled: next },
    changed_fields: ["mfa_enabled"],
  });
  revalidatePath("/settings");
  revalidatePath("/settings/security");
  revalidatePath("/settings/organization");
  return { ok: true as const, enabled: next };
}