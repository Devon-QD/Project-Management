/**
 * Microsoft Project XML (MSPDI) structure, read from the schema classes in
 * the vendored MPXJ jar, and a checker for exported XML (test support).
 *
 * The jar carries no `.xsd`, but MPXJ generates `org.mpxj.mspdi.schema.*`
 * from Microsoft's MSPDI schema with JAXB: each class's
 * `@XmlType(propOrder = …)` is its complex type's `<xs:sequence>`, and each
 * field's `@XmlElement(name = …)` is the element name. So reading those
 * annotations gives the schema's own element names and order without a
 * download, and stays in step when the jar is upgraded.
 *
 * `validateMspdi` checks what an XSD validator checks about structure:
 * the root element and namespace, unknown elements, sequence order and
 * repeats of single elements. Since 1.34 it also checks the values of the
 * simple types JAXB records (`@XmlSchemaType`: integer, boolean, dateTime,
 * duration…), so a date or a number Project can't read fails too. Length
 * and range facets are not in the classes; `project-check.ts` covers the
 * ones Project cares about.
 */
import fs from "node:fs";

import { unzipSync } from "fflate";

export type MspdiElement = {
  name: string;
  /** Position in the parent's sequence (a choice shares one position). */
  index: number;
  /** Schema class of a complex element; null for simple content. */
  type: string | null;
  /** maxOccurs > 1 (a List field). */
  repeat: boolean;
  /** XSD simple type of simple content ("integer", "dateTime"…), when known. */
  simple: string | null;
};

export type MspdiType = {
  className: string;
  elements: Map<string, MspdiElement>;
  /** Element names in sequence order. */
  order: string[];
};

export type MspdiSchema = {
  namespace: string;
  root: string;
  rootType: string;
  types: Map<string, MspdiType>;
};

export type MspdiProblem = { line: number; path: string; message: string };

const PKG = "org/mpxj/mspdi/schema/";

// ---------------------------------------------------------------- class files

type AnnValue = string | AnnValue[] | Annotation;
type Annotation = { $type: string; [key: string]: AnnValue };
type ClassField = {
  name: string;
  desc: string;
  sig?: string;
  ann: Annotation[];
};
type ClassInfo = { fields: ClassField[]; ann: Annotation[] };

/** Just enough of the JVM class-file format to read annotations. */
function readClass(buf: Uint8Array): ClassInfo {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let p = 8; // magic, minor, major
  const u1 = () => view.getUint8(p++);
  const u2 = () => {
    const v = view.getUint16(p);
    p += 2;
    return v;
  };
  const u4 = () => {
    const v = view.getUint32(p);
    p += 4;
    return v;
  };
  const utf8 = new TextDecoder();
  const pool: (string | undefined)[] = [];
  const poolSize = u2();
  for (let i = 1; i < poolSize; i++) {
    const tag = u1();
    if (tag === 1) {
      const len = u2();
      pool[i] = utf8.decode(buf.subarray(p, p + len));
      p += len;
    } else if (tag === 3 || tag === 4) p += 4;
    else if (tag === 5 || tag === 6) {
      p += 8;
      i++; // 8-byte constants take two slots
    } else if ([7, 8, 16, 19, 20].includes(tag)) p += 2;
    else if ([9, 10, 11, 12, 17, 18].includes(tag)) p += 4;
    else if (tag === 15) p += 3;
    else throw new Error(`class file: constant pool tag ${tag}`);
  }
  const str = (i: number) => pool[i] ?? "";
  const value = (): AnnValue => {
    const tag = String.fromCharCode(u1());
    if ("BCDFIJSZsc".includes(tag)) return str(u2());
    if (tag === "e") {
      u2();
      return str(u2());
    }
    if (tag === "@") return annotation();
    if (tag === "[") return Array.from({ length: u2() }, value);
    throw new Error(`class file: element value tag ${tag}`);
  };
  const annotation = (): Annotation => {
    const out: Annotation = { $type: str(u2()) };
    const pairs = u2();
    for (let i = 0; i < pairs; i++) {
      const key = str(u2());
      out[key] = value();
    }
    return out;
  };
  const attributes = () => {
    const out: { ann: Annotation[]; sig?: string } = { ann: [] };
    const count = u2();
    for (let i = 0; i < count; i++) {
      const name = str(u2());
      const end = u4() + p;
      if (name === "RuntimeVisibleAnnotations") {
        out.ann = Array.from({ length: u2() }, annotation);
      } else if (name === "Signature") out.sig = str(u2());
      p = end;
    }
    return out;
  };
  p += 6; // access, this, super
  const interfaces = u2();
  p += 2 * interfaces;
  const fields: ClassField[] = [];
  const fieldCount = u2();
  for (let i = 0; i < fieldCount; i++) {
    p += 2;
    const name = str(u2());
    const desc = str(u2());
    fields.push({ name, desc, ...attributes() });
  }
  const methodCount = u2();
  for (let i = 0; i < methodCount; i++) {
    p += 6;
    attributes();
  }
  return { fields, ann: attributes().ann };
}

