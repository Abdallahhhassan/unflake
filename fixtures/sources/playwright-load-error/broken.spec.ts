import { expect, test } from "@playwright/test";

// INPUT DATA, NOT A REAL TEST SUITE.
// This file throws while Playwright loads it, which fails the whole run before any test starts,
// including the test in good.spec.ts. Regenerate with `pnpm fixtures:generate`.

function readSettings() {
  throw new Error("cannot reach the config service");
}

readSettings();

test("is never declared", () => {
  expect(true).toBe(true);
});
