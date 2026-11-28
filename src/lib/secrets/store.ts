import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { dataDir } from "@/lib/persistence/db";
import { isPersistenceActive, persistentMap, touch } from "@/lib/persistence/state";

/**
 * Org-scoped secrets (SMTP password, API keys, integration tokens), stored in
 * `org_secrets` as AES-256-GCM ciphertext. The key comes from
 * PM_TU_SECRETS_KEY (64 hex chars or base64) or, when unset, from
 * `<data dir>/secrets.key` (created once, 0600). Losing the key makes stored
 * secrets unreadable — they then report as not set.
 */
export type OrgSecretRow = {
  id: string;
  org_id: string;
  name: string;
  ciphertext: string;
  iv: string;
  tag: string;
  key_version: number;
  updated_at: string;
  updated_by: string | null;
};

const secrets = persistentMap<OrgSecretRow>(
  "org_secrets",
  () => new Map(),
  (r) => r.id
);

const KEY_SYM = Symbol.for("pm-tu.secrets.key");

function parseKey(raw: string): Buffer | null {
  const t = raw.trim();
  if (/^[0-9a-f]{64}$/i.test(t)) return Buffer.from(t, "hex");
  const b = Buffer.from(t, "base64");
  return b.length === 32 ? b : null;
}

function masterKey(): Buffer {
  const g = globalThis as typeof globalThis & { [KEY_SYM]?: Buffer };
  if (g[KEY_SYM]) return g[KEY_SYM]!;
  let key: Buffer | null = null;
  if (process.env.PM_TU_SECRETS_KEY) key = parseKey(process.env.PM_TU_SECRETS_KEY);
  if (!key && isPersistenceActive()) {
    const file = path.join(dataDir(), "secrets.key");
    if (fs.existsSync(file)) {
      key = parseKey(fs.readFileSync(file, "utf8"));
    } else {
      key = randomBytes(32);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, key.toString("hex"), { mode: 0o600, flag: "wx" });
    }
  }
  // Memory mode (tests / throwaway): secrets die with the process anyway.
  key ??= randomBytes(32);
  g[KEY_SYM] = key;
  return key;
}

const idOf = (orgId: string, name: string) => `${orgId}:${name}`;

export function setOrgSecret(
  orgId: string,
  name: string,
  value: string,
  updatedBy: string | null = null
) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", masterKey(), iv);
  const ct = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const row: OrgSecretRow = {
    id: idOf(orgId, name),
    org_id: orgId,
    name,
    ciphertext: ct.toString("base64"),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    key_version: 1,
    updated_at: new Date().toISOString(),
    updated_by: updatedBy,
  };
  secrets.set(row.id, row);
  touch("org_secrets");
  return { name, updated_at: row.updated_at };
}

export function deleteOrgSecret(orgId: string, name: string) {
  const gone = secrets.delete(idOf(orgId, name));
  if (gone) touch("org_secrets");
  return gone;
}

/** Decrypted value, or null when missing or undecryptable (wrong key). */
export function getOrgSecret(orgId: string, name: string): string | null {
  const row = secrets.get(idOf(orgId, name));
  if (!row) return null;
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      masterKey(),
      Buffer.from(row.iv, "base64")
    );
    decipher.setAuthTag(Buffer.from(row.tag, "base64"));
    return Buffer.concat([
      decipher.update(Buffer.from(row.ciphertext, "base64")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return null;
  }
}

export function hasOrgSecret(orgId: string, name: string) {
  return Boolean(getOrgSecret(orgId, name));
}

export function orgSecretMeta(orgId: string, name: string) {
  const row = secrets.get(idOf(orgId, name));
  if (!row) return null;
  return {
    name,
    updated_at: row.updated_at,
    updated_by: row.updated_by,
    readable: getOrgSecret(orgId, name) !== null,
  };
}
