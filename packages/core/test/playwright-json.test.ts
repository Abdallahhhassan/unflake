import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type {
  Attempt,
  ParseError,
  ParseResult,
  TestCaseResult,
  TestOutcome,
  TestReport,
} from "../src/index.js";
import { outcomeOf, parsePlaywrightJson, summarize, testIdOf } from "../src/index.js";

const readFixture = (name: string) =>
  readFileSync(new URL(`../../../fixtures/reports/playwright/${name}`, import.meta.url), "utf8");
/** The fixture generator replaces the repository path with this placeholder. */
const fixtureRoot = "<repo>";
const fixtureFile = "fixtures/sources/playwright-basic/sample.spec.ts";

function reportOf(result: ParseResult): TestReport {
  if (!result.ok) throw new Error(`Expected a report, got ${JSON.stringify(result.error)}`);
  return result.report;
}

function errorOf(result: ParseResult): ParseError {
  if (result.ok) throw new Error("Expected a parse error, got a report");
  return result.error;
}

function testAt(report: TestReport, suite: readonly string[], name: string): TestCaseResult {
  const found = report.tests.find(
    (test) =>
      test.identity.name === name && test.identity.suite.join("\u0000") === suite.join("\u0000"),
  );
  if (found === undefined) throw new Error(`No test ${JSON.stringify([...suite, name])}`);
  return found;
}

const timed = (outcome: Attempt["outcome"]) => ({ outcome, durationMs: expect.any(Number) });

describe("parsePlaywrightJson on the Playwright 1.65.2 fixture", () => {
  const fixture = readFixture("basic.json");
  const report = reportOf(parsePlaywrightJson(fixture, { repoRoot: fixtureRoot }));

  it("finds every test per project, with its suite path and repository-relative file", () => {
    const identity = (suite: string[], name: string) => ({
      framework: "playwright",
      file: fixtureFile,
      suite,
      name,
    });
    expect(report.tests.map((test) => test.identity)).toEqual([
      identity(["desktop", "checkout"], "applies a percentage coupon"),
      identity(["desktop", "checkout"], "rejects an expired coupon"),
      identity(["desktop", "checkout"], "supports gift cards"),
      identity(["desktop", "checkout"], "declines a stolen card"),
      identity(["desktop", "tax"], "waits for the rate service"),
      identity(["desktop", "tax", "currencies"], "rounds half-even for JPY"),
      identity(["desktop", "payments"], "charges the card under load"),
      identity(["desktop", "payments"], "settles after two timeouts"),
      identity(["desktop", "payments"], "refunds to an expired card"),
      identity(["desktop", "receipt"], "fits a narrow screen"),
      identity(["mobile", "receipt"], "fits a narrow screen"),
    ]);
  });

  it.each<[string[], string, TestOutcome]>([
    [["desktop", "checkout"], "applies a percentage coupon", "passed"],
    [["desktop", "checkout"], "rejects an expired coupon", "failed"],
    [["desktop", "checkout"], "supports gift cards", "skipped"],
    [["desktop", "checkout"], "declines a stolen card", "passed"],
    [["desktop", "tax"], "waits for the rate service", "failed"],
    [["desktop", "tax", "currencies"], "rounds half-even for JPY", "failed"],
    [["desktop", "payments"], "charges the card under load", "flaky"],
    [["desktop", "payments"], "settles after two timeouts", "flaky"],
    [["desktop", "payments"], "refunds to an expired card", "failed"],
    [["desktop", "receipt"], "fits a narrow screen", "passed"],
    [["mobile", "receipt"], "fits a narrow screen", "flaky"],
  ])("%j %s → %s", (suite, name, expected) => {
    expect(outcomeOf(testAt(report, suite, name).attempts)).toBe(expected);
  });

  it("keeps every attempt with its own duration", () => {
    expect(testAt(report, ["desktop", "payments"], "charges the card under load").attempts).toEqual(
      [timed("failed"), timed("passed")],
    );
    expect(testAt(report, ["desktop", "payments"], "refunds to an expired card").attempts).toEqual([
      timed("failed"),
      timed("failed"),
      timed("failed"),
    ]);
  });

  it("records a timeout as an error, not an assertion failure", () => {
    expect(testAt(report, ["desktop", "tax"], "waits for the rate service").attempts).toEqual([
      timed("errored"),
    ]);
    expect(testAt(report, ["desktop", "payments"], "settles after two timeouts").attempts).toEqual([
      timed("errored"),
      timed("errored"),
      timed("passed"),
    ]);
  });

  it("counts an expected failure (test.fail) as a pass, as Playwright does", () => {
    expect(testAt(report, ["desktop", "checkout"], "declines a stolen card").attempts).toEqual([
      timed("passed"),
    ]);
  });

  it("merges the repeats of a test in one project into one result (repeatEach)", () => {
    expect(testAt(report, ["mobile", "receipt"], "fits a narrow screen").attempts).toEqual([
      timed("failed"),
      timed("passed"),
      timed("failed"),
      timed("passed"),
    ]);
  });

  it("agrees with Playwright's own verdict on every test", () => {
    interface RawTest {
      readonly projectName: string;
      readonly status: "expected" | "unexpected" | "flaky" | "skipped";
    }
    interface RawSpec {
      readonly title: string;
      readonly tests: readonly RawTest[];
    }
    interface RawSuite {
      readonly title: string;
      readonly specs: readonly RawSpec[];
      readonly suites?: readonly RawSuite[];
    }
    const verdict = {
      expected: "passed",
      unexpected: "failed",
      flaky: "flaky",
      skipped: "skipped",
    };
    const raw: { readonly suites: readonly RawSuite[] } = JSON.parse(fixture);

    const checked: string[] = [];
    const visit = (suite: RawSuite, describes: readonly string[]) => {
      for (const spec of suite.specs) {
        for (const test of spec.tests) {
          const result = testAt(report, [test.projectName, ...describes], spec.title);
          expect(outcomeOf(result.attempts)).toBe(verdict[test.status]);
          checked.push(spec.title);
        }
      }
      for (const child of suite.suites ?? []) visit(child, [...describes, child.title]);
    };
    for (const file of raw.suites) visit(file, []);
    // Every test, with the mobile project's two repeats checked separately.
    expect(checked).toHaveLength(12);
  });

  it("summarizes to the counts the fixture README describes", () => {
    expect(summarize(report.tests)).toEqual({
      total: 11,
      passed: 3,
      failed: 4,
      skipped: 1,
      flaky: 3,
    });
  });

  it("reports no failed files, because every failure belongs to a test", () => {
    expect(report.failedFiles).toEqual([]);
  });

  it("copies no failure output into the result (ADR-0002)", () => {
    const text = JSON.stringify(report);
    expect(text).not.toContain("Object.is equality");
    expect(text).not.toContain("unexpected currency");
    expect(text).not.toContain("exceeded");
  });

  // Pins the whole path from report to ID: if the adapter changes how it builds identities,
  // every stored history for Playwright JSON is orphaned. Computed with node:crypto.
  it("gives the test that flakes only on mobile a stable ID", () => {
    expect(testIdOf(testAt(report, ["mobile", "receipt"], "fits a narrow screen").identity)).toBe(
      "043fb38dbe6819f370072c8955fea237",
    );
  });
});

