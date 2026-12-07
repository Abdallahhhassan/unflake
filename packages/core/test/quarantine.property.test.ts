import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Attempt, Quarantine, TestCaseResult } from "../src/index.js";
import { isIsoDate, outcomeOf, readQuarantine, toDigest, triage } from "../src/index.js";

const attemptArb: fc.Arbitrary<Attempt> = fc.record({
  outcome: fc.constantFrom("passed", "failed", "errored", "skipped"),
});

const testArb: fc.Arbitrary<TestCaseResult> = fc.record({
  identity: fc.record({
    framework: fc.constant("vitest"),
    suite: fc.constant([]),
    name: fc.constantFrom("a", "b", "c", "d", "e", "f"),
  }),
  attempts: fc
    .tuple(attemptArb, fc.array(attemptArb, { maxLength: 2 }))
    .map(([first, rest]): TestCaseResult["attempts"] => [first, ...rest]),
});

const dateArb = fc
  .date({
    min: new Date("2000-01-01T00:00:00Z"),
    max: new Date("2099-12-31T00:00:00Z"),
    noInvalidDate: true,
  })
  .map((date) => date.toISOString().slice(0, 10));

const scenarioArb = fc
  .record({
    tests: fc.array(testArb, { maxLength: 8 }),
    failedFiles: fc.array(fc.constantFrom("x.ts", "y.ts"), { maxLength: 2 }),
    today: dateArb,
    entries: fc.array(fc.tuple(fc.nat(7), dateArb), { maxLength: 6 }),
  })
  .map(({ tests, failedFiles, today, entries }) => {
    const digest = toDigest([{ tests, failedFiles }]);
    const seen = new Set<string>();
    const quarantine: Quarantine = {
      tests: entries.flatMap(([index, expires]) => {
        const test = digest.tests[index];
        if (test === undefined || seen.has(test.id)) return [];
        seen.add(test.id);
        return [{ id: test.id, reason: "r", expires }];
      }),
    };
    return { digest, quarantine, today };
  });

describe("triage properties", () => {
  it("splits exactly the failed tests between failed and quarantined, in run order", () => {
    fc.assert(
      fc.property(scenarioArb, ({ digest, quarantine, today }) => {
        const result = triage(digest, quarantine, today);
        const failed = digest.tests.filter((t) => outcomeOf(t.attempts) === "failed");
        const split = new Set([...result.failed, ...result.quarantined.map((q) => q.test)]);
        expect(split).toEqual(new Set(failed));
        expect(result.failed.length + result.quarantined.length).toBe(failed.length);
        expect(result.flaky).toEqual(digest.tests.filter((t) => outcomeOf(t.attempts) === "flaky"));
        expect(result.failedFiles).toEqual(digest.failedFiles);
      }),
    );
  });

  it("applies an entry only on or before its last day", () => {
    fc.assert(
      fc.property(scenarioArb, ({ digest, quarantine, today }) => {
        const result = triage(digest, quarantine, today);
        for (const { test, entry } of result.quarantined) {
          expect(entry.id).toBe(test.id);
          expect(entry.expires >= today).toBe(true);
        }
        expect(result.expired).toEqual(quarantine.tests.filter((e) => e.expires < today));
      }),
    );
  });

  it("never quarantines more as the date moves on", () => {
    fc.assert(
      fc.property(scenarioArb, dateArb, ({ digest, quarantine, today }, other) => {
        const [earlier, later] = today <= other ? [today, other] : [other, today];
        const before = triage(digest, quarantine, earlier).quarantined.length;
        expect(triage(digest, quarantine, later).quarantined.length).toBeLessThanOrEqual(before);
      }),
    );
  });

  it("reads back any list it could have written", () => {
    fc.assert(
      fc.property(scenarioArb, ({ quarantine }) => {
        expect(readQuarantine(JSON.stringify(quarantine))).toEqual({ ok: true, quarantine });
      }),
    );
  });
});

describe("isIsoDate properties", () => {
  it("agrees with the calendar", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1000, max: 9999 }),
        fc.integer({ min: 0, max: 13 }),
        fc.integer({ min: 0, max: 32 }),
        (year, month, day) => {
          const text = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
          const date = new Date(`${text}T00:00:00Z`);
          const real = !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text);
          expect(isIsoDate(text)).toBe(real);
        },
      ),
    );
  });
});
