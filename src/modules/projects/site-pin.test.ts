import { describe, expect, it } from "vitest";

import {
  formatCoord,
  normalizeSiteInput,
  parseCoord,
  resolveSitePin,
} from "@/modules/projects/site-pin";
import {
  createProjectFromWizard,
  getProject,
  setProjectSite,
} from "@/modules/projects/store";

describe("site pin", () => {
  it("rejects a lone latitude", () => {
    const parsed = normalizeSiteInput({ site_lat: "10.6", site_lng: "" });
    expect(parsed.ok).toBe(false);
  });

  it("rounds and stores a pin on the project", () => {
    const { project } = createProjectFromWizard({
      org_id: "00000000-0000-4000-8000-000000000001",
      name: "Site pin probe",
      code: `PIN-${Date.now().toString(36)}`,
      creator: { id: "u1", name: "Tester" },
    });
    expect(resolveSitePin(project)).toBeNull();
    const parsed = normalizeSiteInput({
      site_address: "Williams Bay, Chaguaramas",
      site_lat: "10.67712345",
      site_lng: "-61.64198765",
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    setProjectSite(project.id, parsed.value);
    const saved = getProject(project.id);
    expect(saved?.site_address).toBe("Williams Bay, Chaguaramas");
    expect(saved?.site_lat).toBe(10.677123);
    expect(saved?.site_lng).toBe(-61.641988);
    const pin = resolveSitePin(saved!);
    expect(pin?.source).toBe("project");
    expect(pin?.lat).toBe(10.677123);
    expect(formatCoord(pin!.lng)).toBe("-61.641988");
    expect(parseCoord("")).toBeNull();
  });
});
