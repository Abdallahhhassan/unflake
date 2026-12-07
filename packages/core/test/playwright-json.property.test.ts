import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Attempt, TestOutcome } from "../src/index.js";
import { outcomeOf, parsePlaywrightJson } from "../src/index.js";

const repoRoot = "/repo";
const rootDir = "/repo/e2e";

const statusArb = fc.constantFrom("passed", "failed", "timedOut", "skipped", "interrupted");
type Status = typeof statusArb extends fc.Arbitrary<infer T> ? T : never;

const resultArb = fc.record({
  status: statusArb,
  duration: fc.double({ min: 0, max: 1e6, noNaN: true }),
});
// `skipped` is left out of expected statuses here: see the outcome property below.
const testArb = fc.record({
  projectName: fc.constantFrom("", "chromium", "firefox"),
  expectedStatus: fc.constantFrom("passed", "failed", "timedOut", "interrupted"),
  results: fc.array(resultArb, { maxLength: 4 }),
});
type TestCase = typeof testArb extends fc.Arbitrary<infer T> ? T : never;

const specArb = fc.record({
  title: fc.string({ maxLength: 8 }),
  file: fc
    .array(fc.stringMatching(/^[a-z][\w-]{0,8}$/), { minLength: 1, maxLength: 3 })
    .map((segments) => `${segments.join("/")}.spec.ts`),
  tests: fc.array(testArb, { maxLength: 4 }),
});
type SpecCase = typeof specArb extends fc.Arbitrary<infer T> ? T : never;

interface SuiteCase {
  readonly title: string;
  readonly specs: readonly SpecCase[];
  readonly suites: readonly SuiteCase[];
}

/** A suite holding specs and up to `depth` levels of nested suites. */
const suiteOf = (depth: number): fc.Arbitrary<SuiteCase> =>
  fc.record({
    title: fc.string({ maxLength: 8 }),
    specs: fc.array(specArb, { maxLength: 3 }),
    suites: depth === 0 ? fc.constant([]) : fc.array(suiteOf(depth - 1), { maxLength: 2 }),
  });

const reportArb = fc.array(suiteOf(2), { maxLength: 3 });

const toJson = (suites: readonly SuiteCase[]) =>
  JSON.stringify({ config: { rootDir }, suites, errors: [] });

/** The attempt a result must become: Playwright's verdict on that one attempt. */
function expectedAttempt(status: Status, expected: string, durationMs: number): Attempt[] {
  if (status === "interrupted") return [];
  if (status === "skipped") return [{ outcome: "skipped", durationMs }];
  if (status === expected) return [{ outcome: "passed", durationMs }];
  return [{ outcome: status === "timedOut" ? "errored" : "failed", durationMs }];
}

/** Every test the report must give, in order: specs before nested suites, one per project. */
function expectedTests(suites: readonly SuiteCase[]) {
  const tests: unknown[] = [];
  const visit = (suite: SuiteCase, describes: readonly string[]) => {
    for (const spec of suite.specs) {
      const byProject = new Map<string, Attempt[]>();
      for (const { projectName, expectedStatus, results } of spec.tests) {
        const attempts = results.flatMap(({ status, duration }) =>
          expectedAttempt(status, expectedStatus, duration),
        );
        byProject.set(projectName, [...(byProject.get(projectName) ?? []), ...attempts]);
      }
      for (const [project, attempts] of byProject) {
        tests.push({
          identity: {
            framework: "playwright",
            file: `e2e/${spec.file}`,
            suite: project === "" ? describes : [project, ...describes],
            name: spec.title,
          },
          attempts: attempts.length === 0 ? [{ outcome: "skipped" }] : attempts,
        });
      }
    }
    for (const child of suite.suites) visit(child, [...describes, child.title]);
  };
  for (const file of suites) visit(file, []);
  return tests;
}

/**
 * Playwright 1.65.2's own verdict on a test (`computeTestCaseOutcome`), applied to the
 * attempts of all its repeats, in Unflake's words.
 */
function playwrightVerdict(attempts: readonly { status: Status; expected: string }[]): TestOutcome {
  let skipped = 0;
  let asExpected = 0;
  let unexpected = 0;
  for (const { status, expected } of attempts) {
    if (status === "interrupted") continue;
    if (status === "skipped") {
      // A skip counts only when the test was expected to skip; otherwise it didn't run.
      if (expected === "skipped") skipped += 1;
    } else if (status === expected) asExpected += 1;
    else unexpected += 1;
  }
  if (asExpected === 0 && unexpected === 0) return "skipped";
  if (unexpected === 0) return "passed";
  if (asExpected === 0 && skipped === 0) return "failed";
  return "flaky";
}

describe("parsePlaywrightJson properties", () => {
  it("returns a value for any input and never throws", () => {
    const anyText = fc.oneof(
      fc.string(),
      fc.json(),
      fc.anything().map((value) => JSON.stringify(value) ?? ""),
      reportArb.map(toJson).map((text) => text.slice(0, Math.floor(text.length / 2))),
    );
    fc.assert(
      fc.property(anyText, (text) => {
        expect(typeof parsePlaywrightJson(text, { repoRoot }).ok).toBe("boolean");
      }),
    );
  });

  it("gives one result per spec and project, in order, with its identity and attempts", () => {
    fc.assert(
      fc.property(reportArb, (suites) => {
        const result = parsePlaywrightJson(toJson(suites), { repoRoot });
        if (!result.ok) throw new Error(JSON.stringify(result.error));
        expect(result.report.tests).toEqual(expectedTests(suites));
      }),
    );
  });

  // Playwright's verdict differs in one corner this leaves out: a test expected to be skipped
  // that also has a failed attempt is flaky to Playwright, which counts the skip like a pass.
  // Unflake calls it failed, since no attempt passed.
  it("agrees with Playwright's own verdict on every test", () => {
    // Repeats of one test in one project, merged into one result.
    const repeatsArb = fc.array(
      testArb.map((test): TestCase => ({ ...test, projectName: "chromium" })),
      { minLength: 1, maxLength: 3 },
    );
    fc.assert(
      fc.property(repeatsArb, (repeats) => {
        const spec = { title: "t", file: "a.spec.ts", tests: repeats };
        const text = toJson([{ title: "a.spec.ts", specs: [spec], suites: [] }]);
        const result = parsePlaywrightJson(text, { repoRoot });
        if (!result.ok) throw new Error(JSON.stringify(result.error));
        const [test] = result.report.tests;
        const attempts = repeats.flatMap(({ expectedStatus, results }) =>
          results.map(({ status }) => ({ status, expected: expectedStatus })),
        );
        expect(test && outcomeOf(test.attempts)).toBe(playwrightVerdict(attempts));
      }),
    );
  });
});
