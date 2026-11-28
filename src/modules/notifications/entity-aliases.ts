export function canonicalEntityType(type: string | null | undefined): string {
  const t = (type ?? "").trim().toLowerCase();
  if (t === "punch_item") return "punch";
  if (t === "package") return "procurement_package";
  if (t === "pr") return "purchase_request";
  if (t === "po") return "purchase_order";
  if (t === "drawing_pin") return "pin";
  if (t === "contract_claim") return "claim";
  return t;
}

export function entityTypeAliases(type: string): string[] {
  const canon = canonicalEntityType(type);
  switch (canon) {
    case "punch":
      return ["punch", "punch_item"];
    case "procurement_package":
      return ["procurement_package", "package"];
    case "purchase_request":
      return ["purchase_request", "pr"];
    case "purchase_order":
      return ["purchase_order", "po"];
    case "pin":
      return ["pin", "drawing_pin"];
    case "claim":
      return ["claim", "contract_claim"];
    default:
      return [canon];
  }
}
