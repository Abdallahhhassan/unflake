/**
 * Core domain model: framework-agnostic test results.
 *
 * Every report format (JUnit XML, Playwright JSON, ...) is normalized into these types
 * before any analysis happens. Nothing in this package performs I/O.
 */

/**
 * Result of one execution of a test.
 *
 * `failed` is an assertion failure; `errored` is an unexpected exception (JUnit's
 * `<failure>` vs `<error>`). Both count as failures, but we keep the distinction
 * because "errors" are disproportionately likely to be infrastructure flakes.
 */
export type AttemptOutcome = "passed" | "failed" | "errored" | "skipped";

export interface Attempt {
  readonly outcome: AttemptOutcome;
  /** Wall-clock duration in milliseconds. Omitted when the report does not record it. */
  readonly durationMs?: number;
}

/**
 * Where a test lives, as reported by its framework.
 * `testIdOf` (identity.ts) normalizes it and hashes it into a stable test ID.
 */
export interface TestIdentity {
  /** Normalized framework name, e.g. `vitest`, `pytest`, `go`. */
  readonly framework: string;
  /** Source file relative to the repository root, when the report includes it. */
  readonly file?: string;
  /** Enclosing suites / describe blocks, outermost first. */
  readonly suite: readonly string[];
  readonly name: string;
}

export interface TestCaseResult {
  readonly identity: TestIdentity;
  /** Every execution of this test within one run, in execution order. Never empty. */
  readonly attempts: readonly [Attempt, ...Attempt[]];
}

/** Outcome of a test across all of its attempts within one run. */
export type TestOutcome = "passed" | "failed" | "skipped" | "flaky";

/** What one test report says about a run, normalized. Every parser produces this. */
export interface TestReport {
  /** One result per test, in report order. */
  readonly tests: readonly TestCaseResult[];
  /**
   * Test files, relative to the repository root, that failed outside any single test: the file
   * failed to load, a suite hook threw, or the worker crashed. Their tests may be missing from
   * `tests` or reported as skipped, so the run failed even if no test did.
   */
  readonly failedFiles: readonly string[];
}
