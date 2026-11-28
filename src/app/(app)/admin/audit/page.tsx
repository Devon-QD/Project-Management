import { redirect } from "next/navigation";

/** Audit moved to the combined Settings → Audit page. */
export default function AdminAuditRedirect() {
  redirect("/settings/audit");
}
