import { execFileSync } from "node:child_process";
import os from "node:os";

/**
 * Size the Next cluster and node-postgres pool from this host's CPU and RAM.
 * Concurrent logins are not capped in software — only these hardware limits.
 *
 * Workers: Apple Silicon performance cores (else logical CPUs).
 * Postgres max_connections: remaining RAM after OS + Node working set,
 *   also capped at 25% of RAM at ~10 MiB per backend.
 * Pool per worker: leftover connections after a reserved admin slice,
 *   split across those workers.
 */
const MIB = 1024 * 1024;
const NODE_MIB_PER_WORKER = 512;
const OS_MIB = 4096;
const MIB_PER_CONN = 10;
const RESERVED_CONNECTIONS = 20;
const RAM_SHARE = 0.25;

export type HardwareInput = {
  logicalCpus: number;
  performanceCpus: number;
  ramBytes: number;
  env?: NodeJS.Dict<string>;
};

export type HardwareLimits = {
  logicalCpus: number;
  performanceCpus: number;
  ramBytes: number;
  ramMiB: number;
  workers: number;
  pgMaxConnections: number;
  reservedConnections: number;
  poolMax: number;
  poolTotal: number;
  workersFrom: "env" | "cpu";
  poolFrom: "env" | "ram";
  pgMaxFrom: "env" | "ram";
};

function parsePositiveInt(raw: string | undefined): number | null {
  if (raw == null || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : null;
}

export function detectPerformanceCpus(logical: number): number {
  if (process.platform === "darwin") {
    try {
      const n = Number(
        execFileSync("sysctl", ["-n", "hw.perflevel0.logicalcpu"], {
          encoding: "utf8",
        }).trim()
      );
      if (Number.isFinite(n) && n >= 1) {
        return Math.min(logical, Math.floor(n));
      }
    } catch {
      // Intel Mac, missing sysctl, or sandbox
    }
  }
  return Math.max(1, logical);
}

export function sizeHardware(input: HardwareInput): HardwareLimits {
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
  const ramShareMax = Math.max(
    100,
    Math.floor((ramMiB * RAM_SHARE) / MIB_PER_CONN)
  );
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

export function detectHardware(
  env: NodeJS.Dict<string> = process.env
): HardwareInput {
  const logicalCpus = os.availableParallelism?.() ?? os.cpus().length;
  return {
    logicalCpus,
    performanceCpus: detectPerformanceCpus(logicalCpus),
    ramBytes: os.totalmem(),
    env,
  };
}

export function hardwareLimits(
  env: NodeJS.Dict<string> = process.env
): HardwareLimits {
  return sizeHardware(detectHardware(env));
}

/** Fill unset PM_TU_* sizing env vars from this host. Explicit values win. */
export function applyHardwareEnv(
  env: NodeJS.ProcessEnv = process.env
): HardwareLimits {
  const hw = hardwareLimits(env);
  env.PM_TU_WORKERS ??= String(hw.workers);
  env.PM_TU_PG_POOL_MAX ??= String(hw.poolMax);
  env.PM_TU_PG_MAX_CONNECTIONS ??= String(hw.pgMaxConnections);
  return hw;
}
