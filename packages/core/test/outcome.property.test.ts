import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Attempt, TestCaseResult } from "../src/index.js";
import { outcomeOf, summarize } from "../src/index.js";

const attemptArb: fc.Arbitrary<Attempt> = fc.record({
  outcome: fc.constantFrom("passed", "failed", "errored", "skipped"),
});
const attemptsArb = fc.array(attemptArb, { maxLength: 12 });

const resultArb: fc.Arbitrary<TestCaseResult> = fc.record({
  identity: fc.record({
    framework: fc.constant("vitest"),
    suite: fc.array(fc.string(), { maxLength: 3 }),
    name: fc.string(),
  }),
  attempts: fc.tuple(attemptArb, attemptsArb).map(([first, rest]) => [first, ...rest] as const),
});

const byOutcome = (a: Attempt, b: Attempt) => a.outcome.localeCompare(b.outcome);

describe("outcomeOf properties", () => {
  it("depends only on which outcomes occurred, never on their order", () => {
    fc.assert(
      fc.property(attemptsArb, (attempts) => {
        // Every permutation sorts to the same canonical order, so equality with the sorted
        // form implies equality across all permutations.
        expect(outcomeOf(attempts)).toBe(outcomeOf([...attempts].sort(byOutcome)));
      }),
    );
  });

  it("ignores skipped attempts", () => {
    fc.assert(
      fc.property(attemptsArb, fc.nat({ max: 12 }), (attempts, index) => {
        const withSkip = [...attempts];
        withSkip.splice(index, 0, { outcome: "skipped" });
        expect(outcomeOf(withSkip)).toBe(outcomeOf(attempts));
      }),
    );
  });

  it("never un-flakes: more attempts cannot clear flake evidence", () => {
    fc.assert(
      fc.property(attemptsArb, attemptsArb, (attempts, more) => {
        fc.pre(outcomeOf(attempts) === "flaky");
        expect(outcomeOf([...attempts, ...more])).toBe("flaky");
      }),
    );
  });
});

describe("summarize properties", () => {
  it("puts every test in exactly one bucket", () => {
    fc.assert(
      fc.property(fc.array(resultArb, { maxLength: 50 }), (results) => {
        const { total, passed, failed, skipped, flaky } = summarize(results);
        expect(total).toBe(results.length);
        expect(passed + failed + skipped + flaky).toBe(total);
      }),
    );
  });
});
