/**
 * Just enough PDF reading for e2e checks on Chromium's `page.pdf()` output:
 * the page count and each page's text. Chromium (Skia) writes text as glyph
 * codes, so text comes back through each font's ToUnicode map. Handles
 * Flate streams and object streams; not a general PDF parser.
 */
import { inflateSync } from "node:zlib";

type PdfObject = { dict: string; stream: Buffer | null };

function readStream(buf: Buffer, s: string, dict: string, from: number): Buffer {
  let ds = from;
  if (s[ds] === "\r") ds++;
  if (s[ds] === "\n") ds++;
  const len = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dict);
  const end = len ? ds + Number(len[1]) : s.indexOf("endstream", ds);
  let raw: Buffer = buf.subarray(ds, end);
  if (/\/FlateDecode/.test(dict)) {
    try {
      raw = inflateSync(raw);
    } catch {
      /* leave as is */
    }
  }
  return raw;
}

function parseObjects(buf: Buffer): Map<number, PdfObject> {
  const s = buf.toString("latin1");
  const objs = new Map<number, PdfObject>();
  const re = /(\d+)\s+(\d+)\s+obj\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const num = Number(m[1]);
    const start = m.index + m[0].length;
    const body = s.slice(start, start + 4096);
    const trimmed = body.trimStart();
    let dict = "";
    let stream: Buffer | null = null;
    let next = s.indexOf("endobj", start);
    if (trimmed.startsWith("<<")) {
      const open = start + (body.length - trimmed.length);
      const close = balancedEnd(s, open);
      dict = s.slice(open, close);
      const after = s.slice(close, close + 32);
      const sm = /^\s*stream/.exec(after);
      if (sm) {
        stream = readStream(buf, s, dict, close + sm[0].length);
        next = s.indexOf("endobj", s.indexOf("endstream", close));
      }
    } else {
      dict = s.slice(start, next);
    }
    objs.set(num, { dict, stream });
    if (next < 0) break;
    re.lastIndex = next;
  }
  // Object streams: objects packed inside a compressed stream.
  for (const o of [...objs.values()]) {
    if (!/\/Type\s*\/ObjStm/.test(o.dict) || !o.stream) continue;
    const n = Number(/\/N\s+(\d+)/.exec(o.dict)?.[1] ?? 0);
    const first = Number(/\/First\s+(\d+)/.exec(o.dict)?.[1] ?? 0);
    const text = o.stream.toString("latin1");
    const head = text.slice(0, first).trim().split(/\s+/).map(Number);
    for (let i = 0; i < n; i++) {
      const num = head[i * 2]!;
      const off = first + head[i * 2 + 1]!;
      const end = i + 1 < n ? first + head[i * 2 + 3]! : text.length;
      if (!objs.has(num)) objs.set(num, { dict: text.slice(off, end), stream: null });
    }
  }
  return objs;
}

/** Index just past the `>>` that closes the `<<` at `open`. */
function balancedEnd(s: string, open: number) {
  let depth = 0;
  for (let i = open; i < s.length - 1; i++) {
    if (s[i] === "<" && s[i + 1] === "<") {
      depth++;
      i++;
    } else if (s[i] === ">" && s[i + 1] === ">") {
      depth--;
      i++;
      if (depth === 0) return i + 1;
    }
  }
  return s.length;
}

/** The value after `/Key`: an inline dict, a reference's dict, or "". */
function dictValue(objs: Map<number, PdfObject>, dict: string, key: string): string {
  const i = dict.search(new RegExp(`/${key}(?![A-Za-z])`));
  if (i < 0) return "";
  const rest = dict.slice(i + key.length + 1);
  const ref = /^\s*(\d+)\s+\d+\s+R/.exec(rest);
  if (ref) return objs.get(Number(ref[1]))?.dict ?? "";
  const lead = rest.length - rest.trimStart().length;
  if (rest.trimStart().startsWith("<<")) return rest.slice(lead, balancedEnd(rest, lead));
  return "";
}

function refs(text: string) {
  return [...text.matchAll(/(\d+)\s+\d+\s+R/g)].map((m) => Number(m[1]));
}

