import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Attempt, TestCaseResult, TestReport } from "../src/index.js";
import { readDigest, testIdOf, toDigest } from "../src/index.js";

const attemptArb: fc.Arbitrary<Attempt> = fc.record(
  {
    outcome: fc.constantFrom("passed", "failed", "errored", "skipped"),
    durationMs: fc.double({ min: 0, max: 1e6, noNaN: true }),
  },
  { requiredKeys: ["outcome"] },
);

// Few distinct names and files, so the same test often turns up in several reports.
const testArb: fc.Arbitrary<TestCaseResult> = fc.record({
  identity: fc.record(
    {
      framework: fc.constantFrom("vitest", "Vitest", "playwright"),
      file: fc.constantFrom("a.test.ts", "src\\a.test.ts", "src/a.test.ts", ""),
      suite: fc.array(fc.constantFrom("cart", " cart ", "tax"), { maxLength: 2 }),
      name: fc.constantFrom("adds", "adds ", "removes", "x\ty"),
    },
    { requiredKeys: ["framework", "suite", "name"] },
  ),
  attempts: fc
    .tuple(attemptArb, fc.array(attemptArb, { maxLength: 2 }))
    .map(([first, rest]): TestCaseResult["attempts"] => [first, ...rest]),
});

const reportArb: fc.Arbitrary<TestReport> = fc.record({
  tests: fc.array(testArb, { maxLength: 5 }),
  failedFiles: fc.array(fc.constantFrom("a.ts", "b.ts", "c.ts"), { maxLength: 3 }),
});

const runArb = fc.record(
  {
    repository: fc.string(),
    runId: fc.string(),
    runAttempt: fc.integer({ min: 1, max: 100 }),
    pullRequest: fc.integer({ min: 1, max: 1e6 }),
  },
  { requiredKeys: [] },
);

describe("digest properties", () => {
  it("reads back exactly what toDigest wrote", () => {
    fc.assert(
      fc.property(fc.array(reportArb, { maxLength: 4 }), runArb, (reports, run) => {
        const digest = toDigest(reports, run);
        const result = readDigest(JSON.stringify(digest));
        if (!result.ok) throw new Error(JSON.stringify(result.error));
        expect(result.digest).toEqual(digest);
      }),
    );
  });

  it("keeps every attempt, once per test ID, and every failed file once", () => {
    fc.assert(
      fc.property(fc.array(reportArb, { maxLength: 4 }), (reports) => {
        const digest = toDigest(reports);
        const all = reports.flatMap((report) => report.tests);

        const ids = digest.tests.map((test) => test.id);
        expect(new Set(ids).size).toBe(ids.length);
        expect(new Set(ids)).toEqual(new Set(all.map((test) => testIdOf(test.identity))));
        for (const test of digest.tests) {
          const attempts = all
            .filter((source) => testIdOf(source.identity) === test.id)
            .flatMap((source) => source.attempts);
          expect(test.attempts).toEqual(attempts);
        }

        const files = reports.flatMap((report) => report.failedFiles);
        expect(digest.failedFiles).toEqual([...new Set(files)]);
      }),
    );
  });
});
