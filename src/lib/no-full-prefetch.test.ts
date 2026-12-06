import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

/**
 * No <Link prefetch> (a full prefetch) anywhere in the app (1.45.1).
 * With staleTimes 0 (next.config.ts) a prefetched page is never reused, so a
 * full prefetch only costs a whole server render of that page. On a
 * 25,000-task schedule the sidebar, project tabs and view switcher asked for
 * 23 MB of pages on every open, all on the worker drawing the page itself.
 * prefetch={false} is fine; leaving `prefetch` out gives the default, which
 * stops at the page's loading skeleton.
 */

const SRC = path.resolve(__dirname, "..");

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) sourceFiles(p, out);
    else if (/\.tsx$/.test(entry.name) && !/\.test\.tsx$/.test(entry.name)) out.push(p);
  }
  return out;
}

/** The text of each `<Link …>` opening tag (braces may hold `>`). */
function linkOpeningTags(text: string): string[] {
  const tags: string[] = [];
  const re = /<Link\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    let depth = 0;
    let i = m.index + 5;
    for (; i < text.length; i++) {
      const c = text[i];
      if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === ">" && depth === 0) break;
    }
    tags.push(text.slice(m.index, i + 1));
  }
  return tags;
}

/** A prefetch attribute that is not plainly false or null. */
function hasFullPrefetch(tag: string): boolean {
  const attrs = tag.replace(/\{[^{}]*\}/g, (s) => (/^\{\s*(false|null)\s*\}$/.test(s) ? "{off}" : "{x}"));
  const m = attrs.match(/\sprefetch(?=[\s=/>])(\s*=\s*(\{[^}]*\}|"[^"]*"))?/);
  if (!m) return false;
  return m[2] !== "{off}";
}

describe("full prefetch", () => {
  it("recognises the forms", () => {
    expect(hasFullPrefetch(`<Link href="/a" prefetch>`)).toBe(true);
    expect(hasFullPrefetch(`<Link\n  prefetch\n  href={x}\n>`)).toBe(true);
    expect(hasFullPrefetch(`<Link href="/a" prefetch={true}>`)).toBe(true);
    expect(hasFullPrefetch(`<Link href="/a" prefetch={always}>`)).toBe(true);
    expect(hasFullPrefetch(`<Link href="/a" prefetch={false}>`)).toBe(false);
    expect(hasFullPrefetch(`<Link href="/a" prefetch={null}>`)).toBe(false);
    expect(hasFullPrefetch(`<Link href={tile.href} className={cn("a", b > 1 && "c")}>`)).toBe(false);
    expect(linkOpeningTags(`<Link href={a > b ? "/x" : "/y"} prefetch>x</Link>`)).toEqual([
      `<Link href={a > b ? "/x" : "/y"} prefetch>`,
    ]);
  });

  it("no Link in src asks for one", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(SRC)) {
      const text = fs.readFileSync(file, "utf8");
      if (!text.includes("<Link")) continue;
      for (const tag of linkOpeningTags(text)) {
        if (hasFullPrefetch(tag)) offenders.push(`${path.relative(SRC, file)}: ${tag.replace(/\s+/g, " ").slice(0, 120)}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
