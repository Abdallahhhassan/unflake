import {
  type AttemptOutcome,
  NO_QUARANTINE,
  type Quarantine,
  type TestCaseResult,
  testIdOf,
  toDigest,
  triage,
} from "@unflake/core";
import { describe, expect, it } from "vitest";
import type { Decision } from "../src/decide.js";
import { escapeMarkdown, MAX_ROWS, renderSummary } from "../src/summary.js";

const test = (
  file: string | undefined,
  name: string,
  first: AttemptOutcome,
  ...rest: AttemptOutcome[]
): TestCaseResult => ({
  identity:
    file === undefined
      ? { framework: "go", suite: ["pkg"], name }
      : { framework: "vitest", file, suite: ["cart"], name },
  attempts: [{ outcome: first }, ...rest.map((outcome) => ({ outcome }))],
});

const OLD = testIdOf({ framework: "jest", suite: [], name: "removed long ago" });

const fail: Decision = { exitCode: 1, level: "error", reason: "1 failure not quarantined." };

describe("renderSummary", () => {
  it("lists failures, quarantined and flaky tests and expired entries, with IDs to copy", () => {
    const digest = toDigest([
      {
        tests: [
          test("a.test.ts", "adds", "passed"),
          test("a.test.ts", "removes", "failed", "failed"),
          test("a.test.ts", "rounds", "failed"),
          test(undefined, "TestTotal", "failed", "passed"),
          test("a.test.ts", "skips", "skipped"),
        ],
        failedFiles: ["broken.test.ts"],
      },
    ]);
    const [, removes, rounds, total] = digest.tests;
    if (removes === undefined || rounds === undefined || total === undefined) throw new Error();
    const quarantine: Quarantine = {
      tests: [
        { id: rounds.id, reason: "Races the clock, see #7", expires: "2027-02-01" },
        { id: OLD, name: "old", reason: "gone", expires: "2026-12-01" },
      ],
    };
    const text = renderSummary({
      digest,
      triage: triage(digest, quarantine, "2027-01-15"),
      reportCount: 2,
      decision: fail,
      problems: ["skipped notes.json: not a test report Unflake can read"],
    });
    expect(text).toBe(
      [
        "## Unflake",
        "",
        "5 tests in 2 reports: **1 failed**, 1 quarantined, 1 flaky, 1 passed, 1 skipped.",
        "",
        "**Fail:** 1 failure not quarantined\\.",
        "",
        "> [!WARNING]",
        "> skipped notes\\.json\\: not a test report Unflake can read  ",
        "",
        "### Failed (1)",
        "",
        "| Test | Attempts | ID |",
        "| --- | --- | --- |",
        `| cart › removes<br><sub>a\\.test\\.ts</sub> | failed, failed | \`${removes.id}\` |`,
        "",
        "### Failed outside any test (1)",
        "",
        "Nothing in these files ran, so quarantine can't cover them.",
        "",
        "- broken\\.test\\.ts",
        "",
        "### Quarantined (1)",
        "",
        "| Test | Attempts | Reason | Until |",
        "| --- | --- | --- | --- |",
        "| cart › rounds<br><sub>a\\.test\\.ts</sub> | failed | Races the clock\\, see \\#7 | 2027-02-01 |",
        "",
        "### Flaky: failed, then passed, in this run (1)",
        "",
        "| Test | Attempts | ID |",
        "| --- | --- | --- |",
        `| pkg › TestTotal | failed, passed | \`${total.id}\` |`,
        "",
        "### Expired quarantine entries (1)",
        "",
        "These cover nothing any more. Fix the test, or extend the entry with a new reason.",
        "",
        "| ID | Name | Reason | Expired after |",
        "| --- | --- | --- | --- |",
        `| \`${OLD}\` | old | gone | 2026-12-01 |`,
        "",
        "<sub>To quarantine a test, add its ID to `.github/unflake-quarantine.json` with a reason " +
          "and an expiry date.</sub>",
        "",
      ].join("\n"),
    );
  });

  it("is short when nothing failed", () => {
    const digest = toDigest([{ tests: [test("a.test.ts", "adds", "passed")], failedFiles: [] }]);
    const pass: Decision = {
      exitCode: 0,
      level: "notice",
      reason: `The test step ended with "success".`,
    };
    expect(
      renderSummary({
        digest,
        triage: triage(digest, NO_QUARANTINE, "2027-01-15"),
        reportCount: 1,
        decision: pass,
        problems: [],
      }),
    ).toBe(
      "## Unflake\n\n1 test in 1 report: **0 failed**, 0 quarantined, 0 flaky, 1 passed, 0 skipped.\n\n" +
        '**Pass:** The test step ended with \\"success\\"\\.\n',
    );
  });

  it(`shows at most ${MAX_ROWS} rows a table`, () => {
    const many = Array.from({ length: MAX_ROWS + 3 }, (_, i) =>
      test("a.test.ts", `t${i}`, "failed"),
    );
    const digest = toDigest([
      { tests: many, failedFiles: Array.from({ length: MAX_ROWS + 1 }, (_, i) => `f${i}.ts`) },
    ]);
    const text = renderSummary({
      digest,
      triage: triage(digest, NO_QUARANTINE, "2027-01-15"),
      reportCount: 1,
      decision: fail,
      problems: [],
    });
    expect(text.match(/^\| cart › t\d+/gm)).toHaveLength(MAX_ROWS);
    expect(text).toContain("…and 3 more.");
    expect(text.match(/^- f\d+\\\.ts$/gm)).toHaveLength(MAX_ROWS);
    expect(text).toContain("…and 1 more.");
  });
});

describe("escapeMarkdown", () => {
  it.each([
    ["a | b", "a \\| b"],
    ["<img src=x onerror=alert(1)>", "\\<img src\\=x onerror\\=alert\\(1\\)\\>"],
    ["**bold** [link](http://x)", "\\*\\*bold\\*\\* \\[link\\]\\(http\\:\\/\\/x\\)"],
    ["two\nlines\r\nhere", "two lines here"],
    ["back\\slash `code`", "back\\\\slash \\`code\\`"],
    ["plain words 123 é", "plain words 123 é"],
  ])("%j → %j", (text, expected) => {
    expect(escapeMarkdown(text)).toBe(expected);
  });
});
