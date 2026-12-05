import { describe, expect, it } from "vitest";

import { isStaleBuildError } from "./stale-build";

describe("isStaleBuildError", () => {
  it("spots server actions missing after a deploy", () => {
    expect(
      isStaleBuildError(new Error('Server Action "00c2150223af" was not found on the server.'))
    ).toBe(true);
    expect(
      isStaleBuildError(
        new Error('Failed to find Server Action "00c2". This request might be from an older or newer deployment.')
      )
    ).toBe(true);
  });

  it("ignores ordinary failures", () => {
    expect(isStaleBuildError(new Error("Failed to fetch"))).toBe(false);
    expect(isStaleBuildError(undefined)).toBe(false);
  });
});
