import { defineConfig } from "vitest/config";

// In CI we also emit JUnit XML, the input for dogfooding the Unflake Action on this repository.
const isCI = process.env.CI === "true";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    reporters: isCI ? ["default", "junit"] : ["default"],
    outputFile: { junit: "test-results/junit.xml" },
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      // The entry point only wires `run` to the process; tests call `run` directly.
      exclude: ["src/main.ts"],
      reporter: ["text", "lcov"],
      thresholds: { lines: 90, functions: 90, branches: 90, statements: 90 },
    },
  },
});
