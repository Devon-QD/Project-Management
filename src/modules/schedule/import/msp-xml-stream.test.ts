import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  parseMspProject,
  parseMspProjectStream,
  sampleMspXml,
} from "@/modules/schedule/import/msp-xml";

/**
 * The streaming MSPDI reader (1.27.0) must give exactly what the string
 * parser gives, however the bytes are split: tags, entities and multi-byte
 * characters cut across chunk boundaries, namespace prefixes, BOMs.
 */

function sources(): [string, string | Uint8Array][] {
  const out: [string, string | Uint8Array][] = [["sample", sampleMspXml("EQ")]];
  out.push([
    "namespace-prefixed",
    sampleMspXml("NS")
      .replace(/<(\/?)([A-Za-z])/g, "<$1msp:$2")
      .replace("<msp:Project", '<msp:Project xmlns:msp="http://schemas.microsoft.com/project"'),
  ]);
  out.push(["utf8-bom", "﻿" + sampleMspXml("BOM")]);
  const utf16 = Buffer.from("﻿" + sampleMspXml("Ünïcødé – 16"), "utf16le");
  out.push(["utf16le-bom", new Uint8Array(utf16)]);
  out.push([
    "entities-and-accents",
    sampleMspXml("A&amp;B ‘Ü’ 日本").replace(/<Name>([^<]*)<\/Name>/g, "<Name>$1 &lt;x&gt; é日本</Name>"),
  ]);
  const fx = path.join(process.cwd(), "fixtures/schedule/mpxj");
  for (const f of fs.readdirSync(fx)) {
    if (f.endsWith(".xml")) out.push([f, fs.readFileSync(path.join(fx, f), "utf8")]);
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pmtu-mspstream-"));
  const plan = path.join(dir, "plan.xml");
  execFileSync(process.execPath, [
    path.join(process.cwd(), "scripts/gen-large-mspdi.mjs"),
    "--tasks",
    "600",
    "--out",
    plan,
  ]);
  out.push(["generated-600", fs.readFileSync(plan, "utf8")]);
  fs.rmSync(dir, { recursive: true, force: true });
  return out;
}

async function* split(bytes: Uint8Array, seed: number, max: number) {
  let s = seed;
  let at = 0;
  while (at < bytes.length) {
    s = (s * 1103515245 + 12345) % 2147483648;
    const n = 1 + (s % max);
    yield bytes.subarray(at, at + n);
    at += n;
  }
}

const plain = (v: unknown) => JSON.parse(JSON.stringify(v));

describe("streaming MSPDI parser matches the string parser", () => {
  for (const [name, src] of sources()) {
    it(name, { timeout: 60_000 }, async () => {
      const bytes = typeof src === "string" ? new Uint8Array(Buffer.from(src, "utf8")) : src;
      const text =
        typeof src === "string" ? src : new TextDecoder("utf-16le").decode(src);
      const want = plain(parseMspProject(text));
      expect(want.tasks.length).toBeGreaterThan(0);
      for (const [seed, max] of [
        [7, 64 * 1024],
        [11, 997],
        [13, 7],
      ] as const) {
        if (max === 7 && bytes.length > 400_000) continue;
        const got = plain(await parseMspProjectStream(split(bytes, seed, max)));
        expect(got, `${name} split ≤${max}`).toEqual(want);
      }
    });
  }

  it("stops at the task cap and on abort", async () => {
    const bytes = new Uint8Array(Buffer.from(sampleMspXml("Cap"), "utf8"));
    const capped = await parseMspProjectStream(split(bytes, 3, 100), { maxTasks: 2 });
    expect(capped.tasks).toHaveLength(2);
    expect(capped.unsupported.some((u) => u.field === "truncated")).toBe(true);
    const ac = new AbortController();
    ac.abort();
    await expect(
      parseMspProjectStream(split(bytes, 3, 100), { signal: ac.signal })
    ).rejects.toThrow();
  });
});
