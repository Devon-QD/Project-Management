import { NextResponse } from "next/server";

export async function GET() {
  return NextResponse.json({
    openapi: "3.0.3",
    info: {
      title: "EdgeProjects Public API",
      version: "v1",
      description: "Local Phase 5 stub — Bearer API keys from Settings → Scale.",
    },
    paths: {
      "/api/v1/projects": {
        get: {
          summary: "List projects",
          security: [{ bearerAuth: [] }],
          responses: { "200": { description: "OK" } },
        },
      },
      "/api/v1/health": {
        get: {
          summary: "API health",
          responses: { "200": { description: "OK" } },
        },
      },
    },
    components: {
      securitySchemes: {
        bearerAuth: { type: "http", scheme: "bearer" },
      },
    },
  });
}
