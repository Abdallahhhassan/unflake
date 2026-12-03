import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Attempt, ParseError, ParseResult, TestCaseResult, TestReport } from "../src/index.js";
import { outcomeOf, parseVitestJson, summarize, testIdOf } from "../src/index.js";

const fixture = readFileSync(
  new URL("../../../fixtures/reports/vitest/basic.json", import.meta.url),
  "utf8",
);
/** The fixture generator replaces the repository path with this placeholder. */
const fixtureRoot = "<repo>";
const fixtureFile = "fixtures/sources/vitest-basic/sample.test.ts";

function reportOf(result: ParseResult): TestReport {
  if (!result.ok) throw new Error(`Expected a report, got ${JSON.stringify(result.error)}`);
  return result.report;
}

function errorOf(result: ParseResult): ParseError {
  if (result.ok) throw new Error("Expected a parse error, got a report");
  return result.error;
}

function testNamed(report: TestReport, name: string): TestCaseResult {
  const found = report.tests.find((test) => test.identity.name === name);
  if (found === undefined) throw new Error(`No test named ${JSON.stringify(name)}`);
  return found;
}

describe("parseVitestJson on the Vitest 5.1.2 fixture", () => {
  const report = reportOf(parseVitestJson(fixture, { repoRoot: fixtureRoot }));

  it("finds every test with its suite path and repository-relative file", () => {
    const identity = (suite: string[], name: string) => ({
      framework: "vitest",
      file: fixtureFile,
      suite,
      name,
    });
    expect(report.tests.map((test) => test.identity)).toEqual([
      identity(["checkout"], "applies a percentage coupon"),
      identity(["checkout"], "rejects an expired coupon"),
      identity(["checkout"], "supports gift cards"),
      identity(["checkout"], "charges the card under load"),
      identity(["tax", "currencies"], "rounds half-even for JPY"),
      identity(["payments"], "settles after two timeouts"),
      identity(["payments"], "reconciles the ledger"),
      identity(["payments"], "refunds to an expired card"),
    ]);
  });

  it.each([
    ["applies a percentage coupon", "passed"],
    ["rejects an expired coupon", "failed"],
    ["supports gift cards", "skipped"],
    ["charges the card under load", "flaky"],
    ["rounds half-even for JPY", "failed"],
    ["settles after two timeouts", "flaky"],
    ["reconciles the ledger", "flaky"],
    ["refunds to an expired card", "failed"],
  ])("%s → %s", (name, expected) => {
    expect(outcomeOf(testNamed(report, name).attempts)).toBe(expected);
  });

  it("records the retry flake as a failed attempt followed by a pass, without a duration", () => {
    expect(testNamed(report, "charges the card under load").attempts).toEqual([
      { outcome: "failed" },
      { outcome: "passed" },
    ]);
  });

  // The fixture shows why the failed attempts can't be counted: two failures before a pass and
  // two soft assertions in one attempt both leave two messages (fixtures/README.md).
  it.each(["settles after two timeouts", "reconciles the ledger"])(
    "records %s as one failed attempt then a pass, whatever the message count",
    (name) => {
      expect(testNamed(report, name).attempts).toEqual([
        { outcome: "failed" },
        { outcome: "passed" },
      ]);
    },
  );

  it("records a test that failed every retry as one failed attempt", () => {
    const attempts = testNamed(report, "refunds to an expired card").attempts;
    expect(attempts).toEqual([{ outcome: "failed", durationMs: expect.any(Number) }]);
  });

  it("keeps Vitest's duration on tests with a single attempt", () => {
    const [attempt] = testNamed(report, "applies a percentage coupon").attempts;
    expect(attempt.durationMs).toBeGreaterThan(0);
    expect(testNamed(report, "supports gift cards").attempts).toEqual([{ outcome: "skipped" }]);
  });

  it("summarizes to the counts the fixture README describes", () => {
    expect(summarize(report.tests)).toEqual({
      total: 8,
      passed: 1,
      failed: 3,
      skipped: 1,
      flaky: 3,
    });
  });

  it("reports no failed files, because every failure belongs to a test", () => {
    expect(report.failedFiles).toEqual([]);
  });

  it("copies no failure output into the result (ADR-0002)", () => {
    const text = JSON.stringify(report);
    expect(text).not.toContain("AssertionError");
    expect(text).not.toContain("TypeError");
    expect(text).not.toContain("node_modules");
  });

  // Pins the whole path from report to ID: if the adapter changes how it builds identities,
  // every stored history for Vitest JSON is orphaned. Computed with node:crypto.
  it("gives the flaky test a stable ID", () => {
    expect(testIdOf(testNamed(report, "charges the card under load").identity)).toBe(
      "53896f89217391255954aa8ff24a8efd",
    );
  });
});

