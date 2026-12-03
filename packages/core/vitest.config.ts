import { defineConfig } from "vitest/config";

// In CI we also emit JUnit XML: it is uploaded as an artifact today and becomes
// Unflake's own dogfooding input once the GitHub Action exists (milestone M2).
const isCI = process.env.CI === "true";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    reporters: isCI ? ["default", "junit"] : ["default"],
    outputFile: { junit: "test-results/junit.xml" },
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      reporter: ["text", "lcov"],
      thresholds: { lines: 90, functions: 90, branches: 90, statements: 90 },
    },
  },
});
