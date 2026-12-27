import Link from "next/link";

import { cn } from "@/lib/utils";

const ITEMS = [
  { key: "diary", suffix: "daily-logs?site=1", label: "Diary" },
  { key: "hours", suffix: "timesheets", label: "Hours" },
  { key: "punch", suffix: "punch", label: "Punch" },
  { key: "photos", suffix: "photos", label: "Photos" },
  { key: "calendar", suffix: "calendar", label: "Next 3 weeks" },
] as const;

export function FieldSiteNav({
  projectId,
  active,
}: {
  projectId: string;
  active: (typeof ITEMS)[number]["key"];
}) {
  return (
    <nav
      className="bg-background/90 sticky bottom-0 z-20 mt-6 flex border-t backdrop-blur-md sm:static"
      data-testid="field-site-nav"
      aria-label="Site"
    >
      {ITEMS.map((item) => (
        <Link
          key={item.key}
          href={`/projects/${projectId}/field/${item.suffix}`}
          aria-current={active === item.key ? "page" : undefined}
          className={cn(
            "flex min-h-14 flex-1 items-center justify-center px-1 text-center text-sm font-medium",
            active === item.key ? "text-foreground" : "text-muted-foreground"
          )}
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}
