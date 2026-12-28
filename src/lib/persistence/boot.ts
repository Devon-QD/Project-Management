import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { dataDir, getDataBackend } from "@/lib/persistence/db";
import { startLiveListener, stopLiveListener } from "@/lib/live/listen";
import {
  bootPersistence,
  flushPersistence,
  persistenceDb,
} from "@/lib/persistence/sync";

/** Builds and DATA_BACKEND=memory never open the data dir. */
export function persistenceEnabled() {
  if (process.env.PM_TU_PERSISTENCE === "off") return false;
  if (process.env.NEXT_PHASE === "phase-production-build") return false;
  return getDataBackend() !== "memory";
}

async function loadAllStores() {
  await Promise.all([
    import("@/lib/auth/local-users"),
    import("@/lib/auth/account-links"),
    import("@/lib/auth/user-sessions"),
    import("@/lib/email/store"),
    import("@/lib/events/store"),
    import("@/lib/files/store"),
    import("@/lib/secrets/store"),
    import("@/modules/announcements/store"),
    import("@/modules/budget/store"),
    import("@/modules/contracts/store"),
    import("@/modules/budget/cost-entries"),
    import("@/modules/directory/store"),
    import("@/modules/documents/store"),
    import("@/modules/extend/store"),
    import("@/modules/field/daily-logs"),
    import("@/modules/field/photos"),
    import("@/modules/field-control/store"),
    import("@/modules/mentions/store"),
    import("@/modules/notifications/rules"),
    import("@/modules/notifications/store"),
    import("@/modules/procurement/store"),
    import("@/modules/procurement/packages/store"),
    import("@/modules/procurement/suppliers/store"),
    import("@/modules/projects/store"),
    import("@/modules/reports/store"),
    import("@/modules/scale/store"),
    import("@/modules/scale/integrations"),
    import("@/modules/schedule/baselines"),
    import("@/modules/schedule/master-store"),
    import("@/modules/schedule/import/store"),
    import("@/modules/tasks/store"),
  ]);
}

/** Hour (0–23) in America/Port_of_Spain. */
function astHour(now = new Date()) {
  return Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "America/Port_of_Spain",
      hour: "2-digit",
      hourCycle: "h23",
    }).format(now)
  );
}

/**
 * Local stand-in for Inngest: daily digests, reminders and the contract
 * clock, Monday's reports, and the email outbox every minute.
 * Off with PM_TU_LOCAL_CRON=off.
 */
function startLocalDigestTimer(tokenDir: string) {
  if (process.env.PM_TU_LOCAL_CRON === "off") return;
  const port = process.env.PORT ?? "3000";
  /** Jobs run once a day from their hour (Trinidad time); each route checks. */
  const jobs: { path: string; from: number; mondayOnly?: boolean }[] = [
    // First of the day, before work changes the figures.
    { path: "indicator-history", from: 5 },
    { path: "contract-clock", from: 6 },
    { path: "backup-check", from: 7 },
    { path: "procurement-daily", from: 6 },
    { path: "overdue-digest", from: 7 },
    { path: "episode-reminders", from: 7 },
    { path: "notification-digest", from: 7 },
    { path: "weekly-reports", from: 7, mondayOnly: true },
  ];
  const call = async (job: string) => {
    try {
      const token = fs.readFileSync(path.join(tokenDir, "backup.token"), "utf8");
      const res = await fetch(`http://127.0.0.1:${port}/api/internal/${job}`, {
        method: "POST",
        headers: { "x-backup-token": token },
        // A login redirect must count as a failure, not a success.
        redirect: "manual",
      });
      if (!res.ok) console.warn(`[${job}] local tick failed: ${res.status}`);
    } catch {
      // server not listening yet — next tick retries
    }
  };
  const tick = async () => {
    const hour = astHour();
    const monday = new Date(Date.now() - 4 * 3_600_000).getUTCDay() === 1;
    for (const job of jobs) {
      if (hour < job.from || (job.mondayOnly && !monday)) continue;
      await call(job.path);
    }
  };
  let sending = false;
  const sendEmail = async () => {
    if (sending) return;
    sending = true;
    await call("email-queue");
    sending = false;
  };
  setInterval(() => void sendEmail(), 60_000).unref();
  setTimeout(() => void tick(), 45_000).unref();
  setInterval(() => void tick(), 15 * 60_000).unref();
}

