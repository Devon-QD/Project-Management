import { formatMoney } from "@/lib/format";
import type { FidicCloseOutPreview } from "@/modules/contracts/close-out";

export function FidicCloseOutPreview({
  preview,
}: {
  preview: FidicCloseOutPreview;
}) {
  if (!preview.hasContract) return null;
  return (
    <div
      className="space-y-1 border p-3 text-xs"
      data-testid="fidic-closeout-preview"
    >
      <p className="font-medium">FIDIC close-out on Mark complete</p>
      <p className="text-muted-foreground">
        Contract {preview.reference}. After every live task is complete: issue
        Taking-Over (Cl. 10.1), start the DNP clock (Cl. 11), and draft
        completion / final account from certified retention held (Cl. 14.9 /
        14.11). Does not invent amounts. Does not level or rewrite dates.
      </p>
      <ul className="list-inside list-disc">
        <li>
          Taking-Over: {preview.tocIssued ? "already issued" : "will issue"}
        </li>
        <li>
          DNP: {preview.dnpRunning ? "already running" : "starts at TOC"}
        </li>
        <li>
          Certified retention held:{" "}
          {formatMoney(preview.retentionHeld, preview.currency)}
          {preview.retentionHeld > 0
            ? " — first half on TOC, remainder after DNP"
            : " — no release drafts until an IPC is certified"}
        </li>
      </ul>
    </div>
  );
}
