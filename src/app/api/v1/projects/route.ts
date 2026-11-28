import { NextResponse } from "next/server";

import { authorizePublicApi } from "@/lib/api/v1-auth";
import { ensureDemoSeed } from "@/lib/demo/seed";
import { filterVisibleProjects } from "@/lib/permissions/project-acl";
import { listProjects } from "@/modules/projects/store";

export async function GET(request: Request) {
  ensureDemoSeed();
  const authz = await authorizePublicApi(request);
  if (!authz.ok) {
    return NextResponse.json(
      { error: "unauthorized", hint: "Bearer API key from Settings → Scale → api" },
      { status: 401 }
    );
  }
  const listed =
    authz.via === "session"
      ? filterVisibleProjects(authz.session, listProjects({}))
      : listProjects({});
  const projects = listed.map((p) => ({
    id: p.id,
    code: p.code,
    name: p.name,
    status: p.status,
  }));
  return NextResponse.json({ data: projects });
}
