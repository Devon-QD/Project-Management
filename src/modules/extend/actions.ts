"use server";

import { ensureDemoSeed } from "@/lib/demo/seed";
import { requirePermission } from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import { bundleProjectForSession, projectForSession } from "@/modules/projects/resolve";
import { flushPersistence } from "@/lib/persistence/sync";
import { logAudit } from "@/lib/audit/log";
import {
  hashPassword,
  getLocalUser,
  saveLocalUser,
} from "@/lib/auth/local-users";
import { extendBundle, invitePortalUser } from "@/modules/extend/store";

function boot() {
  ensureDemoSeed();
}

export async function extendBundleAction(projectId?: string) {
  const session = await requireSession();
  boot();
  await requirePermission(session, "projects.view");
  const project = bundleProjectForSession(session, projectId);
  if (!project) {
    return { projectId: "", portals: [] };
  }
  return { ...extendBundle(project.id), projectId: project.id };
}

export async function invitePortalUserAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "users.create");
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const display_name = String(formData.get("display_name") ?? "").trim();
  const portalRaw = String(formData.get("portal") ?? "client");
  const portal = portalRaw === "subcontractor" ? "subcontractor" : "client";
  const project_id = String(formData.get("project_id") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  if (!email || !display_name || !project_id || password.length < 8) {
    return { ok: false as const, error: "Fill in the email, name, project and a password of at least 8 characters." };
  }
  const project = projectForSession(session, project_id);
  if (!project) return { ok: false as const, error: "Choose a valid project." };

  let user = getLocalUser(email);
  if (!user) {
    user = {
      id: crypto.randomUUID(),
      org_id: session.org_id,
      email,
      password_hash: hashPassword(password),
      full_name: display_name,
      role_id: "00000000-0000-4000-8000-000000000015",
      role_name: "Viewer",
      role_ids: ["00000000-0000-4000-8000-000000000015"],
      role_names: ["Viewer"],
      status: "active",
      mfa_required: false,
      mfa_secret: null,
      failed_login_count: 0,
      locked_until: null,
    };
    saveLocalUser(user);
  }
  const row = invitePortalUser({
    org_id: session.org_id,
    email,
    display_name,
    portal,
    project_ids: [project.id],
    user_id: user.id,
  });
  await logAudit({
    session,
    org_id: session.org_id,
    action: "create",
    entity_type: "portal_user",
    entity_id: row.id,
    entity_label: row.email,
  });
  await flushPersistence(null);
  return { ok: true as const, row };
}

