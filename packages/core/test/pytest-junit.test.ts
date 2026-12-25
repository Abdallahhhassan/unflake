import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Attempt, TestReport } from "../src/index.js";
import { outcomeOf, parsePytestJunit, summarize, testIdOf } from "../src/index.js";

const repoRoot = "/repo";

const fixture = (path: string) =>
  readFileSync(new URL(`../../../fixtures/reports/pytest/${path}`, import.meta.url), "utf8");

function pytest(xml: string): TestReport {
  const result = parsePytestJunit(xml, { repoRoot });
  if (!result.ok) throw new Error(`expected a report, got ${JSON.stringify(result.error)}`);
  return result.report;
}

const suite = (...testcases: string[]) =>
  `<testsuites name="pytest tests"><testsuite name="pytest">${testcases.join("")}</testsuite></testsuites>`;

const testcase = (children = "", attributes = 'classname="tests.test_a" name="test_x"') =>
  `<testcase ${attributes}>${children}</testcase>`;

const FAILURE = '<failure message="assert 0">trace</failure>';
const TEARDOWN =
  '<error message="failed on teardown with &quot;RuntimeError: x&quot;">trace</error>';
const SKIPPED = '<skipped type="pytest.skip" message="not now">where</skipped>';

const outcomes = (attempts: readonly Attempt[]) => attempts.map(({ outcome }) => outcome);

describe("the basic fixture (pytest 9.2.0, pytest-rerunfailures 16.7)", () => {
  const { tests, failedFiles } = pytest(fixture("basic.junit.xml"));

  it.each([
    ["test_applies_a_percentage_coupon", ["passed"]],
    ["test_rejects_an_expired_coupon", ["failed"]],
    ["test_applies_a_gift_card", ["skipped"]],
    ["test_reads_the_cart", ["failed"]],
    // An expected failure is reported as skipped, and an unexpected pass, if strict, as a failure.
    ["test_rounds_half_even", ["skipped"]],
    ["test_unexpectedly_passes", ["failed"]],
    ["test_formats[EUR]", ["passed"]],
    ["test_formats[JPY]", ["failed"]],
    ["test_formats[a::b.c[d]]", ["passed"]],
    ["test_charges_the_card", ["passed"]],
    ["test_refunds_the_card", ["failed"]],
    ["test_from_unittest", ["passed"]],
    ["test_with_broken_setup", ["errored"]],
    ["test_passes_then_breaks_in_teardown", ["errored"]],
    // One attempt, though pytest writes two testcases.
    ["test_fails_then_breaks_in_teardown", ["failed"]],
    ["test_flakes_once", ["failed", "passed"]],
    ["test_flakes_twice", ["failed", "failed", "passed"]],
    ["test_fails_every_attempt", ["failed", "failed", "failed"]],
    ["test_flakes_in_teardown", ["failed", "passed"]],
    ["test_with_subtests", ["failed"]],
  ])("%s: %j", (name, expected) => {
    const found = tests.filter((test) => test.identity.name === name);
    expect(found.map((test) => outcomes(test.attempts))).toEqual([expected]);
  });

  it("agrees with pytest's own totals", () => {
    // pytest says "9 failed, 10 passed, 1 skipped, 1 xfailed, 3 errors, 6 rerun". Of the 10 passed,
    // 3 were rerun, and one more passed before its teardown failed (an error). One of the 9 failed
    // is the failed subtest, counted besides its test. Another test both failed and errored.
    expect(summarize(tests)).toEqual({ total: 20, passed: 5, failed: 10, skipped: 2, flaky: 3 });
    expect(failedFiles).toEqual([]);
  });

  it("identifies a test by its module and classes", () => {
    const identity = tests.find((test) => test.identity.name === "test_refunds_the_card")?.identity;
    expect(identity).toEqual({
      framework: "pytest",
      suite: ["tests.test_checkout.TestPayments.TestRefunds"],
      name: "test_refunds_the_card",
    });
  });
});

describe("the load-error fixture", () => {
  it("reports the file pytest couldn't import, and no test", () => {
    expect(pytest(fixture("load-error.junit.xml"))).toEqual({
      tests: [],
      failedFiles: ["tests/test_broken.py"],
    });
  });
});

