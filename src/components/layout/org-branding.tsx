import { sidebarBrandCssVars } from "@/lib/org/sidebar-brand";

type Props = { sidebarColor: string };

function block(vars: Record<string, string>) {
  return Object.entries(vars)
    .map(([k, v]) => `${k}: ${v};`)
    .join("\n  ");
}

/** Injects per-org sidebar CSS variables (light + dark). */
export function OrgBranding({ sidebarColor }: Props) {
  const brand = sidebarBrandCssVars(sidebarColor);
  const css = `
html:not(.dark) {
  ${block(brand.light)}
}
html.dark {
  ${block(brand.dark)}
}`;
  return <style dangerouslySetInnerHTML={{ __html: css }} />;
}