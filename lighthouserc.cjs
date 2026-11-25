/**
 * Lighthouse CI budgets aligned with SPEC §7.1.
 * Performance / Accessibility / Best Practices ≥ 90.
 */
module.exports = {
  ci: {
    collect: {
      url: ["http://127.0.0.1:3000/"],
      startServerCommand: "npm run start -- --port 3000",
      startServerReadyPattern: "Ready|started server",
      numberOfRuns: 1,
      settings: {
        preset: "desktop",
      },
    },
    assert: {
      assertions: {
        "categories:performance": ["error", { minScore: 0.9 }],
        "categories:accessibility": ["error", { minScore: 0.9 }],
        "categories:best-practices": ["error", { minScore: 0.9 }],
      },
    },
    upload: {
      target: "temporary-public-storage",
    },
  },
};