const annOf = (list: Annotation[], simple: string) =>
  list.find((a) => a.$type.endsWith(`/${simple};`));

/** Plain Java types JAXB maps from XSD simple types without an adapter. */
const SIMPLE_BY_DESC: Record<string, string> = {
  "Ljava/math/BigInteger;": "integer",
  "Ljava/math/BigDecimal;": "decimal",
  "Ljava/lang/Integer;": "int",
  I: "int",
  "Ljava/lang/Long;": "long",
  J: "long",
  "Ljava/lang/Short;": "short",
  S: "short",
  "Ljava/lang/Double;": "double",
  D: "double",
  "Ljava/lang/Float;": "float",
  F: "float",
  "Ljava/lang/Boolean;": "boolean",
  Z: "boolean",
  "Ljava/lang/String;": "string",
};

/**
 * The XSD simple type of a field: its `@XmlSchemaType` name, else what its
 * plain Java type says. A field with an adapter and no schema type is left
 * unchecked (MPXJ's own types say nothing about the lexical form).
 */
function simpleTypeOf(field: ClassField): string | null {
  const named = annOf(field.ann, "XmlSchemaType")?.name;
  if (typeof named === "string") return named;
  if (annOf(field.ann, "XmlJavaTypeAdapter")) return null;
  return SIMPLE_BY_DESC[field.desc] ?? null;
}

// ---------------------------------------------------------------- schema

/** Read the MSPDI schema from MPXJ's JAXB classes inside `jarPath`. */
export function loadMspdiSchema(jarPath: string): MspdiSchema {
  const files = unzipSync(new Uint8Array(fs.readFileSync(jarPath)), {
    filter: (f) => f.name.startsWith(PKG) && f.name.endsWith(".class"),
  });
  const classes = new Map<string, ClassInfo>();
  for (const [name, bytes] of Object.entries(files)) {
    classes.set(name.slice(PKG.length, -".class".length), readClass(bytes));
  }
  if (!classes.has("Project")) {
    throw new Error(`${jarPath}: no ${PKG}Project.class`);
  }

  const schemaClass = (descriptor: string | undefined) => {
    const m = descriptor?.match(/L([\w/$]+);/g) ?? [];
    for (const d of m) {
      const name = d.slice(1, -1);
      if (name.startsWith(PKG) && classes.has(name.slice(PKG.length))) {
        return name.slice(PKG.length);
      }
    }
    return null;
  };

  const types = new Map<string, MspdiType>();
  const visit = (className: string) => {
    if (types.has(className)) return;
    const info = classes.get(className)!;
    const xmlType = annOf(info.ann, "XmlType");
    const props = Array.isArray(xmlType?.propOrder)
      ? (xmlType.propOrder as string[])
      : [];
    const byField = new Map(info.fields.map((f) => [f.name, f]));
    const type: MspdiType = { className, elements: new Map(), order: [] };
    types.set(className, type);
    props.forEach((prop, index) => {
      const field = byField.get(prop);
      if (!field) throw new Error(`${className}: no field for ${prop}`);
      const repeat = field.desc === "Ljava/util/List;";
      const one = annOf(field.ann, "XmlElement");
      const choice = annOf(field.ann, "XmlElements")?.value;
      const names: { name: string; type: string | null }[] = Array.isArray(
        choice
      )
        ? (choice as Annotation[]).map((c) => ({
            name: String(c.name ?? prop),
            type: schemaClass(typeof c.type === "string" ? c.type : undefined),
          }))
        : [
            {
              name: typeof one?.name === "string" ? one.name : prop,
              type: schemaClass(repeat ? field.sig : field.desc),
            },
          ];
      const simple = Array.isArray(choice) || repeat ? null : simpleTypeOf(field);
      for (const n of names) {
        type.elements.set(n.name, { name: n.name, index, type: n.type, repeat, simple: n.type ? null : simple });
        type.order.push(n.name);
        if (n.type) visit(n.type);
      }
    });
  };
  visit("Project");

  const project = classes.get("Project")!;
  const rootName = annOf(project.ann, "XmlRootElement")?.name;
  const pkgInfo = classes.get("package-info");
  const ns = pkgInfo ? annOf(pkgInfo.ann, "XmlSchema")?.namespace : undefined;
  return {
    namespace: typeof ns === "string" ? ns : "http://schemas.microsoft.com/project",
    root: typeof rootName === "string" ? rootName : "Project",
    rootType: "Project",
    types,
  };
}

