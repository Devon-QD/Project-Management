import { serve } from "inngest/next";

import { inngest } from "@/inngest/client";
import { functions } from "@/inngest/functions";

/**
 * Inngest serve endpoint.
 * Local: `npx inngest-cli@latest dev` → http://localhost:8288
 * Cloud: set INNGEST_EVENT_KEY + INNGEST_SIGNING_KEY
 */
export const { GET, POST, PUT } = serve({
  client: inngest,
  functions,
});
