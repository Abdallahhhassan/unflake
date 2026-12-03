import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Attempt, ParseError, ParseResult, TestCaseResult, TestReport } from "../src/index.js";
import {
  outcomeOf,
  parseJunitXml,
  parseVitestJson,
  parseVitestJunit,
  summarize,
  testIdOf,
} from "../src/index.js";

const read = (name: string) =>
  readFileSync(new URL(`../../../fixtures/reports/vitest/${name}`, import.meta.url), "utf8");
const junitFixture = read("basic.junit.xml");
const jsonFixture = read("basic.json");
/** The fixture generator replaces the repository path with this placeholder. */
const fixtureRoot = "<repo>";
/** The generator runs Vitest with this directory as its root. */
const fixtureVitestRoot = "<repo>/fixtures/sources/vitest-basic";

function reportOf(result: ParseResult): TestReport {
  if (!result.ok) throw new Error(`Expected a report, got ${JSON.stringify(result.error)}`);
  return result.report;
}

function errorOf(result: ParseResult): ParseError {
  if (result.ok) throw new Error("Expected a parse error, got a report");
  return result.error;
}

function only(report: TestReport): TestCaseResult {
  const [test, ...rest] = report.tests;
  if (test === undefined || rest.length > 0) throw new Error("Expected exactly one test");
  return test;
}

/** A one-testcase report; `attributes` and `body` are inserted as written. */
const testcase = (attributes: string, body = "") =>
  `<testsuites><testsuite name="s"><testcase ${attributes}>${body}</testcase></testsuite></testsuites>`;

const generic = (text: string) => parseJunitXml(text, { repoRoot: "/repo" });

describe("parseJunitXml on the Vitest 5.1.2 fixture", () => {
  const report = reportOf(parseJunitXml(junitFixture, { repoRoot: fixtureRoot }));

  it("reads each testcase's classname as its suite and keeps the name whole", () => {
    expect(report.tests.map((test) => test.identity)).toEqual(
      [
        "checkout > applies a percentage coupon",
        "checkout > rejects an expired coupon",
        "checkout > supports gift cards",
        "checkout > charges the card under load",
        "tax > currencies > rounds half-even for JPY",
        "payments > settles after two timeouts",
        "payments > reconciles the ledger",
        "payments > refunds to an expired card",
      ].map((name) => ({ framework: "junit", suite: ["sample.test.ts"], name })),
    );
  });

  it("reads outcomes from the testcase's children", () => {
    expect(report.tests.map((test) => outcomeOf(test.attempts))).toEqual([
      "passed",
      "failed",
      "skipped",
      "passed",
      "failed",
      "passed",
      "passed",
      // Vitest writes one <failure> per error, three here; it's still one failed test.
      "failed",
    ]);
  });

  it("converts time from seconds to milliseconds", () => {
    const [coupon, , giftCards] = report.tests;
    expect(coupon?.attempts[0].durationMs).toBeGreaterThan(0);
    expect(giftCards?.attempts).toEqual([{ outcome: "skipped", durationMs: 0 }]);
  });

  it("reports no failed files: JUnit has no such element", () => {
    expect(report.failedFiles).toEqual([]);
  });

  it("copies no failure output into the result (ADR-0002)", () => {
    const text = JSON.stringify(report);
    expect(text).not.toContain("AssertionError");
    expect(text).not.toContain("Object.is equality");
    expect(text).not.toContain("unexpected currency");
  });
});

