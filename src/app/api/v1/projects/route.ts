import { NextResponse } from "next/server";

import { listProjects } from "@/modules/projects/store";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { verifyApiKey } from "@/modules/scale/store";

export async function GET(request: Request) {
  ensureDemoSeed();
  const auth = request.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token || !verifyApiKey(token)) {
    return NextResponse.json(
      { error: "unauthorized", hint: "Create a key in Settings → Scale → api" },
      { status: 401 }
    );
  }
  const projects = listProjects({}).map((p) => ({
    id: p.id,
    code: p.code,
    name: p.name,
    status: p.status,
  }));
  return NextResponse.json({ data: projects });
}
