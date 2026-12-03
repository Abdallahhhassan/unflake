import { assertNever } from "./assert.js";
import type { Attempt, TestCaseResult, TestOutcome } from "./model.js";

/**
 * Classifies a test's attempts within a single run.
 *
 * - Skipped attempts carry no signal and are ignored.
 * - Passing *and* failing on the same code within one run is, by definition, flaky.
 *   This "failed, then passed on retry" pattern is the strongest flake evidence there is.
 * - Order does not matter: pass-then-fail is as flaky as fail-then-pass. Only the
 *   multiset of outcomes is used, which the property tests pin down.
 */
export function outcomeOf(attempts: readonly Attempt[]): TestOutcome {
  let sawPass = false;
  let sawFailure = false;

  for (const { outcome } of attempts) {
    switch (outcome) {
      case "passed":
        sawPass = true;
        break;
      case "failed":
      case "errored":
        sawFailure = true;
        break;
      case "skipped":
        break;
      default:
        assertNever(outcome);
    }
  }

  if (sawPass && sawFailure) return "flaky";
  if (sawFailure) return "failed";
  if (sawPass) return "passed";
  return "skipped";
}

export interface RunSummary {
  readonly total: number;
  readonly passed: number;
  readonly failed: number;
  readonly skipped: number;
  readonly flaky: number;
}

/** Counts test outcomes across one run. */
export function summarize(results: Iterable<TestCaseResult>): RunSummary {
  const counts = { total: 0, passed: 0, failed: 0, skipped: 0, flaky: 0 };
  for (const result of results) {
    counts.total += 1;
    counts[outcomeOf(result.attempts)] += 1;
  }
  return counts;
}