describe("parseJunitXml outcomes and durations", () => {
  it.each<[string, string, string, Attempt[]]>([
    ["no children", 'name="t"', "", [{ outcome: "passed" }]],
    [
      "only output and properties",
      'name="t"',
      "<system-out>hi</system-out><properties/>",
      [{ outcome: "passed" }],
    ],
    ["a failure", 'name="t"', '<failure message="m">trace</failure>', [{ outcome: "failed" }]],
    ["an error", 'name="t"', '<error type="E"/>', [{ outcome: "errored" }]],
    ["a skip", 'name="t"', "<skipped/>", [{ outcome: "skipped" }]],
    ["an error and a failure", 'name="t"', "<failure/><error/>", [{ outcome: "errored" }]],
    ["a failure and a skip", 'name="t"', "<skipped/><failure/>", [{ outcome: "failed" }]],
    ["time in seconds", 'name="t" time="1.5"', "", [{ outcome: "passed", durationMs: 1500 }]],
    [
      "sub-millisecond time",
      'name="t" time="0.00432"',
      "",
      [{ outcome: "passed", durationMs: 4.32 }],
    ],
    ["zero time", 'name="t" time="0"', "", [{ outcome: "passed", durationMs: 0 }]],
    ["an exponent", 'name="t" time="1e-3"', "", [{ outcome: "passed", durationMs: 1 }]],
    ["surrounding spaces", 'name="t" time=" 2 "', "", [{ outcome: "passed", durationMs: 2000 }]],
    // Durations aren't needed to classify a test, and dozens of tools write JUnit. A time
    // that isn't a plain non-negative number is dropped rather than failing the report.
    ["an empty time", 'name="t" time=""', "", [{ outcome: "passed" }]],
    ["a negative time", 'name="t" time="-1"', "", [{ outcome: "passed" }]],
    ["a grouped time", 'name="t" time="1,234.5"', "", [{ outcome: "passed" }]],
    ["a non-numeric time", 'name="t" time="fast"', "", [{ outcome: "passed" }]],
  ])("%s", (_label, attributes, body, expected) => {
    expect(only(reportOf(generic(testcase(attributes, body)))).attempts).toEqual(expected);
  });
});

describe("parseJunitXml identities", () => {
  it.each<[string, string, Record<string, unknown>]>([
    [
      "a classname as the suite",
      'name="t" classname="tests.test_cart.TestCart"',
      { suite: ["tests.test_cart.TestCart"] },
    ],
    ["no classname", 'name="t"', { suite: [] }],
    ["an empty classname", 'name="t" classname=""', { suite: [] }],
    [
      "a relative file, taken as relative to the repository",
      'name="t" file="tests/test_cart.py"',
      { suite: [], file: "tests/test_cart.py" },
    ],
    [
      "an absolute file inside the repository",
      'name="t" file="/repo/src/cart_test.go"',
      { suite: [], file: "src/cart_test.go" },
    ],
    ["an empty file", 'name="t" file=""', { suite: [] }],
  ])("%s", (_label, attributes, expected) => {
    expect(only(reportOf(generic(testcase(attributes)))).identity).toEqual({
      framework: "junit",
      name: "t",
      ...expected,
    });
  });

  it("resolves a Windows path against a Windows repository root", () => {
    const result = parseJunitXml(testcase('name="t" file="C:\\work\\repo\\src\\a.test.ts"'), {
      repoRoot: "c:\\work\\repo",
    });
    expect(only(reportOf(result)).identity.file).toBe("src/a.test.ts");
  });

  it("names the framework when the caller knows it", () => {
    const result = parseJunitXml(testcase('name="t"'), { repoRoot: "/repo", framework: "pytest" });
    expect(only(reportOf(result)).identity.framework).toBe("pytest");
  });
});

describe("parseJunitXml structure", () => {
  it("accepts a single <testsuite> as the root", () => {
    const report = reportOf(generic('<testsuite name="s"><testcase name="a"/></testsuite>'));
    expect(report.tests.map((test) => test.identity.name)).toEqual(["a"]);
  });

  it("finds testcases in nested suites and directly under <testsuites>, in document order", () => {
    const xml = `<testsuites>
      <testcase name="1"/>
      <testsuite name="outer">
        <properties><property name="p" value="v"/></properties>
        <testcase name="2"/>
        <testsuite name="inner"><testcase name="3"/></testsuite>
        <testcase name="4"/>
        <system-out>noise</system-out>
      </testsuite>
      <testsuite name="other"><testcase name="5"/></testsuite>
    </testsuites>`;
    expect(reportOf(generic(xml)).tests.map((test) => test.identity.name)).toEqual([
      "1",
      "2",
      "3",
      "4",
      "5",
    ]);
  });

  it("ignores testcases outside a suite element's direct children", () => {
    const xml = '<testsuites><other><testcase name="hidden"/></other></testsuites>';
    expect(reportOf(generic(xml)).tests).toEqual([]);
  });

  it("accepts an empty report", () => {
    expect(reportOf(generic("<testsuites/>"))).toEqual({ tests: [], failedFiles: [] });
  });
});

