import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Attempt } from "../src/index.js";
import { outcomeOf, parsePytestJunit } from "../src/index.js";

/** How one attempt ends: in the test itself, and then in its fixtures' teardown. */
const failedAttemptArb = fc.constantFrom("test", "teardown", "both");
const lastAttemptArb = fc.constantFrom("test", "teardown", "both", "passed", "skipped");

/** A test that pytest-rerunfailures ran again after each attempt but the last failed. */
const testArb = fc.record({
  failed: fc.array(failedAttemptArb, { maxLength: 3 }),
  last: lastAttemptArb,
});
type Test = typeof testArb extends fc.Arbitrary<infer T> ? T : never;

/** What pytest writes for the test: only the last attempt says how it ended. */
function testcasesOf({ failed, last }: Test, name: string): string[] {
  const testcase = (child = "") => `<testcase classname="t" name="${name}">${child}</testcase>`;
  const failure = testcase('<failure message="assert 0"/>');
  const error = testcase('<error message="failed on teardown"/>');
  const ending = {
    test: [failure],
    teardown: [error],
    both: [failure, error],
    passed: [testcase()],
    skipped: [testcase('<skipped type="pytest.skip"/>')],
  };
  return [...failed.map(() => testcase()), ...ending[last]];
}

const endings: Record<Test["last"], Attempt["outcome"]> = {
  test: "failed",
  teardown: "errored",
  both: "failed",
  passed: "passed",
  skipped: "skipped",
};

/** Mixes lists together at random, keeping each one's own order, as parallel workers do. */
const interleaved = (lists: readonly string[][], picks: readonly number[]): string[] => {
  const queues = lists.map((list) => [...list]).filter((queue) => queue.length > 0);
  const mixed: string[] = [];
  for (let turn = 0; queues.length > 0; turn++) {
    const index = (picks[turn % picks.length] ?? 0) % queues.length;
    const queue = queues[index] ?? [];
    mixed.push(...queue.splice(0, 1));
    if (queue.length === 0) queues.splice(index, 1);
  }
  return mixed;
};

describe("parsePytestJunit properties", () => {
  it("recovers every attempt of every test, in any interleaving", () => {
    fc.assert(
      fc.property(
        fc.array(testArb, { maxLength: 6 }),
        fc.array(fc.nat({ max: 5 }), { minLength: 1, maxLength: 20 }),
        (tests, picks) => {
          const testcases = interleaved(
            tests.map((test, index) => testcasesOf(test, `test_${index}`)),
            picks,
          );
          const xml = `<testsuites><testsuite name="pytest">${testcases.join("")}</testsuite></testsuites>`;
          const result = parsePytestJunit(xml, { repoRoot: "/repo" });
          if (!result.ok) throw new Error(result.error.kind);

          const read = new Map(
            result.report.tests.map((test) => [test.identity.name, test.attempts]),
          );
          expect(read.size).toBe(tests.length);
          tests.forEach((test, index) => {
            const attempts = read.get(`test_${index}`) ?? [];
            expect(attempts.map(({ outcome }) => outcome)).toEqual([
              ...test.failed.map(() => "failed"),
              endings[test.last],
            ]);
            // The point of it all: a pass after a failure is flaky, and nothing else is.
            expect(outcomeOf(attempts) === "flaky").toBe(
              test.failed.length > 0 && test.last === "passed",
            );
          });
        },
      ),
    );
  });
});