export async function startPersistence() {
  if (!persistenceEnabled()) {
    console.warn(
      "[persistence] disabled — data is in-memory only for this process"
    );
    return;
  }
  const db = await bootPersistence({
    onHydrated: async () => {
      const { registerReferenceData } =
        await import("@/lib/persistence/reference");
      registerReferenceData();
      await loadAllStores();
      // Sample accounts (@pm-tu.local) on an internet-facing install: refuse.
      const { enforceBootGuard } = await import("@/lib/install/boot-guard");
      const { listLocalUsers } = await import("@/lib/auth/local-users");
      enforceBootGuard({ users: listLocalUsers() });
      const { ensureContractLibrary } = await import("@/modules/contracts/library");
      ensureContractLibrary();
      const { ensureDemoSeed, ensureDemoFidicContract } = await import("@/lib/demo/seed");
      const { allowDemoSeed, demoSeedMode } = await import("@/lib/persistence/state");
      if (allowDemoSeed()) {
        ensureDemoSeed();
        ensureDemoFidicContract();
      } else {
        const { skipsSampleData } = await import("@/lib/install/config");
        console.log(
          skipsSampleData()
            ? `[persistence] skipping demo seed (PM_TU_PROVISION=${process.env.PM_TU_PROVISION?.trim()})`
            : `[persistence] skipping demo seed (${demoSeedMode()}: live DB already has rows; skipDemoSeed)`
        );
      }
      // Standalone install on an empty database: the `administrator` account.
      const { ensureDefaultAdmin } = await import("@/lib/install/default-admin");
      if (ensureDefaultAdmin().created) {
        console.log(
          "[install] new install: created the administrator account (change the password at first sign-in)"
        );
      }
      const { ensureBudgetLedger } = await import("@/modules/budget/ledger");
      ensureBudgetLedger();
      const { fillEmptyWbsCodes, backfillTaskStatusEvents } = await import(
        "@/modules/tasks/store"
      );
      const filled = fillEmptyWbsCodes();
      if (filled.updated) {
        console.log(
          `[persistence] assigned outline WBS to ${filled.updated} task(s) with empty wbs_code`
        );
      }
      const statusBackfill = backfillTaskStatusEvents();
      if (statusBackfill.inserted) {
        console.log(
          `[persistence] backfilled ${statusBackfill.inserted} task_status_event(s)`
        );
      }
      // At risk / Blocked episodes (1.46.0) for tasks flagged before them.
      const { backfillRiskEpisodes } = await import("@/modules/tasks/episode-backfill");
      const episodeBackfill = backfillRiskEpisodes();
      if (episodeBackfill.opened) {
        console.log(
          `[persistence] opened ${episodeBackfill.opened} at-risk / blocked episode(s) for tasks flagged before 1.46.0`
        );
      }
      const { backfillFirstResourceRates } = await import(
        "@/modules/schedule/import/store"
      );
      const rateBackfill = backfillFirstResourceRates();
      if (rateBackfill.inserted) {
        console.log(
          `[persistence] gave ${rateBackfill.inserted} resource(s) a first rate row from their standard rate`
        );
      }
      const { fillEmptyProjectDatesFromSchedule } = await import(
        "@/modules/projects/schedule-dates"
      );
      const dated = fillEmptyProjectDatesFromSchedule();
      if (dated.updated) {
        console.log(
          `[persistence] copied schedule dates onto ${dated.updated} project(s) with empty start/finish`
        );
      }
      await import("@/modules/notifications/targets");
      const { sweepOrphanNotices } = await import(
        "@/modules/notifications/dismiss"
      );
      const orphans = sweepOrphanNotices();
      if (orphans.notifications || orphans.alerts || orphans.mentions) {
        console.log(
          `[persistence] swept orphan notices notifications=${orphans.notifications} alerts=${orphans.alerts} mentions=${orphans.mentions}`
        );
      }
    },
  });
  const recentAuth = (
    await db.query<{
      id: string;
      occurred_at: string;
      org_id: string | null;
      actor_id: string | null;
      event_key: string;
      ip: string | null;
      user_agent: string | null;
      request_id: string | null;
      metadata: Record<string, unknown>;
      prev_hash: string | null;
      hash: string;
    }>(
      "SELECT * FROM audit_log WHERE source = 'auth' AND occurred_at > now() - interval '1 day' ORDER BY seq"
    )
  ).rows;
  const { _primeAuthEventCache } = await import("@/lib/audit/store");
  _primeAuthEventCache(
    recentAuth.map((r) => {
      const m = r.metadata ?? {};
      const str = (k: string) =>
        typeof m[k] === "string" ? (m[k] as string) : null;
      return {
        id: r.id,
        org_id: r.org_id,
        occurred_at: r.occurred_at,
        event_type: r.event_key,
        user_id: r.actor_id,
        email_attempted: str("email_attempted"),
        ip: r.ip,
        city: str("city"),
        region: str("region"),
        country: str("country"),
        user_agent: r.user_agent,
        new_device: Boolean(m.new_device),
        new_country: Boolean(m.new_country),
        suspicious: Boolean(m.suspicious),
        suspicious_reason: str("suspicious_reason"),
        failure_reason: str("failure_reason"),
        request_id: r.request_id,
        prev_hash: r.prev_hash,
        hash: r.hash,
      };
    })
  );
  const tokenDir = dataDir();
  fs.mkdirSync(tokenDir, { recursive: true });
  fs.writeFileSync(
    path.join(tokenDir, "backup.token"),
    randomBytes(24).toString("hex"),
    { mode: 0o600 }
  );
  console.log(`[persistence] ready on ${db.describe}`);
  await startLiveListener();
  startLocalDigestTimer(tokenDir);

  // With NEXT_MANUAL_SIG_HANDLE (npm start) we own shutdown: flush, close, exit.
  // Without it Next's own handler also runs, so this is a best-effort flush.
  const ownsShutdown = Boolean(process.env.NEXT_MANUAL_SIG_HANDLE);
  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    try {
      await stopLiveListener();
      await flushPersistence(null, { all: true, strict: false });
      await persistenceDb()?.close();
    } catch (err) {
      console.error("[persistence] shutdown flush failed:", err);
    }
    if (ownsShutdown) process.exit(0);
  };
  for (const sig of ["SIGTERM", "SIGINT"] as const) {
    process.prependListener(sig, () => void shutdown());
  }
}
