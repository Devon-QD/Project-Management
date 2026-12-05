import { NextResponse } from "next/server";
import { z } from "zod";

import { logAudit } from "@/lib/audit/log";
import { issueAccountLink } from "@/lib/auth/account-links";
import { isLocalAuthRuntime } from "@/lib/auth/constants";
import { listLocalUsers } from "@/lib/auth/local-users";
import { hasBackupToken } from "@/lib/install/backup-token";
import { updateOrgSettings } from "@/lib/org/settings-store";
import { DEMO_ORG_ID } from "@/lib/permissions";
import {
  flushPersistence,
  reloadSqlCollections,
} from "@/lib/persistence/sync";
import { createUser } from "@/modules/users/store";
import { isAdminRole } from "@/modules/users/roles-store";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  full_name: z.string().trim().min(1).max(120),
  company_name: z.string().trim().max(120).optional(),
});

function isAdmin(u: { role_name: string; role_id: string; role_names?: string[] }) {
  return (
    isAdminRole(u.role_name, u.role_id) ||
    (u.role_names ?? []).some((n) => isAdminRole(n))
  );
}

/**
 * First Admin on a new customer install (scripts/ops/new-customer-admin.mjs).
 * Token-guarded like /api/internal/db-backup. Creates the Admin without a
 * password, sets the company name, and returns a single-use setup link
 * (72 hours). Run again with the same Admin email for a fresh link; once
 * the install has other people, it refuses anyone else.
 */
export async function POST(request: Request) {
  if (!hasBackupToken(request)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  if (!isLocalAuthRuntime()) {
    return NextResponse.json(
      { error: "Setup links need AUTH_MODE=local." },
      { status: 409 }
    );
  }
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid request" },
      { status: 400 }
    );
  }
  const { email, full_name, company_name } = parsed.data;

  await reloadSqlCollections(new Set(["users", "account_link_tokens"]), {
    force: true,
  });
  const users = listLocalUsers();
  let admin = users.find((u) => u.email === email) ?? null;
  let created = false;
  if (admin) {
    if (!isAdmin(admin) || admin.status === "deactivated") {
      return NextResponse.json(
        { error: `${email} exists but is not an active Admin.` },
        { status: 409 }
      );
    }
  } else {
    if (users.some((u) => u.status !== "deactivated")) {
      return NextResponse.json(
        {
          error:
            "This install already has people. Invite more from Settings → Users, or pass an existing Admin's email for a new setup link.",
        },
        { status: 409 }
      );
    }
    const result = createUser({ email, full_name, role_name: "Admin" });
    if ("error" in result) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }
    admin = result;
    created = true;
  }

  if (company_name) {
    updateOrgSettings(admin.org_id || DEMO_ORG_ID, { display_name: company_name });
  }
  const { url, link } = issueAccountLink({ user: admin, purpose: "setup" });
  await flushPersistence(null);

  await logAudit({
    org_id: admin.org_id,
    action: created ? "setup_admin_created" : "setup_admin_link",
    entity_type: "user",
    entity_id: admin.id,
    entity_label: admin.email,
    after_data: {
      company_name: company_name ?? null,
      link_expires_at: link.expires_at,
      via: "scripts/ops/new-customer-admin.mjs",
    },
  });

  return NextResponse.json({
    ok: true,
    created,
    email: admin.email,
    company_name: company_name ?? null,
    url,
    expires_at: link.expires_at,
  });
}
