import type { PunchItem } from "@/modules/field-control/store";

/** What the one button on a punch item does next, in plain words. */
export const PUNCH_NEXT_STEP: Record<PunchItem["status"], string> = {
  open: "Start work",
  in_progress: "Ready for inspection",
  ready_for_inspection: "Close",
  closed: "Closed",
};
