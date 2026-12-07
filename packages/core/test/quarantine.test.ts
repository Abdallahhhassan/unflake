import { describe, expect, it } from "vitest";
import type {
  AttemptOutcome,
  Digest,
  DigestTest,
  Quarantine,
  TestCaseResult,
} from "../src/index.js";
import {
  isIsoDate,
  isTestId,
  NO_QUARANTINE,
  readQuarantine,
  testIdOf,
  toDigest,
  triage,
} from "../src/index.js";

const ID = "043fb38dbe6819f370072c8955fea237";

describe("readQuarantine", () => {
  it("reads entries, with or without a name", () => {
    const text = JSON.stringify({
      tests: [
        { id: ID, reason: "times out on shared runners, see #42", expires: "2027-01-31" },
        {
          id: "0".repeat(32),
          reason: "x",
          expires: "2028-02-29",
          name: "mobile > receipt > fits a narrow screen",
        },
      ],
    });
    expect(readQuarantine(text)).toEqual({
      ok: true,
      quarantine: {
        tests: [
          { id: ID, reason: "times out on shared runners, see #42", expires: "2027-01-31" },
          {
            id: "0".repeat(32),
            reason: "x",
            expires: "2028-02-29",
            name: "mobile > receipt > fits a narrow screen",
          },
        ],
      },
    });
  });

  it("reads an empty list", () => {
    expect(readQuarantine('{"tests": []}')).toEqual({ ok: true, quarantine: NO_QUARANTINE });
  });

  const entry = { id: ID, reason: "flaky", expires: "2027-01-31" };
  it.each<[string, unknown, string, string]>([
    ["a list", [], "$", "an object"],
    ["tests", {}, "$.tests", "an array"],
    ["unknown keys", { tests: [], version: 1 }, "$.version", "no other keys than tests"],
    [
      "a misspelled key",
      { tests: [{ id: ID, reason: "x", expire: "2027-01-31" }] },
      "$.tests[0].expire",
      "no other keys than id, reason, expires, name",
    ],
    [
      "an uppercase ID",
      { tests: [{ ...entry, id: ID.toUpperCase() }] },
      "$.tests[0].id",
      "a test ID: 32 lowercase hexadecimal digits",
    ],
    [
      "a short ID",
      { tests: [{ ...entry, id: "abc" }] },
      "$.tests[0].id",
      "a test ID: 32 lowercase hexadecimal digits",
    ],
    [
      "a missing reason",
      { tests: [{ id: ID, expires: "2027-01-31" }] },
      "$.tests[0].reason",
      "a string",
    ],
    [
      "a blank reason",
      { tests: [{ ...entry, reason: "  " }] },
      "$.tests[0].reason",
      "a reason that isn't blank",
    ],
    ["a missing date", { tests: [{ id: ID, reason: "x" }] }, "$.tests[0].expires", "a string"],
    [
      "an impossible date",
      { tests: [{ ...entry, expires: "2027-02-29" }] },
      "$.tests[0].expires",
      "a date as YYYY-MM-DD",
    ],
    [
      "a date with a time",
      { tests: [{ ...entry, expires: "2027-01-31T00:00:00Z" }] },
      "$.tests[0].expires",
      "a date as YYYY-MM-DD",
    ],
    ["a name that isn't text", { tests: [{ ...entry, name: 3 }] }, "$.tests[0].name", "a string"],
    [
      "a duplicate ID",
      { tests: [entry, { ...entry, reason: "again" }] },
      "$.tests[1].id",
      "an ID not already in the list",
    ],
  ])("rejects %s", (_label, json, path, expected) => {
    expect(readQuarantine(JSON.stringify(json))).toEqual({
      ok: false,
      error: { kind: "shape", path, expected },
    });
  });

  it("rejects text that isn't JSON", () => {
    expect(readQuarantine("{tests: []}")).toMatchObject({ ok: false, error: { kind: "syntax" } });
  });
});

describe("isIsoDate", () => {
  it.each([
    ["2027-01-31", true],
    ["2028-02-29", true],
    ["2000-02-29", true],
    ["1900-02-29", false],
    ["2027-02-29", false],
    ["2027-04-31", false],
    ["2027-13-01", false],
    ["2027-00-10", false],
    ["2027-01-00", false],
    ["2027-1-31", false],
    ["27-01-31", false],
    [" 2027-01-31", false],
  ])("%s → %s", (value, expected) => {
    expect(isIsoDate(value)).toBe(expected);
  });
});

describe("isTestId", () => {
  it("accepts what testIdOf makes and nothing shaped otherwise", () => {
    expect(isTestId(testIdOf({ framework: "vitest", suite: [], name: "a" }))).toBe(true);
    expect(isTestId(ID.slice(1))).toBe(false);
    expect(isTestId(`${ID}0`)).toBe(false);
    expect(isTestId(ID.replace("0", "g"))).toBe(false);
  });
});

describe("triage", () => {
  const test = (
    name: string,
    first: AttemptOutcome,
    ...rest: AttemptOutcome[]
  ): TestCaseResult => ({
    identity: { framework: "vitest", file: "a.test.ts", suite: [], name },
    attempts: [{ outcome: first }, ...rest.map((outcome) => ({ outcome }))],
  });
  const digest: Digest = toDigest([
    {
      tests: [
        test("passes", "passed"),
        test("fails", "failed"),
        test("errors", "errored", "failed"),
        test("flakes", "failed", "passed"),
        test("skips", "skipped"),
      ],
      failedFiles: ["broken.test.ts"],
    },
  ]);
  const byName = (name: string): DigestTest => {
    const found = digest.tests.find((t) => t.identity.name === name);
    if (found === undefined) throw new Error(name);
    return found;
  };
  const quarantine = (...entries: [string, string][]): Quarantine => ({
    tests: entries.map(([name, expires]) => ({ id: byName(name).id, reason: "r", expires })),
  });

  it("without a quarantine list, every failed test still fails", () => {
    expect(triage(digest, NO_QUARANTINE, "2027-01-15")).toEqual({
      failed: [byName("fails"), byName("errors")],
      quarantined: [],
      flaky: [byName("flakes")],
      failedFiles: ["broken.test.ts"],
      expired: [],
    });
  });

  it("covers failed tests with an entry until the end of its last day", () => {
    const list = quarantine(["fails", "2027-01-15"], ["errors", "2027-01-14"]);
    const result = triage(digest, list, "2027-01-15");
    expect(result.failed).toEqual([byName("errors")]);
    expect(result.quarantined).toEqual([{ test: byName("fails"), entry: list.tests[0] }]);
    expect(result.expired).toEqual([list.tests[1]]);
  });

  it("lets entries for tests that passed, flaked or aren't in the run cover nothing", () => {
    const list: Quarantine = {
      tests: [
        ...quarantine(["passes", "2030-01-01"], ["flakes", "2030-01-01"]).tests,
        {
          id: testIdOf({ framework: "jest", suite: [], name: "gone" }),
          reason: "r",
          expires: "2030-01-01",
        },
      ],
    };
    const result = triage(digest, list, "2027-01-15");
    expect(result.quarantined).toEqual([]);
    expect(result.flaky).toEqual([byName("flakes")]);
    expect(result.expired).toEqual([]);
  });
});
