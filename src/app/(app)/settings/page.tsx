import Link from "next/link";
import {
  ArrowLeftRight,
  Blocks,
  Calculator,
  Download,
  Hash,
  KeyRound,
  Mail,
  Scaling,
  ScrollText,
  Shield,
  UserCog,
  Users,
  type LucideIcon,
} from "lucide-react";

import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import {
  densePadClass,
  floatHoverClass,
  floatSurfaceClass,
} from "@/components/ui/card";
import { hasPermission } from "@/lib/permissions/check";
import { sessionIsAdmin } from "@/lib/permissions/session-roles";
import { cn } from "@/lib/utils";
import { requireSession } from "@/modules/auth/actions";
import { cachedUpdateCheck } from "@/modules/updates/store";

type HubTile = {
  href: string;
  label: string;
  description: string;
  icon: LucideIcon;
  permission?: string;
  /** Admins only (no permission key covers it). */
  adminOnly?: boolean;
  group: "access" | "workspace";
};

const TILES: HubTile[] = [
  {
    href: "/admin/users",
    label: "Users",
    description: "Create people with a password, assign roles, lock, unlock, or delete accounts.",
    icon: UserCog,
    permission: "users.view",
    group: "access",
  },
  {
    href: "/admin/roles",
    label: "Roles",
    description: "Edit names and grants. Features grouped by module.",
    icon: Users,
    permission: "roles.view",
    group: "access",
  },
  {
    href: "/settings/audit",
    label: "Audit",
    description: "Every change and login — filter, diff, export CSV.",
    icon: ScrollText,
    permission: "audit.view",
    group: "access",
  },
  {
    href: "/settings/organization",
    label: "Organization",
    description: "Display name and sidebar colour for the whole org.",
    icon: Shield,
    permission: "settings.manage",
    group: "access",
  },
  {
    href: "/settings/security",
    label: "Security",
    description: "Org 2FA switch and your authenticator. Off until you turn it on.",
    icon: KeyRound,
    permission: "settings.manage",
    group: "access",
  },
  {
    href: "/settings/updates",
    label: "Updates",
    description: "See new versions and install one when you choose.",
    icon: Download,
    adminOnly: true,
    group: "access",
  },
  {
    href: "/settings/email",
    label: "Email",
    description: "SMTP or Resend. Secrets stay server-side.",
    icon: Mail,
    permission: "email_settings.manage",
    group: "workspace",
  },
  {
    href: "/settings/import-export",
    label: "Import / Export",
    description: "Schedule MSPDI, MPP, CSV/Excel, P6 — shared wizard + MSPDI export.",
    icon: ArrowLeftRight,
    permission: "schedule.view",
    group: "workspace",
  },
  {
    href: "/settings/scale",
    label: "Data and records",
    description: "Imports, subcontractor documents, safety, payment applications, API.",
    icon: Scaling,
    permission: "projects.view",
    group: "workspace",
  },
  {
    href: "/settings/extend",
    label: "Portal access",
    description: "Clients and subcontractors who can sign in.",
    icon: Blocks,
    permission: "projects.view",
    group: "workspace",
  },
  {
    href: "/settings/cost-codes",
    label: "Cost codes",
    description: "Organisation catalogue for budgets and POs.",
    icon: Hash,
    permission: "budget.view",
    group: "workspace",
  },
  {
    href: "/settings/custom-fields",
    label: "Custom fields",
    description: "Your own task and project fields, formulas and coloured indicators.",
    icon: Calculator,
    permission: "schedule.view",
    group: "workspace",
  },
];

/** Settings hub tile — same float radius / elevation / dense pad / soft hover as KPI + board. */
const tileClass = cn(
  "group flex h-full flex-col gap-3 outline-none",
  floatSurfaceClass,
  densePadClass,
  floatHoverClass,
  "focus-visible:ring-ring focus-visible:ring-2"
);

function TileGrid({ tiles }: { tiles: HubTile[] }) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {tiles.map((tile) => {
        const Icon = tile.icon;
        return (
          <li key={tile.href}>
            <Link href={tile.href} className={tileClass}>
              <span className="bg-muted text-foreground/80 inline-flex size-10 items-center justify-center rounded-md">
                <Icon className="size-5" aria-hidden />
              </span>
              <span>
                <span className="font-heading text-foreground block text-sm font-semibold">
                  {tile.label}
                </span>
                <span className="text-muted-foreground mt-1 block text-xs leading-snug">
                  {tile.description}
                </span>
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export default async function SettingsHubPage() {
  const session = await requireSession();
  const admin = sessionIsAdmin(session);
  const update = admin ? cachedUpdateCheck() : null;
  const visible = TILES.filter(
    (t) =>
      (!t.adminOnly || admin) &&
      (!t.permission || hasPermission(session, t.permission))
  ).map((t) =>
    t.href === "/settings/updates" && update?.available && update.latest
      ? { ...t, description: `Version ${update.latest.version} is available. Install it when you choose.` }
      : t
  );
  const access = visible.filter((t) => t.group === "access");
  const workspace = visible.filter((t) => t.group === "workspace");

  return (
    <PageShell rhythm="loose">
      <PageHeader
        title="Settings"
        description="Access, audit, and workspace controls in one place. Open a card for the full screen."
        breadcrumbs={
          <span className="text-muted-foreground inline-flex items-center gap-1.5 text-xs font-medium tracking-wide uppercase">
            <Shield className="size-3.5" aria-hidden />
            Hub
          </span>
        }
      />

      {access.length > 0 ? (
        <section className="space-y-3" aria-labelledby="hub-access">
          <h2
            id="hub-access"
            className={cn(
              "text-muted-foreground text-xs font-semibold tracking-wide uppercase"
            )}
          >
            Access &amp; audit
          </h2>
          <TileGrid tiles={access} />
        </section>
      ) : null}

      {workspace.length > 0 ? (
        <section className="space-y-3" aria-labelledby="hub-workspace">
          <h2
            id="hub-workspace"
            className="text-muted-foreground text-xs font-semibold tracking-wide uppercase"
          >
            Workspace
          </h2>
          <TileGrid tiles={workspace} />
        </section>
      ) : null}
    </PageShell>
  );
}
