import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  test: {
    environment: "node",
    include: [
      "src/**/*.{test,spec}.{ts,tsx}",
      "tests/**/*.{test,spec}.{ts,tsx}",
    ],
  },
  // tsconfig keeps JSX for Next.js ("preserve"); tests compile it so a
  // component can be rendered to HTML (report-document.test.tsx).
  oxc: {
    jsx: { runtime: "automatic" },
  },
  // Stylesheets a component imports are not needed in tests: skip the
  // app's Tailwind PostCSS setup.
  css: { postcss: {} },
  resolve: {
    alias: {
      "@": path.resolve(root, "./src"),
    },
  },
});
