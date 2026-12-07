import { expect, test } from "@playwright/test";

// INPUT DATA, NOT A REAL TEST SUITE.
// These tests fail, time out, skip and flake on purpose so the generated report covers every
// state a parser must handle. Do not "fix" them. Regenerate with `pnpm fixtures:generate`.
// Playwright runs each retry in a new worker, so attempts are told apart by `retry`, not by
// counters.

const hang = () => new Promise<never>(() => {});

test.describe("checkout", () => {
  test("applies a percentage coupon", () => {
    expect(Math.round(200 * 0.85)).toBe(170);
  });

  test("rejects an expired coupon", () => {
    expect("expired").toBe("valid"); // assertion failure, no retries
  });

  test.skip("supports gift cards", () => {
    expect(true).toBe(true);
  });

  test.fail("declines a stolen card", () => {
    expect("approved").toBe("declined"); // fails as expected, so Playwright counts it as passing
  });
});

test.describe("tax", () => {
  test.describe("currencies", () => {
    test("rounds half-even for JPY", () => {
      throw new TypeError("unexpected currency: XXX"); // an error, not an assertion failure
    });
  });

  test("waits for the rate service", async () => {
    test.setTimeout(200);
    await hang(); // times out
  });
});

test.describe("payments", () => {
  test.describe.configure({ retries: 2 });

  test("charges the card under load", () => {
    // Fails on the first attempt and passes on the retry: a deterministic retry flake.
    expect(test.info().retry).toBeGreaterThan(0);
  });

  test("settles after two timeouts", async () => {
    test.setTimeout(200);
    // Times out on attempts 1 and 2 and passes on attempt 3.
    if (test.info().retry < 2) await hang();
  });

  test("refunds to an expired card", () => {
    expect("declined").toBe("refunded"); // fails on every one of its three attempts
  });
});

test.describe("receipt", () => {
  test.describe.configure({ retries: 1 });

  test("fits a narrow screen", { tag: "@mobile" }, () => {
    // Runs in both projects, and flakes only in "mobile": fails there on the first attempt.
    const { project, retry } = test.info();
    expect(project.name === "mobile" && retry === 0).toBe(false);
  });
});