describe("parsePlaywrightJson on a run where a test file failed to load", () => {
  const report = reportOf(
    parsePlaywrightJson(readFixture("load-error.json"), { repoRoot: fixtureRoot }),
  );

  it("reports the file, even though no test ran", () => {
    expect(report).toEqual({
      tests: [],
      failedFiles: ["fixtures/sources/playwright-load-error/broken.spec.ts"],
    });
  });

  it("copies no failure output into the result (ADR-0002)", () => {
    expect(JSON.stringify(report)).not.toContain("config service");
  });
});

// Minimal reports in the shape Playwright writes. Field names and values follow the fixture and
// the `JSONReport` types of Playwright 1.65.2.
const aResult = (fields: Record<string, unknown> = {}) => ({
  status: "passed",
  duration: 5,
  retry: 0,
  ...fields,
});
const aTest = (results: unknown[], fields: Record<string, unknown> = {}) => ({
  projectName: "chromium",
  expectedStatus: "passed",
  status: "expected",
  results,
  ...fields,
});
const aSpec = (tests: unknown[], fields: Record<string, unknown> = {}) => ({
  title: "adds an item",
  file: "cart.spec.ts",
  tests,
  ...fields,
});
const aSuite = (specs: unknown[], fields: Record<string, unknown> = {}) => ({
  title: "cart.spec.ts",
  file: "cart.spec.ts",
  specs,
  ...fields,
});
const reportJson = (suites: unknown[], fields: Record<string, unknown> = {}) =>
  JSON.stringify({ config: { rootDir: "/repo/e2e" }, suites, errors: [], ...fields });
