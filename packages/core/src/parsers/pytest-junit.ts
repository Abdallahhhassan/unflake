import type { Attempt, TestCaseResult, TestIdentity } from "../model.js";
import { parseTestcases, repoFile, type Testcase } from "./junit.js";
import type { ParseResult } from "./result.js";
import type { XmlElement } from "./xml.js";

export interface PytestJunitOptions {
  /** Absolute path of the repository root. */
  readonly repoRoot: string;
}

/**
 * Parses a report from pytest's `--junitxml` (checked against pytest 7.4, 8.4 and 9.2). What sets
 * it apart from generic JUnit:
 *
 * - **Reruns.** pytest-rerunfailures and the flaky plugin rerun a test that failed, and pytest then
 *   writes one testcase per attempt. A failed attempt that was rerun has no `<failure>`: it looks
 *   just like a pass. But only a failed attempt is ever rerun, so of several testcases for one
 *   test, a clean one that isn't the last is a failure.
 * - **Teardown errors.** When a test fails and a fixture's teardown then raises, pytest writes two
 *   testcases for the one attempt, a `<failure>` and then an `<error>`.
 * - **Files that can't be imported** become a testcase named after the module. It isn't a test, so
 *   the file goes in `failedFiles`, where no quarantine entry can cover it (ADR-0008).
 *
 * `classname` holds the module's path and the classes, joined with dots (`tests.test_cart.TestTax`),
 * and is kept whole as the suite. The `file` attribute, which only the older `xunit1` family has,
 * repeats part of that relative to pytest's rootdir, so it's left out of the identity: a test keeps
 * its ID when `junit_family` changes.
 *
 * An expected failure (`xfail`) counts as skipped, which is how pytest reports it.
 */
export function parsePytestJunit(text: string, options: PytestJunitOptions): ParseResult {
  return parseTestcases(text, (testcases) => {
    const tests = new Map<string, Rerunnable>();
    const failedFiles: string[] = [];
    for (const testcase of testcases) {
      if (isCollectionFailure(testcase.element)) {
        failedFiles.push(moduleFile(testcase, options.repoRoot));
        continue;
      }
      const classname = testcase.element.attributes.get("classname") ?? "";
      // Only within one suite: a file merged from several runs has a suite for each, and the same
      // test in two runs isn't a rerun.
      const key = JSON.stringify([testcase.suite, classname, testcase.name]);
      const test = tests.get(key);
      if (test === undefined) {
        const suite = classname === "" ? [] : [classname];
        const identity = { framework: "pytest", suite, name: testcase.name };
        tests.set(key, { identity, attempts: [testcase.attempt] });
      } else {
        addAttempt(test.attempts, testcase.attempt);
      }
    }
    return { tests: [...tests.values()] satisfies TestCaseResult[], failedFiles };
  });
}

/** A {@link TestCaseResult} still being read. */
interface Rerunnable {
  readonly identity: TestIdentity;
  readonly attempts: [Attempt, ...Attempt[]];
}

/** Adds what the next testcase of the same test says, given what it reveals about the last one. */
function addAttempt(attempts: [Attempt, ...Attempt[]], next: Attempt): void {
  const lastIndex = attempts.length - 1;
  const last = attempts[lastIndex] ?? attempts[0];
  if (last.outcome === "failed" && next.outcome === "errored") {
    attempts[lastIndex] = together(last, next);
    return;
  }
  if (last.outcome === "passed") attempts[lastIndex] = { ...last, outcome: "failed" };
  attempts.push(next);
}

/** One attempt that pytest wrote as two testcases: a failed test, then its teardown. */
function together(test: Attempt, teardown: Attempt): Attempt {
  if (test.durationMs === undefined || teardown.durationMs === undefined) {
    return { outcome: test.outcome };
  }
  const durationMs = Math.round((test.durationMs + teardown.durationMs) * 1e3) / 1e3;
  return { outcome: test.outcome, durationMs };
}

/**
 * Whether pytest failed to collect a file, rather than ran a test. The message is pytest's own fixed
 * text: an error in a test's setup or teardown always starts with "failed on".
 */
const isCollectionFailure = (testcase: XmlElement): boolean =>
  testcase.children.some(
    (child) => child.name === "error" && child.attributes.get("message") === "collection failure",
  );

/**
 * The file that couldn't be collected: `file` if the report has it, or else from the module's name,
 * `tests.test_cart` → `tests/test_cart.py`. Both are relative to pytest's rootdir, which is taken to
 * be the repository root. A dot in a directory's name can't be told from a separator.
 */
const moduleFile = ({ element, name }: Testcase, repoRoot: string): string =>
  (repoFile(element.attributes.get("file"), repoRoot) ?? `${name.replaceAll(".", "/")}.py`)
    // pytest on Windows writes `\`.
    .replaceAll("\\", "/");
