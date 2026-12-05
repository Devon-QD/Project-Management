import { describe, expect, it } from "vitest";

import { javaMajorVersion, MPXJ_MIN_JAVA } from "@/modules/schedule/import/mpp-sidecar";

describe("javaMajorVersion", () => {
  it("parses modern and legacy version lines", () => {
    expect(javaMajorVersion('openjdk version "21.0.5" 2024-10-15')).toBe(21);
    expect(javaMajorVersion('openjdk version "17.0.21.1" 2026-11-17')).toBe(17);
    expect(javaMajorVersion('java version "1.8.0_402"')).toBe(8);
    expect(javaMajorVersion("garbage")).toBeNull();
  });

  it("requires the Java release the jar was compiled for", () => {
    expect(MPXJ_MIN_JAVA).toBe(21);
  });
});