function hexBytes(hex: string) {
  const clean = hex.replace(/[^0-9a-fA-F]/g, "");
  const padded = clean.length % 2 ? `${clean}0` : clean;
  const out: number[] = [];
  for (let i = 0; i < padded.length; i += 2) out.push(parseInt(padded.slice(i, i + 2), 16));
  return out;
}

function utf16(hex: string) {
  const b = hexBytes(hex);
  let s = "";
  for (let i = 0; i + 1 < b.length; i += 2) s += String.fromCharCode((b[i]! << 8) | b[i + 1]!);
  return s;
}

function parseCmap(text: string): Map<number, string> {
  const map = new Map<number, string>();
  for (const block of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const m of block[1]!.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
      map.set(parseInt(m[1]!, 16), utf16(m[2]!));
    }
  }
  for (const block of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    const re = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<([0-9a-fA-F]+)>|\[([^\]]*)\])/g;
    for (const m of block[1]!.matchAll(re)) {
      const lo = parseInt(m[1]!, 16);
      const hi = parseInt(m[2]!, 16);
      if (m[4]) {
        const base = utf16(m[4]);
        const last = base.charCodeAt(base.length - 1);
        for (let c = lo; c <= hi; c++) {
          map.set(c, base.slice(0, -1) + String.fromCharCode(last + (c - lo)));
        }
      } else if (m[5]) {
        const list = [...m[5].matchAll(/<([0-9a-fA-F]+)>/g)].map((x) => utf16(x[1]!));
        for (let c = lo; c <= hi; c++) map.set(c, list[c - lo] ?? "");
      }
    }
  }
  return map;
}

type Font = { twoByte: boolean; cmap: Map<number, string> | null };

function decode(bytes: number[], font: Font | undefined) {
  let out = "";
  const step = font?.twoByte ? 2 : 1;
  for (let i = 0; i + step - 1 < bytes.length; i += step) {
    const code = step === 2 ? (bytes[i]! << 8) | bytes[i + 1]! : bytes[i]!;
    out += font?.cmap?.get(code) ?? (step === 1 ? String.fromCharCode(code) : "");
  }
  return out;
}

function literalBytes(src: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (c !== "\\") {
      out.push(c.charCodeAt(0));
      continue;
    }
    const n = src[++i] ?? "";
    const esc: Record<string, number> = { n: 10, r: 13, t: 9, b: 8, f: 12, "(": 40, ")": 41, "\\": 92 };
    if (n in esc) out.push(esc[n]!);
    else if (/[0-7]/.test(n)) {
      let oct = n;
      while (oct.length < 3 && /[0-7]/.test(src[i + 1] ?? "")) oct += src[++i];
      out.push(parseInt(oct, 8) & 0xff);
    }
  }
  return out;
}

type Tok = { k: "str"; b: number[] } | { k: "num"; v: number } | { k: "name"; v: string } | { k: "op"; v: string } | { k: "["} | { k: "]" };

