import { defineConfig } from "@playwright/test";

// INPUT DATA for scripts/generate-fixtures.mjs. No test here opens a browser.
export default defineConfig({
  testDir: ".",
  workers: 1,
  timeout: 2_000,
  outputDir: "test-results",
  projects: [
    { name: "desktop" },
    // Runs only the tests tagged @mobile, twice each, so one test runs three times in all.
    { name: "mobile", grep: /@mobile/, repeatEach: 2 },
  ],
});
