import { expect, test } from "@playwright/test";

// INPUT DATA: a test that would pass, but never runs because broken.spec.ts fails to load.

test("loads", () => {
  expect(1).toBe(1);
});