// Minimal reports in the shape Vitest writes. Field names and values follow the fixture and
// Vitest 5.1.2's JSON reporter (`StatusMap` in its source).
const aTest = (fields: Record<string, unknown> = {}) => ({
  ancestorTitles: ["cart"],
  title: "adds an item",
  status: "passed",
  failureMessages: [],
  ...fields,
});
const aFile = (assertionResults: unknown[], fields: Record<string, unknown> = {}) => ({
  name: "/repo/src/cart.test.ts",
  status: "passed",
  assertionResults,
  ...fields,
});
const reportJson = (...files: unknown[]) => JSON.stringify({ testResults: files });
const parse = (text: string) => parseVitestJson(text, { repoRoot: "/repo" });

describe("parseVitestJson attempts", () => {
  it.each<[string, Record<string, unknown>, Attempt[]]>([
    ["a pass", { status: "passed" }, [{ outcome: "passed" }]],
    [
      "a pass after a failure",
      { status: "passed", failureMessages: ["Error: boom"] },
      [{ outcome: "failed" }, { outcome: "passed" }],
    ],
    [
      // One attempt can add several messages (soft assertions, AggregateError), so the
      // count is not the number of failed attempts. Only "at least one" is known.
      "a pass after several failure messages",
      { status: "passed", failureMessages: ["Error: 1", "Error: 2", "Error: 3"] },
      [{ outcome: "failed" }, { outcome: "passed" }],
    ],
    ["a failure", { status: "failed", failureMessages: ["Error: boom"] }, [{ outcome: "failed" }]],
    ["a failure without messages", { status: "failed" }, [{ outcome: "failed" }]],
    ["a skip", { status: "skipped" }, [{ outcome: "skipped" }]],
    ["a pending test", { status: "pending" }, [{ outcome: "skipped" }]],
    ["a todo", { status: "todo" }, [{ outcome: "skipped" }]],
    ["a pass with a duration", { duration: 12.5 }, [{ outcome: "passed", durationMs: 12.5 }]],
    [
      "a failure with a duration",
      { status: "failed", duration: 0 },
      [{ outcome: "failed", durationMs: 0 }],
    ],
    [
      // Vitest's duration spans every attempt, so it can't be split between them.
      "a retry flake with a duration",
      { status: "passed", failureMessages: ["Error: boom"], duration: 40 },
      [{ outcome: "failed" }, { outcome: "passed" }],
    ],
  ])("%s", (_label, fields, expected) => {
    const [test] = reportOf(parse(reportJson(aFile([aTest(fields)])))).tests;
    expect(test?.attempts).toEqual(expected);
  });
});

describe("parseVitestJson failed files", () => {
  it.each<[string, Record<string, unknown>, unknown[], string[]]>([
    ["a passing file", { status: "passed" }, [aTest()], []],
    ["a file that failed to load", { status: "failed" }, [], ["src/cart.test.ts"]],
    [
      "a file whose beforeAll threw, so its tests were skipped",
      { status: "failed" },
      [aTest({ status: "skipped" }), aTest({ status: "skipped" })],
      ["src/cart.test.ts"],
    ],
    [
      "a file whose afterAll threw after a retry flake",
      { status: "failed" },
      [aTest({ failureMessages: ["Error: boom"] })],
      ["src/cart.test.ts"],
    ],
    [
      "a file that failed because a test failed",
      { status: "failed" },
      [aTest(), aTest({ status: "failed" })],
      [],
    ],
  ])("%s", (_label, fields, tests, expected) => {
    expect(reportOf(parse(reportJson(aFile(tests, fields)))).failedFiles).toEqual(expected);
  });

  it("keeps tests and failed files in report order across files", () => {
    const report = reportOf(
      parse(
        reportJson(
          aFile([], { name: "/repo/b.test.ts", status: "failed" }),
          aFile([aTest({ title: "one" }), aTest({ title: "two" })], { name: "/repo/a.test.ts" }),
          aFile([], { name: "/repo/c.test.ts", status: "failed" }),
        ),
      ),
    );
    expect(report.tests.map((test) => [test.identity.file, test.identity.name])).toEqual([
      ["a.test.ts", "one"],
      ["a.test.ts", "two"],
    ]);
    expect(report.failedFiles).toEqual(["b.test.ts", "c.test.ts"]);
  });

  it("accepts a report with no test files", () => {
    expect(reportOf(parse(reportJson()))).toEqual({ tests: [], failedFiles: [] });
  });
});

