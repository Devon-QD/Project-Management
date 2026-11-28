import { NextResponse } from "next/server";

import { authorizePublicApi } from "@/lib/api/v1-auth";
import { listBiViews } from "@/modules/extend/store";

export async function GET(request: Request) {
  const authz = await authorizePublicApi(request);
  if (!authz.ok) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  return NextResponse.json({ data: listBiViews() });
}
