import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type Analysis,
  decide,
  exitWithoutAnalysis,
  STEP_OUTCOMES,
  type StepOutcome,
} from "../src/decide.js";

const read = (complete: boolean, uncovered: number, quarantined: number): Analysis => ({
  read: true,
  complete,
  uncovered,
  quarantined,
});

describe("decide", () => {
  // The table in docs/adr/0008-github-action.md, row by row.
  it.each<[StepOutcome | undefined, Analysis, 0 | 1, string]>([
    ["success", read(true, 0, 0), 0, "The test step passed."],
    ["skipped", { read: false }, 0, "The test step was skipped."],
    ["success", read(true, 2, 0), 0, "the reports show 2 failures"],
    ["failure", { read: false }, 1, "couldn't read every report"],
    ["failure", read(false, 0, 3), 1, "couldn't read every report"],
    ["failure", read(true, 1, 3), 1, "1 failure not quarantined."],
    ["failure", read(true, 0, 0), 1, "no test did"],
    ["failure", read(true, 0, 3), 0, "Every failure is quarantined (3)"],
    ["cancelled", read(true, 0, 3), 1, "cancelled"],
    [undefined, read(false, 2, 0), 1, "2 failures in the reports."],
    [undefined, read(true, 0, 3), 0, "test-outcome isn't set"],
    [undefined, { read: false }, 0, "test-outcome isn't set"],
  ])("%s with %j → %i", (outcome, analysis, exitCode, reason) => {
    const decision = decide(outcome, analysis);
    expect(decision.exitCode).toBe(exitCode);
    expect(decision.reason).toContain(reason);
  });

  it("logs a job failed by tests as an error, a quarantined pass as a notice, a plain pass quietly", () => {
    expect(decide("success", read(true, 0, 0)).level).toBe("info");
    expect(decide("skipped", { read: false }).level).toBe("info");
    expect(decide("failure", read(true, 1, 0)).level).toBe("error");
    expect(decide("failure", read(true, 0, 1)).level).toBe("notice");
    expect(decide(undefined, read(true, 0, 0)).level).toBe("warning");
  });
});

const outcomeArb = fc.constantFrom<StepOutcome | undefined>(...STEP_OUTCOMES, undefined);
const analysisArb: fc.Arbitrary<Analysis> = fc.oneof(
  fc.constant({ read: false } as const),
  fc.record({
    read: fc.constant(true as const),
    complete: fc.boolean(),
    uncovered: fc.nat(5),
    quarantined: fc.nat(5),
  }),
);

describe("decide properties", () => {
  it("never fails a job whose test step didn't fail", () => {
    fc.assert(
      fc.property(fc.constantFrom<StepOutcome>("success", "skipped"), analysisArb, (o, a) => {
        expect(decide(o, a).exitCode).toBe(0);
      }),
    );
  });

  it("passes a failed test step only when every report was read and every failure quarantined", () => {
    fc.assert(
      fc.property(analysisArb, (analysis) => {
        const passes =
          analysis.read &&
          analysis.complete &&
          analysis.uncovered === 0 &&
          analysis.quarantined > 0;
        expect(decide("failure", analysis).exitCode).toBe(passes ? 0 : 1);
      }),
    );
  });

  it("never passes a job when the reports show a failure nothing covers, unless the step passed", () => {
    fc.assert(
      fc.property(outcomeArb, analysisArb, (outcome, analysis) => {
        if (outcome === "success" || outcome === "skipped") return;
        if (analysis.read && analysis.uncovered > 0) {
          expect(decide(outcome, analysis).exitCode).toBe(1);
        }
      }),
    );
  });

  it("exits as the test step did when nothing was read", () => {
    fc.assert(
      fc.property(outcomeArb, (outcome) => {
        expect(exitWithoutAnalysis(outcome)).toBe(decide(outcome, { read: false }).exitCode);
      }),
    );
  });
});

describe("exitWithoutAnalysis", () => {
  it.each([
    ["failure", 1],
    [" failure\n", 1],
    ["cancelled", 1],
    ["success", 0],
    ["", 0],
    ["nonsense", 0],
    [undefined, 0],
  ])("%j → %i", (outcome, expected) => {
    expect(exitWithoutAnalysis(outcome)).toBe(expected);
  });
});
