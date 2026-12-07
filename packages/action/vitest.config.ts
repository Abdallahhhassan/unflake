import { defineConfig } from "vitest/config";

// In CI we also emit JUnit XML, uploaded as an artifact with the other packages' reports.
const isCI = process.env.CI === "true";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    reporters: isCI ? ["default", "junit"] : ["default"],
    outputFile: { junit: "test-results/junit.xml" },
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      // The entry points only wire `run` to the process; tests call `run` directly.
      exclude: ["src/index.ts", "src/main.ts"],
      reporter: ["text", "lcov"],
      thresholds: { lines: 90, functions: 90, branches: 90, statements: 90 },
    },
  },
});
