import { assertNever } from "../assert.js";
import type { Attempt, AttemptOutcome, TestCaseResult, TestReport } from "../model.js";
import { relativeToRepo } from "./repo-path.js";
import type { ParseError, ParseResult } from "./result.js";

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
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    return { ok: false, error: { kind: "syntax", message: String(error) } };
  }
  try {
    return { ok: true, report: readReport(json, options.repoRoot) };
  } catch (error) {
    // Only a bad report becomes a value; anything else is a bug and must surface.
    if (error instanceof ReportError) return { ok: false, error: error.detail };
    throw error;
  }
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
  const durationMs = duration(test.duration, `${path}.duration`);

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

// Validation of the untrusted report. Each reader returns the value with a precise type or
// throws a ReportError naming the first value that doesn't fit; parseVitestJson turns that
// into a ParseError.

class ReportError extends Error {
  readonly detail: ParseError;
  constructor(detail: ParseError) {
    super(detail.kind);
    this.detail = detail;
  }
}

function reject(detail: ParseError): never {
  throw new ReportError(detail);
}

const unexpected = (path: string, expected: string): never =>
  reject({ kind: "shape", path, expected });

type JsonObject = Readonly<Record<string, unknown>>;

const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const object = (value: unknown, path: string): JsonObject =>
  isObject(value) ? value : unexpected(path, "an object");

const array = (value: unknown, path: string): readonly unknown[] =>
  Array.isArray(value) ? value : unexpected(path, "an array");

const string = (value: unknown, path: string): string =>
  typeof value === "string" ? value : unexpected(path, "a string");

function oneOf<const T extends string>(allowed: readonly T[], value: unknown, path: string): T {
  const match = allowed.find((candidate) => candidate === value);
  return match ?? unexpected(path, `one of ${allowed.map((v) => JSON.stringify(v)).join(", ")}`);
}

/** Vitest omits `duration` for tests that never ran. */
function duration(value: unknown, path: string): number | undefined {
  if (value === undefined) return undefined;
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : unexpected(path, "a non-negative number");
}
