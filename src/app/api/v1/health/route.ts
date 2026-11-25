import { NextResponse } from "next/server";

export async function GET() {
  return NextResponse.json({
    ok: true,
    api: "v1",
    mode: "local",
    timezone: "America/Port_of_Spain",
  });
}