const parse = (text: string) => parsePlaywrightJson(text, { repoRoot: "/repo" });
const oneTest = (test: unknown) => reportJson([aSuite([aSpec([test])])]);
const passedIn = (durationMs: number): Attempt => ({ outcome: "passed", durationMs });
const timedSkip = (): Attempt => ({ outcome: "skipped", durationMs: 0 });

describe("parsePlaywrightJson attempts", () => {
  it.each<[string, string, Record<string, unknown>[], Attempt[]]>([
    ["a pass", "passed", [{}], [{ outcome: "passed", durationMs: 5 }]],
    ["a failure", "passed", [{ status: "failed" }], [{ outcome: "failed", durationMs: 5 }]],
    ["a timeout", "passed", [{ status: "timedOut" }], [{ outcome: "errored", durationMs: 5 }]],
    ["a skip", "skipped", [{ status: "skipped", duration: 0 }], [timedSkip()]],
    [
      // test.describe.serial skips the rest of a group after a failure; expectedStatus stays.
      "a test that didn't run after an earlier failure",
      "passed",
      [{ status: "skipped", duration: 0 }],
      [timedSkip()],
    ],
    ["an expected failure (test.fail)", "failed", [{ status: "failed" }], [passedIn(5)]],
    [
      "an expected failure that passed",
      "failed",
      [{ status: "passed" }],
      [{ outcome: "failed", durationMs: 5 }],
    ],
    [
      "an expected failure that timed out",
      "failed",
      [{ status: "timedOut" }],
      [{ outcome: "errored", durationMs: 5 }],
    ],
    ["an expected timeout", "timedOut", [{ status: "timedOut" }], [passedIn(5)]],
    [
      "a retry flake",
      "passed",
      [{ status: "failed", duration: 30 }, { retry: 1 }],
      [{ outcome: "failed", durationMs: 30 }, passedIn(5)],
    ],
    // Playwright doesn't count interrupted attempts: the run was stopped, not the test failed.
    [
      "an attempt interrupted after a failure",
      "passed",
      [{ status: "failed" }, { status: "interrupted", retry: 1 }],
      [{ outcome: "failed", durationMs: 5 }],
    ],
    ["an interrupted test", "passed", [{ status: "interrupted" }], [{ outcome: "skipped" }]],
    ["an attempt without a status", "passed", [{ status: undefined }], [{ outcome: "skipped" }]],
    ["a test that never ran", "passed", [], [{ outcome: "skipped" }]],
    ["a fractional duration", "passed", [{ duration: 12.5 }], [passedIn(12.5)]],
  ])("%s", (_label, expectedStatus, results, expected) => {
    const test = aTest(results.map(aResult), { expectedStatus });
    expect(reportOf(parse(oneTest(test))).tests[0]?.attempts).toEqual(expected);
  });
});

describe("parsePlaywrightJson identities", () => {
  const identities = (text: string) => reportOf(parse(text)).tests.map((test) => test.identity);

  it("puts the project first in the suite path, and leaves out the default unnamed project", () => {
    const spec = aSpec([aTest([aResult()]), aTest([aResult()], { projectName: "" })]);
    expect(
      identities(reportJson([aSuite([], { suites: [aSuite([spec], { title: "cart" })] })])),
    ).toEqual([
      {
        framework: "playwright",
        file: "e2e/cart.spec.ts",
        suite: ["chromium", "cart"],
        name: "adds an item",
      },
      { framework: "playwright", file: "e2e/cart.spec.ts", suite: ["cart"], name: "adds an item" },
    ]);
  });

  it("lists a suite's own tests before its nested suites', as the report does", () => {
    const spec = (title: string) => aSpec([aTest([aResult()])], { title });
    const nested = aSuite([spec("c")], {
      title: "outer",
      suites: [aSuite([spec("d")], { title: "inner" })],
    });
    const text = reportJson([aSuite([spec("a"), spec("b")], { suites: [nested] })]);
    expect(identities(text).map(({ suite, name }) => [...suite, name])).toEqual([
      ["chromium", "a"],
      ["chromium", "b"],
      ["chromium", "outer", "c"],
      ["chromium", "outer", "inner", "d"],
    ]);
  });

  it("gives each project its own result and merges a project's repeats in report order", () => {
    const spec = aSpec([
      aTest([aResult({ status: "failed" })]),
      aTest([aResult()], { projectName: "firefox" }),
      aTest([aResult({ duration: 7 })]),
    ]);
    const { tests } = reportOf(parse(reportJson([aSuite([spec])])));
    expect(tests.map((test) => [test.identity.suite, test.attempts])).toEqual([
      [
        ["chromium"],
        [
          { outcome: "failed", durationMs: 5 },
          { outcome: "passed", durationMs: 7 },
        ],
      ],
      [["firefox"], [{ outcome: "passed", durationMs: 5 }]],
    ]);
  });

  it.each<[string, string, string, string]>([
    ["a file under rootDir", "/repo/e2e", "cart.spec.ts", "e2e/cart.spec.ts"],
    ["a file in a subdirectory", "/repo/e2e", "shop/cart.spec.ts", "e2e/shop/cart.spec.ts"],
    // A project's testDir can sit beside the config's rootDir.
    ["a file beside rootDir", "/repo/e2e", "../tests/cart.spec.ts", "tests/cart.spec.ts"],
    ["a rootDir that is the repository", "/repo", "cart.spec.ts", "cart.spec.ts"],
    ["a Windows rootDir", "C:/work/repo/e2e", "cart.spec.ts", "e2e/cart.spec.ts"],
  ])("resolves %s against the repository root", (_label, rootDir, file, expected) => {
    const text = reportJson([aSuite([aSpec([aTest([aResult()])], { file })])], {
      config: { rootDir },
    });
    const repoRoot = rootDir.startsWith("C:") ? "C:\\work\\repo" : "/repo";
    const [test] = reportOf(parsePlaywrightJson(text, { repoRoot })).tests;
    expect(test?.identity.file).toBe(expected);
  });

  it("keeps a spec with no tests out of the result", () => {
    expect(reportOf(parse(reportJson([aSuite([aSpec([])])]))).tests).toEqual([]);
  });
});

