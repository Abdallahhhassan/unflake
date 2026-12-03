import { describe, expect, it } from "vitest";
import type { Attempt, AttemptOutcome, TestCaseResult, TestOutcome } from "../src/index.js";
import { outcomeOf, summarize } from "../src/index.js";

const attempts = (...outcomes: AttemptOutcome[]): Attempt[] =>
  outcomes.map((outcome) => ({ outcome }));

const result = (name: string, ...outcomes: [AttemptOutcome, ...AttemptOutcome[]]) =>
  ({
    identity: { framework: "vitest", suite: ["checkout"], name },
    attempts: outcomes.map((outcome) => ({ outcome })) as [Attempt, ...Attempt[]],
  }) satisfies TestCaseResult;

describe("outcomeOf", () => {
  it.each<[string, AttemptOutcome[], TestOutcome]>([
    ["no attempts", [], "skipped"],
    ["only skipped", ["skipped", "skipped"], "skipped"],
    ["single pass", ["passed"], "passed"],
    ["single assertion failure", ["failed"], "failed"],
    ["single error", ["errored"], "failed"],
    ["failed then passed on retry", ["failed", "passed"], "flaky"],
    ["passed then failed", ["passed", "failed"], "flaky"],
    ["error, skip, then pass", ["errored", "skipped", "passed"], "flaky"],
    ["skipped then passed", ["skipped", "passed"], "passed"],
    ["failed on every retry", ["failed", "errored", "failed"], "failed"],
  ])("%s → expected outcome", (_label, outcomes, expected) => {
    expect(outcomeOf(attempts(...outcomes))).toBe(expected);
  });

  it("rejects outcomes it does not know about instead of guessing", () => {
    const bogus = [{ outcome: "timedout" }] as unknown as Attempt[];
    expect(() => outcomeOf(bogus)).toThrow(/Unhandled value: "timedout"/);
  });
});

describe("summarize", () => {
  it("counts each test once, by its overall outcome", () => {
    const summary = summarize([
      result("applies coupon", "passed"),
      result("rejects expired coupon", "failed", "failed"),
      result("charges card under load", "failed", "passed"),
      result("supports gift cards", "skipped"),
      result("refunds", "passed"),
    ]);

    expect(summary).toEqual({ total: 5, passed: 2, failed: 1, skipped: 1, flaky: 1 });
  });

  it("returns all zeros for an empty run", () => {
    expect(summarize([])).toEqual({ total: 0, passed: 0, failed: 0, skipped: 0, flaky: 0 });
  });
});
