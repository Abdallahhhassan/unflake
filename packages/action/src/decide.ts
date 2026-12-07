// The exit-code decision of docs/adr/0008-github-action.md, as one pure function.

/** `steps.<id>.outcome` of the step that ran the tests. */
export const STEP_OUTCOMES = ["success", "failure", "cancelled", "skipped"] as const;
export type StepOutcome = (typeof STEP_OUTCOMES)[number];

/** What the reports said, as far as the decision needs it. */
export type Analysis =
  /** Unflake couldn't produce a digest at all: no report matched, or Unflake itself failed. */
  | { readonly read: false }
  | {
      readonly read: true;
      /** Every matched report was read. If not, a lost report may hold more failures. */
      readonly complete: boolean;
      /** Failed tests no active entry covers, plus files that failed outside any test. */
      readonly uncovered: number;
      /** Failed tests an active entry covers. */
      readonly quarantined: number;
    };

export interface Decision {
  readonly exitCode: 0 | 1;
  /**
   * How to log `reason`: an error when the job fails because of tests, and a plain log line,
   * not an annotation, when there's nothing to tell, so green runs stay free of annotations.
   */
  readonly level: "info" | "notice" | "warning" | "error";
  readonly reason: string;
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/**
 * Whether the job should fail. Unflake never fails a job the test step passed, and turns a
 * failed one green only when it read every report, found at least one failure, and every failure
 * is quarantined. Without a known outcome it trusts the reports and never quarantines.
 */
export function decide(outcome: StepOutcome | undefined, analysis: Analysis): Decision {
  const uncovered = analysis.read ? analysis.uncovered : 0;
  switch (outcome) {
    case "success":
    case "skipped":
      return uncovered > 0
        ? {
            exitCode: 0,
            level: "warning",
            reason:
              `The test step didn't fail, but the reports show ${plural(uncovered, "failure")}. ` +
              "Are they left over from an earlier run?",
          }
        : {
            exitCode: 0,
            level: "info",
            reason: outcome === "success" ? "The test step passed." : "The test step was skipped.",
          };
    case "cancelled":
      return { exitCode: 1, level: "error", reason: "The test step was cancelled." };
    case "failure":
      if (!analysis.read || !analysis.complete) {
        return {
          exitCode: 1,
          level: "warning",
          reason: "Unflake couldn't read every report, so the test step's failure stands.",
        };
      }
      if (analysis.uncovered > 0) {
        return {
          exitCode: 1,
          level: "error",
          reason: `${plural(analysis.uncovered, "failure")} not quarantined.`,
        };
      }
      if (analysis.quarantined === 0) {
        return {
          exitCode: 1,
          level: "error",
          reason:
            "The test step failed, but no test did: something else failed, such as a coverage " +
            "threshold or the test runner itself.",
        };
      }
      return {
        exitCode: 0,
        level: "notice",
        reason: `Every failure is quarantined (${analysis.quarantined}), so the job passes.`,
      };
    case undefined:
      return uncovered > 0
        ? {
            exitCode: 1,
            level: "error",
            reason: `${plural(uncovered, "failure")} in the reports.`,
          }
        : {
            exitCode: 0,
            level: "warning",
            reason:
              "test-outcome isn't set, so Unflake only reports and quarantines nothing. If the " +
              "test step has continue-on-error, pass test-outcome, or a failure the reports don't " +
              "show, such as coverage, would pass.",
          };
    default:
      return assertNever(outcome);
  }
}

/**
 * The exit code when Unflake fails before it could decide anything: the test step's own. This
 * file imports nothing, so the entry point can use it even when the rest can't load.
 */
export const exitWithoutAnalysis = (outcome: string | undefined): 0 | 1 =>
  outcome?.trim() === "failure" || outcome?.trim() === "cancelled" ? 1 : 0;

function assertNever(value: never): never {
  throw new Error(`Unhandled value: ${JSON.stringify(value)}`);
}