function* tokens(s: string): Generator<Tok> {
  let i = 0;
  while (i < s.length) {
    const c = s[i]!;
    if (/\s/.test(c)) {
      i++;
    } else if (c === "%") {
      while (i < s.length && s[i] !== "\n" && s[i] !== "\r") i++;
    } else if (c === "(") {
      let depth = 1;
      let j = i + 1;
      let raw = "";
      while (j < s.length && depth > 0) {
        const d = s[j]!;
        if (d === "\\") {
          raw += d + (s[j + 1] ?? "");
          j += 2;
          continue;
        }
        if (d === "(") depth++;
        if (d === ")") depth--;
        if (depth > 0) raw += d;
        j++;
      }
      yield { k: "str", b: literalBytes(raw) };
      i = j;
    } else if (c === "<" && s[i + 1] !== "<") {
      const j = s.indexOf(">", i);
      yield { k: "str", b: hexBytes(s.slice(i + 1, j)) };
      i = j + 1;
    } else if (c === "<" || c === ">") {
      i += 2;
    } else if (c === "[") {
      yield { k: "[" };
      i++;
    } else if (c === "]") {
      yield { k: "]" };
      i++;
    } else if (c === "/") {
      const m = /^\/[^\s/<>[\]()%{}]*/.exec(s.slice(i))!;
      yield { k: "name", v: m[0].slice(1) };
      i += m[0].length;
    } else if (/[-+.\d]/.test(c)) {
      const m = /^[-+]?\d*\.?\d+/.exec(s.slice(i));
      if (m) {
        yield { k: "num", v: Number(m[0]) };
        i += m[0].length;
      } else i++;
    } else {
      const m = /^[A-Za-z'"*]+/.exec(s.slice(i));
      if (m) {
        yield { k: "op", v: m[0] };
        i += m[0].length;
      } else i++;
    }
  }
}

function pageText(content: string, fonts: Map<string, Font>) {
  let out = "";
  let font: Font | undefined;
  const stack: Tok[] = [];
  let arr: Tok[] | null = null;
  for (const t of tokens(content)) {
    if (t.k === "[") {
      arr = [];
      continue;
    }
    if (t.k === "]") continue;
    if (arr && t.k !== "op") {
      arr.push(t);
      continue;
    }
    if (t.k !== "op") {
      stack.push(t);
      continue;
    }
    switch (t.v) {
      case "Tf": {
        const name = stack.filter((x) => x.k === "name").at(-1);
        if (name && name.k === "name") font = fonts.get(name.v);
        break;
      }
      case "Tj":
      case "'":
      case '"': {
        const str = stack.filter((x) => x.k === "str").at(-1);
        if (str && str.k === "str") out += decode(str.b, font);
        break;
      }
      case "TJ":
        for (const x of arr ?? []) {
          if (x.k === "str") out += decode(x.b, font);
          else if (x.k === "num" && x.v < -200) out += " ";
        }
        break;
      case "BT":
      case "ET":
      case "Td":
      case "TD":
      case "T*":
      case "Tm":
        out += " ";
        break;
    }
    stack.length = 0;
    arr = null;
  }
  return out.replace(/\s+/g, " ").trim();
}

export type PdfSummary = { pageCount: number; pages: string[] };

/** Page count and each page's text, in page order. */
export function readPdf(bytes: Buffer | Uint8Array): PdfSummary {
  const buf = Buffer.from(bytes);
  const objs = parseObjects(buf);
  // Page order: walk the page tree from the catalogue.
  const catalog = [...objs.values()].find((o) => /\/Type\s*\/Catalog/.test(o.dict));
  const rootRef = catalog ? /\/Pages\s+(\d+)\s+\d+\s+R/.exec(catalog.dict) : null;
  const order: number[] = [];
  const walk = (num: number) => {
    const o = objs.get(num);
    if (!o) return;
    if (/\/Type\s*\/Pages\b/.test(o.dict)) {
      const kids = /\/Kids\s*\[([^\]]*)\]/.exec(o.dict);
      for (const k of refs(kids?.[1] ?? "")) walk(k);
    } else if (/\/Type\s*\/Page\b/.test(o.dict)) {
      order.push(num);
    }
  };
  if (rootRef) walk(Number(rootRef[1]));

  const pages = order.map((num) => {
    const page = objs.get(num)!;
    const resources = dictValue(objs, page.dict, "Resources");
    const fontDict = dictValue(objs, resources, "Font");
    const fonts = new Map<string, Font>();
    for (const m of fontDict.matchAll(/\/([^\s/<>[\]()]+)\s+(\d+)\s+\d+\s+R/g)) {
      const f = objs.get(Number(m[2]));
      if (!f) continue;
      const tu = /\/ToUnicode\s+(\d+)\s+\d+\s+R/.exec(f.dict);
      const cmapObj = tu ? objs.get(Number(tu[1])) : undefined;
      fonts.set(m[1]!, {
        twoByte: /\/Subtype\s*\/Type0/.test(f.dict),
        cmap: cmapObj?.stream ? parseCmap(cmapObj.stream.toString("latin1")) : null,
      });
    }
    const contents = /\/Contents\s*(\[[^\]]*\]|\d+\s+\d+\s+R)/.exec(page.dict)?.[1] ?? "";
    const text = refs(contents)
      .map((r) => objs.get(r)?.stream?.toString("latin1") ?? "")
      .join("\n");
    return pageText(text, fonts);
  });
  return { pageCount: pages.length, pages };
}