describe("parsePlaywrightJson failed files", () => {
  const failedFiles = (errors: unknown[]) =>
    reportOf(parse(reportJson([], { errors }))).failedFiles;
  const at = (file: string) => ({ message: "Error: boom", location: { file, line: 1, column: 1 } });

  it.each<[string, unknown[], string[]]>([
    ["no errors", [], []],
    ["a file that failed to load", [at("/repo/e2e/cart.spec.ts")], ["e2e/cart.spec.ts"]],
    ["a Windows path", [at("\\repo\\e2e\\cart.spec.ts")], ["e2e/cart.spec.ts"]],
    [
      "two errors in one file, and one in another",
      [at("/repo/b.spec.ts"), at("/repo/a.spec.ts"), at("/repo/b.spec.ts")],
      ["b.spec.ts", "a.spec.ts"],
    ],
    // Nothing to attribute: the run still fails in CI, but no file can be blamed.
    ["an error without a location", [{ message: "Error: No tests found" }], []],
    ["an error outside the repository", [at("/usr/lib/node_modules/x/index.js")], []],
    // Playwright writes absolute paths here; a relative one can't be placed.
    ["a relative path", [at("cart.spec.ts")], []],
  ])("%s", (_label, errors, expected) => {
    expect(failedFiles(errors)).toEqual(expected);
  });

  it("keeps the tests that did run alongside the failed files", () => {
    const text = reportJson([aSuite([aSpec([aTest([aResult()])])])], {
      errors: [at("/repo/global-teardown.ts")],
    });
    const report = reportOf(parse(text));
    expect(report.tests).toHaveLength(1);
    expect(report.failedFiles).toEqual(["global-teardown.ts"]);
  });
});

