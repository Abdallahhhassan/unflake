import { assertNever } from "../assert.js";
import type { Attempt, AttemptOutcome, TestCaseResult, TestReport } from "../model.js";
import { array, nonNegative, object, oneOf, parseJsonReport, string } from "./json.js";
import { relativeToRepo } from "./repo-path.js";
import { type ParseResult, reject } from "./result.js";

export interface VitestJsonOptions {
  /**
   * Absolute path of the repository root. Vitest writes absolute file paths; test identities
   * need paths relative to the repository.
   */
  readonly repoRoot: string;
}

/**
 * Parses a report written by Vitest's `json` reporter (checked against Vitest 5.1.2).
 *
 * The report has one entry per test with its final status, so attempts are reconstructed from
 * what it does record (see `fixtures/README.md`):
 *
 * - Vitest keeps every attempt's errors in `failureMessages`. A test that passed with failure
 *   messages therefore failed before a retry passed: a retry flake, recorded as one failed
 *   attempt and then a pass. The real number of failed attempts isn't recorded, because one
 *   attempt can add several messages (soft assertions, `AggregateError`).
 * - A failed test is one failed attempt. Retries of a test that never passed aren't visible.
 * - `duration` spans all of a test's attempts, so it's kept only when there is one attempt.
 * - Failure messages are never copied into the result (ADR-0002).
 */
export function parseVitestJson(text: string, options: VitestJsonOptions): ParseResult {
  return parseJsonReport(text, (json) => readReport(json, options.repoRoot));
}

/** Statuses Vitest 5.1.2 writes for a test (`StatusMap` in its JSON reporter). */
const TEST_STATUSES = ["passed", "failed", "skipped", "pending", "todo"] as const;
type TestStatus = (typeof TEST_STATUSES)[number];
const FILE_STATUSES = ["passed", "failed"] as const;

function readReport(json: unknown, repoRoot: string): TestReport {
  const files = array(object(json, "$").testResults, "$.testResults");
  const tests: TestCaseResult[] = [];
  const failedFiles: string[] = [];

  for (const [index, value] of files.entries()) {
    const path = `$.testResults[${index}]`;
    const entry = object(value, path);
    const name = string(entry.name, `${path}.name`);
    const file = relativeToRepo(repoRoot, name) ?? reject({ kind: "outside-repo", file: name });
    const status = oneOf(FILE_STATUSES, entry.status, `${path}.status`);
    const results = array(entry.assertionResults, `${path}.assertionResults`);

    let testFailed = false;
    for (const [testIndex, result] of results.entries()) {
      const test = readTest(result, `${path}.assertionResults[${testIndex}]`, file);
      testFailed ||= test.status === "failed";
      tests.push(test.result);
    }
    // The file failed, but none of its tests did: it failed to load, a hook threw or the
    // worker crashed. Dropping that would make a red run look green.
    if (status === "failed" && !testFailed) failedFiles.push(file);
  }

  return { tests, failedFiles };
}

function readTest(
  value: unknown,
  path: string,
  file: string,
): { readonly status: TestStatus; readonly result: TestCaseResult } {
  const test = object(value, path);
  const suite = array(test.ancestorTitles, `${path}.ancestorTitles`).map((title, index) =>
    string(title, `${path}.ancestorTitles[${index}]`),
  );
  const name = string(test.title, `${path}.title`);
  const status = oneOf(TEST_STATUSES, test.status, `${path}.status`);
  const messages = array(test.failureMessages, `${path}.failureMessages`);
  for (const [index, message] of messages.entries()) {
    string(message, `${path}.failureMessages[${index}]`);
  }
  // Vitest omits `duration` for tests that never ran.
  const durationMs =
    test.duration === undefined ? undefined : nonNegative(test.duration, `${path}.duration`);

  return {
    status,
    result: {
      identity: { framework: "vitest", file, suite, name },
      attempts: attemptsOf(status, messages.length > 0, durationMs),
    },
  };
}

function attemptsOf(
  status: TestStatus,
  failedBefore: boolean,
  durationMs: number | undefined,
): readonly [Attempt, ...Attempt[]] {
  switch (status) {
    case "passed":
      return failedBefore
        ? [{ outcome: "failed" }, { outcome: "passed" }]
        : [attempt("passed", durationMs)];
    case "failed":
      return [attempt("failed", durationMs)];
    case "skipped":
    case "pending":
    case "todo":
      return [attempt("skipped", durationMs)];
    default:
      return assertNever(status);
  }
}

const attempt = (outcome: AttemptOutcome, durationMs: number | undefined): Attempt =>
  durationMs === undefined ? { outcome } : { outcome, durationMs };
