import { listPortalUsers } from "@/modules/extend/store";

/** Invited portal accounts land on their portal after login, not the staff hub. */
export function portalHomeForEmail(email: string): string | null {
  const row = listPortalUsers().find(
    (p) => p.email.toLowerCase() === email.trim().toLowerCase()
  );
  if (!row) return null;
  return row.portal === "subcontractor" ? "/portal/sub" : "/portal/client";
}