// ---------------------------------------------------------------- checker

type Frame = {
  name: string;
  path: string;
  type: MspdiType | null;
  /** Under an element already reported: its children are not checked. */
  unchecked: boolean;
  /** Highest sequence position seen so far, and its element. */
  last: MspdiElement | null;
  /** Simple type to check the text against, and where the text starts. */
  simple: string | null;
  textFrom: number;
};

const INTEGER = /^[+-]?\d+$/;
const DECIMAL = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;
const FLOAT = /^(?:[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|[+-]?INF|NaN)$/;
const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})(?:Z|[+-]\d{2}:\d{2})?$/;
const TIME = /^(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?$/;
const DURATION = /^-?P(?=\d|T\d)(?:\d+Y)?(?:\d+M)?(?:\d+D)?(?:T(?=\d)(?:\d+H)?(?:\d+M)?(?:\d+(?:\.\d+)?S)?)?$/;

const realDay = (y: string, m: string, d: string) => {
  const mm = Number(m);
  const dd = Number(d);
  if (mm < 1 || mm > 12 || dd < 1) return false;
  return dd <= new Date(Date.UTC(Number(y), mm, 0)).getUTCDate();
};
const realTime = (h: string, mi: string, s: string) =>
  (Number(h) < 24 && Number(mi) < 60 && Number(s) < 60) || (h === "24" && mi === "00" && s === "00");

/** Whether `text` is a valid lexical value of XSD simple type `simple`. */
export function validSimpleValue(simple: string, text: string): boolean {
  const v = text.trim();
  switch (simple) {
    case "integer":
    case "int":
    case "long":
    case "short":
    case "byte":
    case "nonNegativeInteger":
    case "positiveInteger":
    case "unsignedInt":
    case "unsignedLong":
    case "unsignedShort":
    case "unsignedByte":
      return INTEGER.test(v);
    case "decimal":
      return DECIMAL.test(v);
    case "float":
    case "double":
      return FLOAT.test(v);
    case "boolean":
      return v === "0" || v === "1" || v === "true" || v === "false";
    case "dateTime": {
      const m = DATE_TIME.exec(v);
      return !!m && realDay(m[1]!, m[2]!, m[3]!) && realTime(m[4]!, m[5]!, m[6]!);
    }
    case "date": {
      const m = DATE.exec(v);
      return !!m && realDay(m[1]!, m[2]!, m[3]!);
    }
    case "time": {
      const m = TIME.exec(v);
      return !!m && realTime(m[1]!, m[2]!, m[3]!);
    }
    case "duration":
      return DURATION.test(v);
    default:
      return true;
  }
}

const TOKEN =
  /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<(\/?)([A-Za-z_][\w.-]*)((?:\s[^>]*?)?)(\/?)>/g;

/**
 * Element-structure problems in an MSPDI document, in document order; empty
 * when the XML follows the schema's names, order and repeats.
 */
export function validateMspdi(xml: string, schema: MspdiSchema): MspdiProblem[] {
  const problems: MspdiProblem[] = [];
  const stack: Frame[] = [];
  let line = 1;
  let seen = 0;
  const lineAt = (at: number) => {
    for (; seen < at; seen++) if (xml.charCodeAt(seen) === 10) line++;
    return line;
  };
  let rootSeen = false;

  for (const m of xml.matchAll(TOKEN)) {
    const [, closing, name, attrs, selfClosing] = m;
    if (!name) continue; // comment, CDATA, declaration
    const at = lineAt(m.index);
    const top = stack.at(-1);

    if (closing) {
      if (!top || top.name !== name) {
        problems.push({
          line: at,
          path: top?.path ?? "",
          message: `</${name}> does not close <${top?.name ?? "nothing"}>`,
        });
        return problems;
      }
      stack.pop();
      if (top.simple && !top.unchecked) {
        const text = xml.slice(top.textFrom, m.index);
        if (!validSimpleValue(top.simple, text)) {
          problems.push({
            line: at,
            path: top.path,
            message: `<${name}> holds "${text.trim().slice(0, 40)}", which is not a valid ${top.simple}`,
          });
        }
      }
      continue;
    }

    let frame: Frame;
    if (!top) {
      if (rootSeen) {
        problems.push({ line: at, path: name, message: "second root element" });
        return problems;
      }
      rootSeen = true;
      if (name !== schema.root) {
        problems.push({
          line: at,
          path: name,
          message: `root is <${name}>, the schema's is <${schema.root}>`,
        });
      }
      const xmlns = attrs?.match(/\sxmlns\s*=\s*"([^"]*)"/)?.[1];
      if (xmlns !== schema.namespace) {
        problems.push({
          line: at,
          path: name,
          message: `namespace is ${xmlns ? `"${xmlns}"` : "missing"}, expected "${schema.namespace}"`,
        });
      }
      frame = {
        name,
        path: name,
        type: schema.types.get(schema.rootType) ?? null,
        unchecked: false,
        last: null,
        simple: null,
        textFrom: 0,
      };
    } else {
      const path = `${top.path}/${name}`;
      let type: MspdiType | null = null;
      let simple: string | null = null;
      let unchecked = top.unchecked;
      if (unchecked) {
        // Inside an element already reported; one problem is enough.
      } else if (!top.type) {
        unchecked = true;
        problems.push({
          line: at,
          path,
          message: `<${top.name}> has simple content in the schema, so no child elements`,
        });
      } else {
        const el = top.type.elements.get(name);
        if (!el) {
          unchecked = true;
          problems.push({
            line: at,
            path,
            message: `<${name}> is not an element of <${top.name}> in the schema`,
          });
        } else {
          const last = top.last;
          if (last && el.index < last.index) {
            problems.push({
              line: at,
              path,
              message: `<${name}> comes after <${last.name}>, but the schema puts it before`,
            });
          } else if (last && el.index === last.index && !el.repeat && last.name === name) {
            problems.push({
              line: at,
              path,
              message: `<${name}> appears more than once (the schema allows one)`,
            });
          }
          if (!last || el.index >= last.index) top.last = el;
          type = el.type ? (schema.types.get(el.type) ?? null) : null;
          simple = el.type ? null : el.simple;
        }
      }
      frame = { name, path, type, unchecked, last: null, simple, textFrom: m.index + m[0].length };
    }
    if (selfClosing) {
      // <X/> is empty text: fine for a string, not for a number or a date.
      if (frame.simple && !frame.unchecked && frame.simple !== "string" && !validSimpleValue(frame.simple, "")) {
        problems.push({ line: at, path: frame.path, message: `<${name}/> is empty, which is not a valid ${frame.simple}` });
      }
    } else stack.push(frame);
  }
  if (stack.length) {
    problems.push({
      line,
      path: stack.at(-1)!.path,
      message: `<${stack.at(-1)!.name}> is never closed`,
    });
  }
  return problems;
}
