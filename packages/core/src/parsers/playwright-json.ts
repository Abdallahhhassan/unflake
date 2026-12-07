import { assertNever } from "../assert.js";
import type { Attempt, AttemptOutcome, TestCaseResult, TestReport } from "../model.js";
import { array, nonNegative, object, oneOf, parseJsonReport, string } from "./json.js";
import { relativeToRepo, resolvePath } from "./repo-path.js";
import { type ParseResult, reject } from "./result.js";

export interface PlaywrightJsonOptions {
  /**
   * Absolute path of the repository root. Playwright writes paths relative to its `rootDir`, an
   * absolute path in the report; test identities need paths relative to the repository.
   */
  readonly repoRoot: string;
}

/**
 * Parses a report written by Playwright's `json` reporter (checked against Playwright 1.65.2).
 *
 * Playwright records every attempt, so nothing has to be reconstructed (see
 * `fixtures/README.md`):
 *
 * - Each result is one attempt, with its own duration. An attempt that ended as the test was
 *   expected to end passed: a `test.fail()` test that fails is a pass, and one that passes is a
 *   failure. A timeout is an error rather than an assertion failure. Interrupted attempts don't
 *   count, as in Playwright's own verdict, since the run was stopped rather than the test.
 * - A test runs once per project, and the project leads its suite path, so a test that flakes in
 *   one browser has its own history. The default unnamed project adds nothing.
 * - Repeats of a test in one project (`repeatEach`) are one test with all their attempts.
 * - A file that fails to load stops the whole run before any test starts. Its error, and any
 *   other error outside a test, names the file in `failedFiles` when it has a location in the
 *   repository.
 * - Failure messages are never copied into the result (ADR-0002).
 */
export function parsePlaywrightJson(text: string, options: PlaywrightJsonOptions): ParseResult {
  return parseJsonReport(text, (json) => readReport(json, options.repoRoot));
}

/** `TestStatus` in Playwright 1.65.2: how one attempt ended, or was expected to. */
const STATUSES = ["passed", "failed", "timedOut", "skipped", "interrupted"] as const;
type Status = (typeof STATUSES)[number];

function readReport(json: unknown, repoRoot: string): TestReport {
  const report = object(json, "$");
  const rootDir = string(object(report.config, "$.config").rootDir, "$.config.rootDir");

  const tests: TestCaseResult[] = [];
  const readSuite = (value: unknown, path: string, describes: readonly string[]) => {
    const suite = object(value, path);
    for (const [index, spec] of array(suite.specs, `${path}.specs`).entries()) {
      tests.push(...readSpec(spec, `${path}.specs[${index}]`, describes, rootDir, repoRoot));
    }
    if (suite.suites === undefined) return;
    for (const [index, child] of array(suite.suites, `${path}.suites`).entries()) {
      const childPath = `${path}.suites[${index}]`;
      const title = string(object(child, childPath).title, `${childPath}.title`);
      readSuite(child, childPath, [...describes, title]);
    }
  };
  // The top-level suites are files, not describe blocks: their titles aren't suite names.
  for (const [index, file] of array(report.suites, "$.suites").entries()) {
    readSuite(file, `$.suites[${index}]`, []);
  }

  const failedFiles: string[] = [];
  for (const [index, value] of array(report.errors, "$.errors").entries()) {
    const path = `$.errors[${index}]`;
    const error = object(value, path);
    if (error.location === undefined) continue;
    const location = object(error.location, `${path}.location`);
    // Playwright writes an absolute path here. An error without a location, or with one outside
    // the repository, can't be pinned on a file, so it's left out.
    const file = relativeToRepo(repoRoot, string(location.file, `${path}.location.file`));
    if (file !== undefined && !failedFiles.includes(file)) failedFiles.push(file);
  }

  return { tests, failedFiles };
}

/** One result per project the spec ran in, in report order. */
function readSpec(
  value: unknown,
  path: string,
  describes: readonly string[],
  rootDir: string,
  repoRoot: string,
): TestCaseResult[] {
  const spec = object(value, path);
  const name = string(spec.title, `${path}.title`);
  const absolute = resolvePath(rootDir, string(spec.file, `${path}.file`));
  const file =
    relativeToRepo(repoRoot, absolute) ?? reject({ kind: "outside-repo", file: absolute });

  // Repeats of the spec in one project are entries with the same project name.
  const byProject = new Map<string, Attempt[]>();
  for (const [index, entry] of array(spec.tests, `${path}.tests`).entries()) {
    const testPath = `${path}.tests[${index}]`;
    const test = object(entry, testPath);
    const project = string(test.projectName, `${testPath}.projectName`);
    const expected = oneOf(STATUSES, test.expectedStatus, `${testPath}.expectedStatus`);
    const attempts = byProject.get(project) ?? [];
    for (const [resultIndex, result] of array(test.results, `${testPath}.results`).entries()) {
      const attempt = readAttempt(result, `${testPath}.results[${resultIndex}]`, expected);
      if (attempt !== undefined) attempts.push(attempt);
    }
    byProject.set(project, attempts);
  }

  return [...byProject].map(([project, attempts]) => ({
    identity: {
      framework: "playwright",
      file,
      suite: project === "" ? describes : [project, ...describes],
      name,
    },
    // A test that never ran to an end, because it was interrupted or not started, is skipped,
    // as in Playwright's own verdict.
    attempts: [attempts[0] ?? { outcome: "skipped" }, ...attempts.slice(1)],
  }));
}

/** The attempt one result records, or `undefined` if it doesn't count. */
function readAttempt(value: unknown, path: string, expected: Status): Attempt | undefined {
  const result = object(value, path);
  // Playwright leaves `status` out of an attempt that never finished.
  const status =
    result.status === undefined ? undefined : oneOf(STATUSES, result.status, `${path}.status`);
  const durationMs = nonNegative(result.duration, `${path}.duration`);
  const outcome = status === undefined ? undefined : outcomeOf(status, expected);
  return outcome === undefined ? undefined : { outcome, durationMs };
}

function outcomeOf(status: Status, expected: Status): AttemptOutcome | undefined {
  switch (status) {
    case "interrupted":
      return undefined;
    case "skipped":
      return "skipped";
    case "passed":
    case "failed":
    case "timedOut":
      if (status === expected) return "passed";
      return status === "timedOut" ? "errored" : "failed";
    default:
      return assertNever(status);
  }
}