describe("parsePlaywrightJson rejects input it can't trust", () => {
  const statuses = 'one of "passed", "failed", "timedOut", "skipped", "interrupted"';
  const test = "$.suites[0].specs[0].tests[0]";

  it.each<[string, string, ParseError]>([
    ["an object", "[]", { kind: "shape", path: "$", expected: "an object" }],
    ["null", "null", { kind: "shape", path: "$", expected: "an object" }],
    [
      "no config",
      JSON.stringify({ suites: [], errors: [] }),
      { kind: "shape", path: "$.config", expected: "an object" },
    ],
    [
      "a config without rootDir",
      reportJson([], { config: {} }),
      { kind: "shape", path: "$.config.rootDir", expected: "a string" },
    ],
    [
      "no suites",
      JSON.stringify({ config: { rootDir: "/repo" }, errors: [] }),
      { kind: "shape", path: "$.suites", expected: "an array" },
    ],
    [
      "a suite that is not an object",
      reportJson([1]),
      { kind: "shape", path: "$.suites[0]", expected: "an object" },
    ],
    [
      "a suite without specs",
      reportJson([aSuite([], { specs: undefined })]),
      { kind: "shape", path: "$.suites[0].specs", expected: "an array" },
    ],
    [
      "nested suites that are not an array",
      reportJson([aSuite([], { suites: {} })]),
      { kind: "shape", path: "$.suites[0].suites", expected: "an array" },
    ],
    [
      "a nested suite without a title",
      reportJson([aSuite([], { suites: [aSuite([], { title: 3 })] })]),
      { kind: "shape", path: "$.suites[0].suites[0].title", expected: "a string" },
    ],
    [
      "a spec without a title",
      reportJson([aSuite([aSpec([], { title: null })])]),
      { kind: "shape", path: "$.suites[0].specs[0].title", expected: "a string" },
    ],
    [
      "a spec without a file",
      reportJson([aSuite([aSpec([], { file: undefined })])]),
      { kind: "shape", path: "$.suites[0].specs[0].file", expected: "a string" },
    ],
    [
      "a spec without tests",
      reportJson([aSuite([aSpec([], { tests: undefined })])]),
      { kind: "shape", path: "$.suites[0].specs[0].tests", expected: "an array" },
    ],
    [
      "a test without a project name",
      oneTest(aTest([], { projectName: undefined })),
      { kind: "shape", path: `${test}.projectName`, expected: "a string" },
    ],
    [
      "an unknown expected status",
      oneTest(aTest([], { expectedStatus: "flaky" })),
      { kind: "shape", path: `${test}.expectedStatus`, expected: statuses },
    ],
    [
      "a test without results",
      oneTest(aTest([], { results: undefined })),
      { kind: "shape", path: `${test}.results`, expected: "an array" },
    ],
    [
      "a result that is not an object",
      oneTest(aTest(["passed"])),
      { kind: "shape", path: `${test}.results[0]`, expected: "an object" },
    ],
    [
      "an unknown result status",
      oneTest(aTest([aResult({ status: "flaky" })])),
      { kind: "shape", path: `${test}.results[0].status`, expected: statuses },
    ],
    [
      "a duration that is a string",
      oneTest(aTest([aResult({ duration: "5" })])),
      { kind: "shape", path: `${test}.results[0].duration`, expected: "a non-negative number" },
    ],
    [
      "a negative duration",
      oneTest(aTest([aResult({ duration: -1 })])),
      { kind: "shape", path: `${test}.results[0].duration`, expected: "a non-negative number" },
    ],
    [
      "no errors",
      JSON.stringify({ config: { rootDir: "/repo" }, suites: [] }),
      { kind: "shape", path: "$.errors", expected: "an array" },
    ],
    [
      "an error that is not an object",
      reportJson([], { errors: ["boom"] }),
      { kind: "shape", path: "$.errors[0]", expected: "an object" },
    ],
    [
      "an error location that is not an object",
      reportJson([], { errors: [{ location: "a.spec.ts:1" }] }),
      { kind: "shape", path: "$.errors[0].location", expected: "an object" },
    ],
    [
      "an error location without a file",
      reportJson([], { errors: [{ location: { line: 1 } }] }),
      { kind: "shape", path: "$.errors[0].location.file", expected: "a string" },
    ],
    [
      "a test file outside the repository",
      reportJson([aSuite([aSpec([aTest([aResult()])], { file: "../../elsewhere/a.spec.ts" })])]),
      { kind: "outside-repo", file: "/elsewhere/a.spec.ts" },
    ],
  ])("rejects %s", (_label, text, expected) => {
    expect(errorOf(parse(text))).toEqual(expected);
  });

  it.each([
    ["text that is not JSON", "not json"],
    ["an empty file", ""],
    ["a truncated report", oneTest(aTest([aResult()])).slice(0, 40)],
  ])("rejects %s as a syntax error", (_label, text) => {
    expect(errorOf(parse(text))).toMatchObject({ kind: "syntax", message: expect.any(String) });
  });

  it("leaves Object.prototype alone when the report has a __proto__ key", () => {
    const hostile = reportJson([]).replace('"errors"', '"__proto__":{"polluted":true},"errors"');
    expect(reportOf(parse(hostile))).toEqual({ tests: [], failedFiles: [] });
    expect(Object.prototype).not.toHaveProperty("polluted");
  });

  it("throws on a programming error instead of reporting it as a bad report", () => {
    const options = { repoRoot: 42 as unknown as string };
    expect(() => parsePlaywrightJson(oneTest(aTest([aResult()])), options)).toThrow(TypeError);
  });
});
