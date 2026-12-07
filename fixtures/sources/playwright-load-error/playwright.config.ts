import { defineConfig } from "@playwright/test";

// INPUT DATA for scripts/generate-fixtures.mjs. No test here opens a browser.
export default defineConfig({ testDir: ".", workers: 1, outputDir: "test-results" });
