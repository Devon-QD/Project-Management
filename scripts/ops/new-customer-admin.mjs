#!/usr/bin/env node
/**
 * First Admin for a new customer install (PM_TU_PROVISION=customer).
 *
 * Creates the Admin (without a password), sets the company name, and prints
 * a single-use setup link (72 hours). The Admin opens it, chooses a password
 * and signs in. Nothing is emailed: pass the link on yourself.
 *
 * Run it where the app runs, so it can read the app's data-dir token:
 *
 *   docker exec <customer>-app node scripts/ops/new-customer-admin.mjs \
 *     --email jane@acme.tt --name "Jane Doe" --company "Acme Construction Ltd"
 *
 * Run it again with the same --email for a fresh link (the old one stops
 * working). Once the install has other people it refuses any other email.
 *
 * Options:
 *   --email      Admin's email (required)
 *   --name       Admin's full name (required)
 *   --company    Company name shown on the sign-in page and sidebar
 *   --wait       Seconds to wait for the app to come up (default 90)
 *   --json       Print the JSON response instead of the summary
 *
 * Env: PM_TU_DATA_DIR (default ./.data), PM_TU_PORT / PORT (default 3000).
 */
import fs from "node:fs";
import path from "node:path";

function usage(msg) {
  if (msg) console.error(`new-customer-admin: ${msg}`);
  console.error(
    'usage: node scripts/ops/new-customer-admin.mjs --email <email> --name "<full name>" [--company "<company>"] [--wait 90] [--json]'
  );
  process.exit(2);
}

function parseArgs(argv) {
  const out = { wait: 90, json: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const take = () => {
      const v = argv[++i];
      if (v == null || v.startsWith("--")) usage(`${arg} needs a value`);
      return v;
    };
    if (arg === "--email") out.email = take();
    else if (arg === "--name") out.name = take();
    else if (arg === "--company") out.company = take();
    else if (arg === "--wait") out.wait = Number(take());
    else if (arg === "--json") out.json = true;
    else if (arg === "-h" || arg === "--help") usage();
    else usage(`unknown option ${arg}`);
  }
  if (!out.email || !out.email.includes("@")) usage("--email is required");
  if (!out.name || !out.name.trim()) usage("--name is required");
  if (!Number.isFinite(out.wait) || out.wait < 0) usage("--wait must be seconds");
  return out;
}

const args = parseArgs(process.argv.slice(2));
const dataDir = path.resolve(
  process.env.PM_TU_DATA_DIR ?? path.join(process.cwd(), ".data")
);
const port = process.env.PM_TU_PORT || process.env.PORT || "3000";
const endpoint = `http://127.0.0.1:${port}/api/internal/setup-admin`;

function readToken() {
  try {
    return fs.readFileSync(path.join(dataDir, "backup.token"), "utf8");
  } catch {
    return null;
  }
}

async function post(token) {
  return fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json", "x-backup-token": token },
    body: JSON.stringify({
      email: args.email.trim(),
      full_name: args.name.trim(),
      ...(args.company?.trim() ? { company_name: args.company.trim() } : {}),
    }),
  });
}

async function main() {
  const deadline = Date.now() + args.wait * 1000;
  let res = null;
  let lastError = null;
  for (;;) {
    // The app rewrites the token at every boot: read it fresh each try.
    const token = readToken();
    if (token) {
      try {
        res = await post(token);
        // 403 right after a restart = token file from the old boot.
        if (res.status !== 403 || Date.now() >= deadline) break;
        lastError = new Error("token rejected (app restarting?)");
      } catch (err) {
        lastError = err;
      }
    } else {
      lastError = new Error(`no ${path.join(dataDir, "backup.token")} yet`);
    }
    if (Date.now() >= deadline) break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  if (!res) {
    console.error(
      `new-customer-admin: could not reach the app at ${endpoint}: ${lastError?.message ?? "unknown error"}`
    );
    process.exit(1);
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.ok) {
    console.error(
      `new-customer-admin: ${res.status} ${body.error ?? res.statusText}`
    );
    process.exit(1);
  }
  if (args.json) {
    console.log(JSON.stringify(body, null, 2));
    return;
  }
  console.log(
    `${body.created ? "Created" : "Existing"} Admin ${body.email}` +
      (body.company_name ? ` for ${body.company_name}` : "")
  );
  console.log(`Setup link (works once, expires ${body.expires_at}):`);
  console.log(body.url);
}

main().catch((err) => {
  console.error(`new-customer-admin: ${err?.message ?? err}`);
  process.exit(1);
});
