import path from "node:path";
import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";

const root = path.dirname(fileURLToPath(import.meta.url));
const PERF_TESTS = "src/**/*.perf.test.ts";

export default defineConfig({
  test: {
    environment: "node",
    // Schedule files are converted by Java; 5 s is not enough on a busy machine.
    testTimeout: 30_000,
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: [
            "src/**/*.{test,spec}.{ts,tsx}",
            "tests/**/*.{test,spec}.{ts,tsx}",
          ],
          exclude: [...configDefaults.exclude, PERF_TESTS],
        },
      },
      // Timing tests run after every other file has finished, so they time
      // the code rather than a machine busy with the rest of the suite.
      {
        extends: true,
        test: {
          name: "perf",
          include: [PERF_TESTS],
          sequence: { groupOrder: 1 },
        },
      },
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
