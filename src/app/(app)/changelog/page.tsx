import type { Metadata } from "next";

import { PageHeader } from "@/components/page-header";
import { PageShell } from "@/components/page-shell";
import { CHANGELOG } from "@/lib/changelog";
import { APP_NAME, APP_VERSION } from "@/lib/constants";
import { formatDayMonth } from "@/lib/format";
import { MarkReleaseSeen } from "@/modules/changelog/mark-seen";

export const metadata: Metadata = { title: "What's new" };

export default function ChangelogPage() {
  return (
    <PageShell>
      <MarkReleaseSeen />
      <PageHeader
        title="What's new"
        description={`Changes in each version of ${APP_NAME}. You're on v${APP_VERSION}.`}
      />
      <ol className="flex max-w-3xl flex-col gap-4" data-testid="changelog">
        {CHANGELOG.map((entry) => {
          const current = entry.version === APP_VERSION;
          return (
            <li
              key={entry.version}
              id={`v${entry.version}`}
              className="bg-card text-card-foreground border-border rounded-lg border p-5 shadow-[var(--elevation-float)]"
              data-testid="changelog-entry"
            >
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="text-foreground font-mono text-sm font-semibold tabular-nums">
                  v{entry.version}
                </span>
                {current ? (
                  <span className="bg-primary/10 text-primary rounded-md px-2 py-0.5 text-xs font-medium">
                    Current
                  </span>
                ) : null}
                <time
                  dateTime={entry.date}
                  className="text-muted-foreground ml-auto text-xs tabular-nums"
                >
                  {formatDayMonth(entry.date)}
                </time>
              </div>
              <h2 className="mt-2 text-base font-semibold">{entry.title}</h2>
              <ul className="text-muted-foreground mt-2 list-disc space-y-1.5 pl-5 text-sm leading-relaxed">
                {entry.highlights.map((h) => (
                  <li key={h}>{h}</li>
                ))}
              </ul>
            </li>
          );
        })}
      </ol>
    </PageShell>
  );
}