describe("several testcases for one test", () => {
  it.each<[string, string[], Attempt["outcome"][]]>([
    ["failed, then skipped", ["", SKIPPED], ["failed", "skipped"]],
    ["failed, then failed in teardown only", ["", TEARDOWN], ["failed", "errored"]],
    [
      "failed, then failed in both the test and its teardown",
      ["", FAILURE, TEARDOWN],
      ["failed", "failed"],
    ],
    [
      "output captured with junit_logging",
      ["<system-out>x</system-out>", ""],
      ["failed", "passed"],
    ],
    ["an explicit failure, then a pass", [FAILURE, ""], ["failed", "passed"]],
    ["two teardown errors", [TEARDOWN, TEARDOWN], ["errored", "errored"]],
  ])("%s", (_label, children, expected) => {
    const { tests } = pytest(suite(...children.map((child) => testcase(child))));
    expect(tests.map((test) => outcomes(test.attempts))).toEqual([expected]);
  });

  it("keeps a test's attempts together when pytest-xdist interleaves tests", () => {
    const other = 'classname="tests.test_a" name="test_y"';
    const { tests } = pytest(suite(testcase(), testcase("", other), testcase(FAILURE)));
    expect(tests.map(({ identity, attempts }) => [identity.name, outcomes(attempts)])).toEqual([
      ["test_x", ["failed", "failed"]],
      ["test_y", ["passed"]],
    ]);
  });

  it("doesn't take the same name in another class for a rerun", () => {
    const { tests } = pytest(
      suite(
        testcase("", 'classname="tests.test_a.TestOne" name="test_x"'),
        testcase("", 'classname="tests.test_a.TestTwo" name="test_x"'),
      ),
    );
    expect(tests.map((test) => outcomeOf(test.attempts))).toEqual(["passed", "passed"]);
  });

  it("doesn't take the same test in another suite, from a merged report, for a rerun", () => {
    const run = `<testsuite name="pytest">${testcase()}</testsuite>`;
    const { tests } = pytest(`<testsuites>${run}${run}</testsuites>`);
    expect(tests.map((test) => outcomeOf(test.attempts))).toEqual(["passed", "passed"]);
  });

  it("times each attempt, and adds a teardown to its own", () => {
    const at = (time: string) => `classname="a" name="test_x" time="${time}"`;
    const { tests } = pytest(
      suite(
        testcase("", at("0.100")),
        testcase(FAILURE, at("0.200")),
        testcase(TEARDOWN, at("0.103")),
      ),
    );
    expect(tests[0]?.attempts).toEqual([
      { outcome: "failed", durationMs: 100 },
      { outcome: "failed", durationMs: 303 },
    ]);
  });

  it("leaves out a duration that covers only part of an attempt", () => {
    const { tests } = pytest(
      suite(
        testcase(FAILURE, 'classname="tests.test_a" name="test_x" time="1"'),
        testcase(TEARDOWN),
      ),
    );
    expect(tests[0]?.attempts).toEqual([{ outcome: "failed" }]);
  });
});

describe("identity", () => {
  it("doesn't depend on junit_family", () => {
    const xunit2 = pytest(suite(testcase())).tests[0]?.identity;
    const xunit1 = pytest(
      suite(
        testcase("", 'classname="tests.test_a" name="test_x" file="tests\\test_a.py" line="3"'),
      ),
    ).tests[0]?.identity;
    if (xunit1 === undefined || xunit2 === undefined) throw new Error("expected both tests");
    expect(testIdOf(xunit1)).toBe(testIdOf(xunit2));
  });

  it("has no suite without a classname", () => {
    const { tests } = pytest(suite(testcase("", 'name="test_x"')));
    expect(tests[0]?.identity).toEqual({ framework: "pytest", suite: [], name: "test_x" });
  });
});

describe("files that can't be collected", () => {
  const collection = '<error message="collection failure">trace</error>';

  it.each([
    ["the module's name", 'classname="" name="tests.unit.test_a"', "tests/unit/test_a.py"],
    ["a --junit-prefix", 'classname="backend" name="tests.test_a"', "tests/test_a.py"],
    [
      "the file attribute of xunit1",
      'classname="" name="v1.2.test_a" file="v1.2\\test_a.py"',
      "v1.2/test_a.py",
    ],
    ["an absolute file", 'classname="" name="test_a" file="/repo/x/test_a.py"', "x/test_a.py"],
  ])("finds the file from %s", (_label, attributes, expected) => {
    expect(pytest(suite(testcase(collection, attributes)))).toEqual({
      tests: [],
      failedFiles: [expected],
    });
  });

  it("rejects a file outside the repository", () => {
    const xml = suite(testcase(collection, 'classname="" name="t" file="/elsewhere/t.py"'));
    expect(parsePytestJunit(xml, { repoRoot })).toEqual({
      ok: false,
      error: { kind: "outside-repo", file: "/elsewhere/t.py" },
    });
  });

  it("keeps a module that was skipped as a skipped test", () => {
    const skipped = '<skipped message="collection skipped">importorskip</skipped>';
    const report = pytest(suite(testcase(skipped, 'classname="" name="tests.test_a"')));
    expect(report.failedFiles).toEqual([]);
    expect(summarize(report.tests)).toMatchObject({ total: 1, skipped: 1 });
  });
});

describe("text that isn't a report", () => {
  it.each([
    ["truncated XML", "<testsuites><testsuite", "syntax"],
    ["another document", "<html/>", "shape"],
    ["a testcase without a name", suite("<testcase/>"), "shape"],
  ])("rejects %s", (_label, xml, kind) => {
    expect(parsePytestJunit(xml, { repoRoot })).toMatchObject({ ok: false, error: { kind } });
  });
});