describe("parseVitestJson rejects input it can't trust", () => {
  const statuses = 'one of "passed", "failed", "skipped", "pending", "todo"';

  it.each<[string, string, ParseError]>([
    ["an object", "[]", { kind: "shape", path: "$", expected: "an object" }],
    ["null", "null", { kind: "shape", path: "$", expected: "an object" }],
    ["no testResults", "{}", { kind: "shape", path: "$.testResults", expected: "an array" }],
    [
      "a file that is not an object",
      reportJson(1),
      { kind: "shape", path: "$.testResults[0]", expected: "an object" },
    ],
    [
      "a file without a name",
      reportJson(aFile([], { name: undefined })),
      { kind: "shape", path: "$.testResults[0].name", expected: "a string" },
    ],
    [
      "an unknown file status",
      reportJson(aFile([], { status: "flaky" })),
      { kind: "shape", path: "$.testResults[0].status", expected: 'one of "passed", "failed"' },
    ],
    [
      "a file without assertionResults",
      reportJson(aFile([], { assertionResults: {} })),
      { kind: "shape", path: "$.testResults[0].assertionResults", expected: "an array" },
    ],
    [
      "a test that is not an object",
      reportJson(aFile(["adds an item"])),
      { kind: "shape", path: "$.testResults[0].assertionResults[0]", expected: "an object" },
    ],
    [
      "a suite title that is not a string",
      reportJson(aFile([aTest({ ancestorTitles: ["cart", 2] })])),
      {
        kind: "shape",
        path: "$.testResults[0].assertionResults[0].ancestorTitles[1]",
        expected: "a string",
      },
    ],
    [
      "a test without a title",
      reportJson(aFile([aTest({ title: null })])),
      { kind: "shape", path: "$.testResults[0].assertionResults[0].title", expected: "a string" },
    ],
    [
      "an unknown test status",
      reportJson(aFile([aTest({ status: "flaky" })])),
      { kind: "shape", path: "$.testResults[0].assertionResults[0].status", expected: statuses },
    ],
    [
      "failureMessages that is not an array",
      reportJson(aFile([aTest({ failureMessages: "Error: boom" })])),
      {
        kind: "shape",
        path: "$.testResults[0].assertionResults[0].failureMessages",
        expected: "an array",
      },
    ],
    [
      "a failure message that is not a string",
      reportJson(aFile([aTest({ failureMessages: [{ message: "boom" }] })])),
      {
        kind: "shape",
        path: "$.testResults[0].assertionResults[0].failureMessages[0]",
        expected: "a string",
      },
    ],
    [
      "a duration that is a string",
      reportJson(aFile([aTest({ duration: "12" })])),
      {
        kind: "shape",
        path: "$.testResults[0].assertionResults[0].duration",
        expected: "a non-negative number",
      },
    ],
    [
      "a negative duration",
      reportJson(aFile([aTest({ duration: -1 })])),
      {
        kind: "shape",
        path: "$.testResults[0].assertionResults[0].duration",
        expected: "a non-negative number",
      },
    ],
    [
      // JSON.parse turns 1e999 into Infinity.
      "an infinite duration",
      reportJson(aFile([aTest({ duration: 0 })])).replace('"duration":0', '"duration":1e999'),
      {
        kind: "shape",
        path: "$.testResults[0].assertionResults[0].duration",
        expected: "a non-negative number",
      },
    ],
    [
      "a test file outside the repository",
      reportJson(aFile([aTest()], { name: "/elsewhere/cart.test.ts" })),
      { kind: "outside-repo", file: "/elsewhere/cart.test.ts" },
    ],
  ])("rejects %s", (_label, text, expected) => {
    expect(errorOf(parse(text))).toEqual(expected);
  });

  it.each([
    ["text that is not JSON", "not json"],
    ["an empty file", ""],
    ["a truncated report", reportJson(aFile([aTest()])).slice(0, 40)],
  ])("rejects %s as a syntax error", (_label, text) => {
    expect(errorOf(parse(text))).toMatchObject({ kind: "syntax", message: expect.any(String) });
  });

  it("leaves Object.prototype alone when the report has a __proto__ key", () => {
    const hostile = '{"__proto__":{"polluted":true},"testResults":[]}';
    expect(reportOf(parse(hostile))).toEqual({ tests: [], failedFiles: [] });
    expect(Object.prototype).not.toHaveProperty("polluted");
  });

  it("throws on a programming error instead of reporting it as a bad report", () => {
    const options = { repoRoot: 42 as unknown as string };
    expect(() => parseVitestJson(reportJson(aFile([aTest()])), options)).toThrow(TypeError);
  });
});