describe("parseJunitXml rejects input it can't trust", () => {
  it.each<[string, string, ParseError]>([
    [
      "a root that isn't a test report",
      "<html><body/></html>",
      { kind: "shape", path: "/html", expected: "a <testsuites> or <testsuite> root element" },
    ],
    [
      "a testcase without a name",
      '<testsuites><testsuite><testcase name="a"/><testcase classname="c"/></testsuite></testsuites>',
      {
        kind: "shape",
        path: "/testsuites/testsuite[1]/testcase[2]/@name",
        expected: "an attribute",
      },
    ],
    [
      "a nameless testcase in a nested suite",
      "<testsuite><testsuite/><testsuite><testcase/></testsuite></testsuite>",
      {
        kind: "shape",
        path: "/testsuite/testsuite[2]/testcase[1]/@name",
        expected: "an attribute",
      },
    ],
    [
      "an absolute file outside the repository",
      testcase('name="t" file="/elsewhere/a.test.ts"'),
      { kind: "outside-repo", file: "/elsewhere/a.test.ts" },
    ],
    ["a DOCTYPE", "<!DOCTYPE testsuites><testsuites/>", { kind: "doctype" }],
  ])("rejects %s", (_label, text, expected) => {
    expect(errorOf(generic(text))).toEqual(expected);
  });

  it("rejects a truncated report as a syntax error with a position", () => {
    expect(errorOf(generic(junitFixture.slice(0, 300)))).toMatchObject({
      kind: "syntax",
      line: expect.any(Number),
      column: expect.any(Number),
    });
  });
});

