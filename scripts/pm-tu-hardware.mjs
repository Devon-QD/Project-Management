/**
 * Size Next workers (CPU) and the Postgres pool (RAM / max_connections).
 * Keep in sync with src/lib/persistence/hardware.ts.
 * Concurrent logins are not capped in software.
 */
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MIB = 1024 * 1024;
const NODE_MIB_PER_WORKER = 512;
const OS_MIB = 4096;
const MIB_PER_CONN = 10;
const RESERVED_CONNECTIONS = 20;
const RAM_SHARE = 0.25;

function parsePositiveInt(raw) {
  if (raw == null || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : null;
}

export function detectPerformanceCpus(logical) {
  if (process.platform === "darwin") {
    try {
      const n = Number(
        execFileSync("sysctl", ["-n", "hw.perflevel0.logicalcpu"], {
          encoding: "utf8",
        }).trim()
      );
      if (Number.isFinite(n) && n >= 1) return Math.min(logical, Math.floor(n));
    } catch {
      // Intel Mac or sysctl unavailable
    }
  }
  return Math.max(1, logical);
}

export function sizeHardware(input) {
  const env = input.env ?? {};
  const logicalCpus = Math.max(1, Math.floor(input.logicalCpus) || 1);
  const performanceCpus = Math.max(1, Math.floor(input.performanceCpus) || 1);
  const ramBytes = Math.max(0, input.ramBytes);
  const ramMiB = Math.floor(ramBytes / MIB);

  const envWorkers = parsePositiveInt(env.PM_TU_WORKERS);
  const workers = envWorkers ?? performanceCpus;
  const workersFrom = envWorkers != null ? "env" : "cpu";

  const nodeMiB = workers * NODE_MIB_PER_WORKER;
  const ramForConnMiB = Math.max(512, ramMiB - nodeMiB - OS_MIB);
  const ramHeadroomMax = Math.max(100, Math.floor(ramForConnMiB / MIB_PER_CONN));
  const ramShareMax = Math.max(100, Math.floor((ramMiB * RAM_SHARE) / MIB_PER_CONN));
  const ramPgMax = Math.min(ramHeadroomMax, ramShareMax);

  const envPgMax = parsePositiveInt(env.PM_TU_PG_MAX_CONNECTIONS);
  const pgMaxConnections = envPgMax ?? ramPgMax;
  const pgMaxFrom = envPgMax != null ? "env" : "ram";

  const envPool = parsePositiveInt(env.PM_TU_PG_POOL_MAX);
  const budget = Math.max(workers, pgMaxConnections - RESERVED_CONNECTIONS);
  const ramPool = Math.max(4, Math.floor(budget / workers));
  const poolMax = envPool ?? ramPool;
  const poolFrom = envPool != null ? "env" : "ram";

  return {
    logicalCpus,
    performanceCpus,
    ramBytes,
    ramMiB,
    workers,
    pgMaxConnections,
    reservedConnections: RESERVED_CONNECTIONS,
    poolMax,
    poolTotal: poolMax * workers,
    workersFrom,
    poolFrom,
    pgMaxFrom,
  };
}

export function detectHardware(env = process.env) {
  const logicalCpus = os.availableParallelism?.() ?? os.cpus().length;
  return {
    logicalCpus,
    performanceCpus: detectPerformanceCpus(logicalCpus),
    ramBytes: os.totalmem(),
    env,
  };
}

export function hardwareLimits(env = process.env) {
  return sizeHardware(detectHardware(env));
}

export function applyHardwareEnv(env = process.env) {
  const hw = hardwareLimits(env);
  env.PM_TU_WORKERS ??= String(hw.workers);
  env.PM_TU_PG_POOL_MAX ??= String(hw.poolMax);
  env.PM_TU_PG_MAX_CONNECTIONS ??= String(hw.pgMaxConnections);
  return hw;
}

const isMain =
  process.argv[1] &&
  path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1]);

if (isMain) {
  const hw = hardwareLimits();
  if (process.argv.includes("--export")) {
    process.stdout.write(
      `export PM_TU_WORKERS=${hw.workers}\n` +
        `export PM_TU_PG_POOL_MAX=${hw.poolMax}\n` +
        `export PM_TU_PG_MAX_CONNECTIONS=${hw.pgMaxConnections}\n`
    );
  } else {
    process.stdout.write(`${JSON.stringify(hw, null, 2)}\n`);
  }
}
