import { describe, expect, it } from "vitest";

import { hexToHsv, hsvToHex, normalizeHex, rgbToHex, rgbToHsv } from "@/lib/color/hsv";

describe("hsv color utils", () => {
  it("round-trips brand teal", () => {
    const hsv = hexToHsv("#0f766e")!;
    const back = hsvToHex(hsv.h, hsv.s, hsv.v);
    expect(back).toBe("#0f766e");
  });

  it("normalizes hex", () => {
    expect(normalizeHex("#0F766E")).toBe("#0f766e");
    expect(normalizeHex("not-a-color")).toBeNull();
  });

  it("converts rgb to hsv", () => {
    const { r, g, b } = { r: 15, g: 118, b: 110 };
    const hsv = rgbToHsv(r, g, b);
    expect(rgbToHex(r, g, b)).toBe("#0f766e");
    expect(hsvToHex(hsv.h, hsv.s, hsv.v)).toBe("#0f766e");
  });
});