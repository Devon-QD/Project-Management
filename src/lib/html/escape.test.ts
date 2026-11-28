import { describe, expect, it } from "vitest";

import { cssString, csvCell, escapeHtml, html } from "@/lib/html/escape";

describe("escaping", () => {
  it("escapes HTML in values but not in nested safe fragments", () => {
    const evil = `<img src=x onerror="alert(1)">`;
    const out = html`<p>${evil}</p>${[html`<b>${"a&b"}</b>`]}`.value;
    expect(out).toBe(`<p>&lt;img src=x onerror=&quot;alert(1)&quot;&gt;</p><b>a&amp;b</b>`);
    expect(escapeHtml("'")).toBe("&#39;");
  });

  it("guards CSV formulas but keeps negative numbers", () => {
    expect(csvCell("=HYPERLINK(1)")).toBe(`"'=HYPERLINK(1)"`);
    expect(csvCell(-5)).toBe(`"-5"`);
    expect(csvCell('a"b')).toBe(`"a""b"`);
  });

  it("makes CSS strings that cannot break out of <style>", () => {
    const s = cssString(`x"}</style><script>`);
    expect(s).not.toMatch(/<|>|"\}/);
    expect(s.startsWith('"') && s.endsWith('"')).toBe(true);
  });
});