describe("parseVitestJunit on the Vitest 5.1.2 fixture", () => {
  const options = { repoRoot: fixtureRoot, vitestRoot: fixtureVitestRoot };
  const report = reportOf(parseVitestJunit(junitFixture, options));

  it("splits the suite path out of the name and resolves the file from Vitest's root", () => {
    const identity = (suite: string[], name: string) => ({
      framework: "vitest",
      file: "fixtures/sources/vitest-basic/sample.test.ts",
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

  it("gives every test the same ID as Vitest's JSON report does", () => {
    const json = reportOf(parseVitestJson(jsonFixture, { repoRoot: fixtureRoot }));
    const ids = (tests: readonly TestCaseResult[]) => tests.map((test) => testIdOf(test.identity));
    expect(ids(report.tests)).toEqual(ids(json.tests));
  });

  // The fixtures README documents this: JUnit records only the final attempt.
  it("can't see the retry flakes, which JUnit records as plain passes", () => {
    expect(summarize(report.tests)).toEqual({
      total: 8,
      passed: 4,
      failed: 3,
      skipped: 1,
      flaky: 0,
    });
  });
});

describe("parseVitestJunit", () => {
  const vitest = (text: string, options: Partial<Parameters<typeof parseVitestJunit>[1]> = {}) =>
    parseVitestJunit(text, { repoRoot: "/repo", ...options });

  it.each<[string, string, Record<string, unknown>, Record<string, unknown>]>([
    [
      "Vitest's root defaults to the repository root",
      'classname="src/cart.test.ts" name="cart &gt; adds"',
      {},
      { file: "src/cart.test.ts", suite: ["cart"], name: "adds" },
    ],
    [
      "a test outside any describe block",
      'classname="cart.test.ts" name="adds"',
      {},
      { file: "cart.test.ts", suite: [], name: "adds" },
    ],
    [
      "a Vitest root below the repository root",
      'classname="cart.test.ts" name="adds"',
      { vitestRoot: "/repo/packages/shop/" },
      { file: "packages/shop/cart.test.ts", suite: [], name: "adds" },
    ],
    [
      "the file attribute wins over a templated classname",
      'classname="Cart Suite" file="src/cart.test.ts" name="adds"',
      {},
      { file: "src/cart.test.ts", suite: [], name: "adds" },
    ],
    [
      "a custom ancestorSeparator",
      'classname="cart.test.ts" name="cart / totals / adds"',
      { ancestorSeparator: " / " },
      { file: "cart.test.ts", suite: ["cart", "totals"], name: "adds" },
    ],
    [
      // A title containing the separator can't be told apart from a suite boundary. The
      // fixtures README notes this; the JSON report has no such ambiguity.
      "a title that contains the separator",
      'classname="cart.test.ts" name="cart &gt; a &gt; b"',
      {},
      { file: "cart.test.ts", suite: ["cart", "a"], name: "b" },
    ],
    [
      // Vitest reports a failing beforeAll/afterAll as a testcase named after its suite.
      "a suite whose hook failed",
      'classname="cart.test.ts" name="cart"',
      {},
      { file: "cart.test.ts", suite: [], name: "cart" },
    ],
    [
      "no classname or file attribute",
      'name="cart &gt; adds"',
      {},
      { suite: ["cart"], name: "adds" },
    ],
  ])("%s", (_label, attributes, options, expected) => {
    expect(only(reportOf(vitest(testcase(attributes), options))).identity).toEqual({
      framework: "vitest",
      ...expected,
    });
  });

  it("keeps an unhandled error's title and drops its message, which is failure output", () => {
    const xml = `<testsuites><testsuite name="vitest unhandled errors">
      <testcase classname="vitest unhandled errors" name="Unhandled Rejection: token=s3cr3t: refused" time="0">
        <error message="token=s3cr3t: refused" type="Unhandled Rejection">trace</error>
      </testcase>
      <testcase classname="vitest unhandled errors" file="src/cart.test.ts" name="TypeError">
        <error type="TypeError"/>
      </testcase>
    </testsuite></testsuites>`;
    const report = reportOf(vitest(xml));
    expect(report.tests).toEqual([
      {
        identity: {
          framework: "vitest",
          suite: ["vitest unhandled errors"],
          name: "Unhandled Rejection",
        },
        attempts: [{ outcome: "errored", durationMs: 0 }],
      },
      {
        identity: {
          framework: "vitest",
          file: "src/cart.test.ts",
          suite: ["vitest unhandled errors"],
          name: "TypeError",
        },
        attempts: [{ outcome: "errored" }],
      },
    ]);
    expect(JSON.stringify(report)).not.toContain("s3cr3t");
  });

  it("rejects a test file outside the repository", () => {
    const result = vitest(testcase('classname="a.test.ts" name="t"'), { vitestRoot: "/elsewhere" });
    expect(errorOf(result)).toEqual({ kind: "outside-repo", file: "/elsewhere/a.test.ts" });
  });

  // CodeQL js/polynomial-redos: a regex that trimmed trailing slashes off vitestRoot took
  // quadratic time on a long run of slashes.
  it("handles a Vitest root with a long run of slashes in linear time", () => {
    const vitestRoot = `/${"/".repeat(50_000)}x`;
    const start = performance.now();
    expect(
      errorOf(vitest(testcase('classname="a.test.ts" name="t"'), { vitestRoot })),
    ).toMatchObject({
      kind: "outside-repo",
    });
    expect(performance.now() - start).toBeLessThan(500);
  });

  it("resolves an absolute file attribute against the repository root", () => {
    const result = vitest(testcase('classname="x" file="/repo/src/a.test.ts" name="t"'));
    expect(only(reportOf(result)).identity.file).toBe("src/a.test.ts");
  });
});
