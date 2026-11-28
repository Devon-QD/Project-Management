import { timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { NextResponse } from "next/server";

import { dataDir } from "@/lib/persistence/db";
import { flushPersistence } from "@/lib/persistence/sync";
import { runContractClock } from "@/modules/contracts/clock";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  let expected: Buffer;
  try {
    expected = fs.readFileSync(path.join(dataDir(), "backup.token"));
  } catch {
    return NextResponse.json({ error: "no token" }, { status: 403 });
  }
  const given = Buffer.from(request.headers.get("x-backup-token") ?? "");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const result = await runContractClock();
  await flushPersistence(null);
  return NextResponse.json(result);
}