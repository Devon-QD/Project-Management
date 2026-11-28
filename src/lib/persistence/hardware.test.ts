import { describe, expect, it } from "vitest";

import { hardwareLimits, sizeHardware } from "@/lib/persistence/hardware";

/** Apple M3 Pro 18 GiB / 6P+6E — this office Mac. */
const M3_PRO = {
  logicalCpus: 12,
  performanceCpus: 6,
  ramBytes: 18 * 1024 * 1024 * 1024,
};

describe("hardware cluster sizing", () => {
  it("sizes workers from performance CPU cores, not 20/30 session tests", () => {
    const hw = sizeHardware(M3_PRO);
    expect(hw.workersFrom).toBe("cpu");
    expect(hw.workers).toBe(6);
    expect(hw.logicalCpus).toBe(12);
    expect(hw.poolFrom).toBe("ram");
    expect(hw.pgMaxFrom).toBe("ram");
    // 18 GiB × 25% / 10 MiB = 460 connections; 20 reserved / 6 workers = 73.
    expect(hw.pgMaxConnections).toBe(460);
    expect(hw.poolMax).toBe(73);
    expect(hw.poolTotal).toBe(73 * 6);
    expect(hw.poolTotal).toBeGreaterThan(30);
  });

  it("honors explicit env overrides", () => {
    const hw = sizeHardware({
      ...M3_PRO,
      env: {
        PM_TU_WORKERS: "8",
        PM_TU_PG_MAX_CONNECTIONS: "200",
        PM_TU_PG_POOL_MAX: "11",
      },
    });
    expect(hw.workers).toBe(8);
    expect(hw.workersFrom).toBe("env");
    expect(hw.pgMaxConnections).toBe(200);
    expect(hw.pgMaxFrom).toBe("env");
    expect(hw.poolMax).toBe(11);
    expect(hw.poolFrom).toBe("env");
  });

  it("recomputes the pool when only max_connections is overridden", () => {
    const hw = sizeHardware({
      ...M3_PRO,
      env: { PM_TU_PG_MAX_CONNECTIONS: "200" },
    });
    expect(hw.workers).toBe(6);
    expect(hw.pgMaxConnections).toBe(200);
    expect(hw.poolMax).toBe(Math.floor((200 - 20) / 6));
    expect(hw.poolFrom).toBe("ram");
  });

  it("keeps a floor on small RAM hosts", () => {
    const hw = sizeHardware({
      logicalCpus: 4,
      performanceCpus: 4,
      ramBytes: 4 * 1024 * 1024 * 1024,
    });
    expect(hw.workers).toBe(4);
    expect(hw.pgMaxConnections).toBeGreaterThanOrEqual(100);
    expect(hw.poolMax).toBeGreaterThanOrEqual(4);
  });

  it("detects this host without a software login cap", () => {
    const hw = hardwareLimits({});
    expect(hw.workersFrom).toBe("cpu");
    expect(hw.poolFrom).toBe("ram");
    expect(hw.workers).toBe(hw.performanceCpus);
    expect(hw).not.toHaveProperty("loginCap");
    expect(hw).not.toHaveProperty("maxLogins");
  });
});
