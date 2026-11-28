/** Shared XML helpers for MSP and P6 mappers (not a second task mapper). */

export function decodeXml(s: string) {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n) =>
      String.fromCharCode(Number.parseInt(n, 16))
    )
    .replace(/&amp;/g, "&");
}

export function stripXmlNs(xml: string) {
  return xml.replace(/^\uFEFF/, "").replace(/(<\/?)[\w.-]+:/g, "$1");
}

export function tag(xml: string, name: string) {
  const m = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`));
  return m ? decodeXml(m[1]!.trim()) : null;
}

export function blocks(xml: string, name: string) {
  return xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>[\\s\\S]*?</${name}>`, "g")) ?? [];
}

export function childTagNames(block: string) {
  const names: string[] = [];
  const re = /<([A-Za-z][\w]*)[\s>]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(block))) names.push(m[1]!);
  return names;
}

export function toIsoDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const v = raw.trim();
  if (!v) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
  const d = new Date(v);
  return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : null;
}

export function num(raw: string | null, fallback = 0) {
  if (raw == null || raw === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}
