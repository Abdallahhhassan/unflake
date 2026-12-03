import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { TestOutcome } from "../src/index.js";
import { outcomeOf, parseVitestJson } from "../src/index.js";

const repoRoot = "/repo";

const testArb = fc.record(
  {
    ancestorTitles: fc.array(fc.string(), { maxLength: 3 }),
    title: fc.string(),
    status: fc.constantFrom("passed", "failed", "skipped", "pending", "todo"),
    failureMessages: fc.array(fc.string(), { maxLength: 3 }),
    duration: fc.double({ min: 0, max: 1e6, noNaN: true }),
  },
  { requiredKeys: ["ancestorTitles", "title", "status", "failureMessages"] },
);

const fileArb = fc.record({
  relative: fc
    .array(fc.stringMatching(/^[\w.-]{1,10}$/), { minLength: 1, maxLength: 3 })
    .map((segments) => segments.join("/")),
  status: fc.constantFrom("passed", "failed"),
  assertionResults: fc.array(testArb, { maxLength: 5 }),
});

const reportArb = fc.array(fileArb, { maxLength: 4 });

type ReportCase = typeof reportArb extends fc.Arbitrary<infer T> ? T : never;

const toJson = (files: ReportCase) =>
  JSON.stringify({
    testResults: files.map(({ relative, ...file }) => ({
      name: `${repoRoot}/${relative}`,
      ...file,
    })),
  });

/** The outcome the adapter must give a test, from its Vitest status and failure messages. */
function expectedOutcome(status: string, messageCount: number): TestOutcome {
  if (status === "passed") return messageCount > 0 ? "flaky" : "passed";
  return status === "failed" ? "failed" : "skipped";
}

describe("parseVitestJson properties", () => {
  it("returns a value for any input and never throws", () => {
    const anyText = fc.oneof(
      fc.string(),
      fc.json(),
      fc.anything().map((value) => JSON.stringify(value) ?? ""),
      reportArb.map(toJson).map((text) => text.slice(0, Math.floor(text.length / 2))),
    );
    fc.assert(
      fc.property(anyText, (text) => {
        expect(typeof parseVitestJson(text, { repoRoot }).ok).toBe("boolean");
      }),
    );
  });

  it("gives one result per Vitest test, in order, with its identity and outcome", () => {
    fc.assert(
      fc.property(reportArb, (files) => {
        const result = parseVitestJson(toJson(files), { repoRoot });
        if (!result.ok) throw new Error(JSON.stringify(result.error));

        const expected = files.flatMap((file) =>
          file.assertionResults.map((test) => ({
            identity: {
              framework: "vitest",
              file: file.relative,
              suite: test.ancestorTitles,
              name: test.title,
            },
            outcome: expectedOutcome(test.status, test.failureMessages.length),
          })),
        );
        expect(
          result.report.tests.map((test) => ({
            identity: test.identity,
            outcome: outcomeOf(test.attempts),
          })),
        ).toEqual(expected);
      }),
    );
  });

  it("lists exactly the failed files that have no failed test", () => {
    fc.assert(
      fc.property(reportArb, (files) => {
        const result = parseVitestJson(toJson(files), { repoRoot });
        if (!result.ok) throw new Error(JSON.stringify(result.error));

        const expected = files
          .filter(
            (file) =>
              file.status === "failed" &&
              !file.assertionResults.some((test) => test.status === "failed"),
          )
          .map((file) => file.relative);
        expect(result.report.failedFiles).toEqual(expected);
      }),
    );
  });

  it("keeps only outcomes and durations in attempts, never failure output", () => {
    fc.assert(
      fc.property(reportArb, (files) => {
        const result = parseVitestJson(toJson(files), { repoRoot });
        if (!result.ok) throw new Error(JSON.stringify(result.error));

        for (const test of result.report.tests) {
          for (const attempt of test.attempts) {
            const extra = Object.keys(attempt).filter(
              (key) => key !== "outcome" && key !== "durationMs",
            );
            expect(extra).toEqual([]);
          }
        }
      }),
    );
  });
});
