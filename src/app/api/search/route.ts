import { NextResponse } from "next/server";

import { globalSearch } from "@/lib/search/index";
import { getSession } from "@/modules/auth/actions";

export async function GET(request: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { searchParams } = new URL(request.url);
  const q = searchParams.get("q") ?? "";
  return NextResponse.json({ hits: globalSearch(q, 20, session) });
}
