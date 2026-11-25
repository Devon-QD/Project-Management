import { Inngest } from "inngest";

import { APP_NAME } from "@/lib/constants";

/** Shared Inngest client — functions register against this app id. */
export const inngest = new Inngest({
  id: "pm-tu",
  name: APP_NAME,
});
