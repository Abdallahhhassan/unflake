import { describe, expect, it } from "vitest";

// INPUT DATA, NOT A REAL TEST SUITE.
// These tests fail, error, skip and flake on purpose so the generated report covers every
// state a parser must handle. Do not "fix" them. Regenerate with `pnpm fixtures:generate`.

let chargeAttempts = 0;
let settleAttempts = 0;
let reconcileAttempts = 0;

describe("checkout", () => {
  it("applies a percentage coupon", () => {
    expect(Math.round(200 * 0.85)).toBe(170);
  });

  it("rejects an expired coupon", () => {
    expect("expired").toBe("valid"); // assertion failure on every attempt
  });

  it.skip("supports gift cards", () => {
    expect(true).toBe(true);
  });

  it("charges the card under load", { retry: 2 }, () => {
    chargeAttempts += 1;
    // Fails on the first attempt and passes on the retry: a deterministic retry flake.
    expect(chargeAttempts).toBeGreaterThan(1);
  });
});

describe("tax", () => {
  describe("currencies", () => {
    it("rounds half-even for JPY", () => {
      throw new TypeError("unexpected currency: XXX"); // an error, not an assertion failure
    });
  });
});

// Retries beyond a single flake: how many failure messages does each case leave behind?
describe("payments", () => {
  it("settles after two timeouts", { retry: 3 }, () => {
    settleAttempts += 1;
    // Fails on attempts 1 and 2 and passes on attempt 3.
    expect(settleAttempts).toBeGreaterThan(2);
  });

  it("reconciles the ledger", { retry: 1 }, () => {
    reconcileAttempts += 1;
    // Attempt 1 fails two soft assertions, so one attempt records two errors; attempt 2 passes.
    expect.soft(reconcileAttempts > 1 ? "balanced" : "drift").toBe("balanced");
    expect.soft(reconcileAttempts > 1 ? 0 : 3).toBe(0);
  });

  it("refunds to an expired card", { retry: 2 }, () => {
    expect("declined").toBe("refunded"); // fails on every one of its three attempts
  });
});
