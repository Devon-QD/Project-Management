import Link from "next/link";

import { APP_NAME } from "@/lib/constants";

export default function PortalLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="bg-background min-h-screen">
      <header className="border-b px-6 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-heading text-lg font-bold">{APP_NAME} Portal</p>
            <p className="text-muted-foreground text-xs">
              Shared items only · America/Port_of_Spain
            </p>
          </div>
          <nav className="flex gap-3 text-sm">
            <Link className="underline" href="/portal/client">
              Client
            </Link>
            <Link className="underline" href="/portal/sub">
              Subcontractor
            </Link>
            <Link className="text-muted-foreground underline" href="/login">
              Staff login
            </Link>
          </nav>
        </div>
      </header>
      <main className="p-6">{children}</main>
    </div>
  );
}
