import { NextResponse } from "next/server";

import { listBiViews } from "@/modules/extend/store";
import { verifyApiKey } from "@/modules/scale/store";

export async function GET(request: Request) {
  const auth = request.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token || !verifyApiKey(token)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  return NextResponse.json({ data: listBiViews() });
}
