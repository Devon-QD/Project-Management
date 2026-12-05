/**
 * Production Node cluster for next start. Worker count comes from CPU cores
 * and the Postgres pool from RAM / max_connections — not a 20–30 login cap.
 * Each worker has its own RAM cache; Postgres is the source of truth.
 */
import cluster from "node:cluster";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import next from "next";

import { applyHardwareEnv } from "./pm-tu-hardware.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(root);

const hw = applyHardwareEnv();
const port = Number(process.env.PM_TU_PORT || 3000);
const host = process.env.PM_TU_HOST || "0.0.0.0";
const workers = hw.workers;
const pidPath = path.join(root, ".data", "server.pid");
/** src/lib/install/boot-guard.ts BOOT_GUARD_EXIT_CODE (EX_CONFIG). */
const BOOT_GUARD_EXIT_CODE = 78;

function writePid(pid) {
  fs.mkdirSync(path.dirname(pidPath), { recursive: true });
  fs.writeFileSync(pidPath, String(pid));
}

function clearPid(pid) {
  try {
    if (fs.readFileSync(pidPath, "utf8").trim() === String(pid)) fs.unlinkSync(pidPath);
  } catch {
    // already gone
  }
}

if (cluster.isPrimary) {
  console.log(
    `[pm-tu] cluster primary ${process.pid} starting ${workers} workers on ${host}:${port}` +
      ` (cpu ${hw.performanceCpus}P/${hw.logicalCpus} ram ${hw.ramMiB}MiB` +
      ` pool ${hw.poolMax} pg_max ${hw.pgMaxConnections}; no login cap)`
  );
  writePid(process.pid);
  for (let i = 0; i < workers; i++) cluster.fork();
  cluster.on("exit", (worker, code, signal) => {
    if (code === BOOT_GUARD_EXIT_CODE) {
      // The boot guard refused this setup: restarting would only loop.
      if (!shuttingDown) {
        console.error(
          `[pm-tu] worker ${worker.process.pid} refused to start (boot guard); stopping. Fix the setup above and start again.`
        );
        process.exitCode = BOOT_GUARD_EXIT_CODE;
        shutdown("SIGTERM");
      }
    }
    // Shutting down: the primary exits once the last worker is gone (with
    // exit code 78 after a boot-guard refusal).
    if (shuttingDown) return;
    console.error(
      `[pm-tu] worker ${worker.process.pid} exited (${signal || code}); restarting`
    );
    cluster.fork();
  });
  let shuttingDown = false;
  const shutdown = (sig) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[pm-tu] cluster primary got ${sig}; stopping workers`);
    for (const worker of Object.values(cluster.workers ?? {})) {
      worker?.process.kill(sig);
    }
    clearPid(process.pid);
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("exit", () => clearPid(process.pid));
} else {
  const nextFactory = next.default ?? next;
  const app = nextFactory({ dev: false, hostname: host, port, dir: root });
  const handle = app.getRequestHandler();
  try {
    await app.prepare();
  } catch (err) {
    if (err?.name === "BootGuardError" || err?.bootGuard === true) {
      // Already logged by the guard; tell the primary not to restart us.
      process.exit(BOOT_GUARD_EXIT_CODE);
    }
    throw err;
  }
  const server = http.createServer((req, res) => {
    handle(req, res);
  });
  server.listen(port, host, () => {
    console.log(`[pm-tu] worker ${process.pid} listening ${host}:${port}`);
  });
}
