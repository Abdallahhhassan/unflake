import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type {
  AttemptOutcome,
  Digest,
  DigestResult,
  ParseError,
  TestCaseResult,
  TestReport,
} from "../src/index.js";
import {
  mergeReports,
  PARSER_VERSION,
  parsePlaywrightJson,
  readDigest,
  testIdOf,
  toDigest,
} from "../src/index.js";

const test = (name: string, [first, ...rest]: [AttemptOutcome, ...AttemptOutcome[]]) => ({
  identity: { framework: "vitest", file: "src/cart.test.ts", suite: ["cart"], name },
  attempts: [
    { outcome: first },
    ...rest.map((outcome) => ({ outcome })),
  ] satisfies TestCaseResult["attempts"],
});

const report = (tests: TestCaseResult[], failedFiles: string[] = []): TestReport => ({
  tests,
  failedFiles,
});

function digestOf(result: DigestResult): Digest {
  if (!result.ok) throw new Error(`Expected a digest, got ${JSON.stringify(result.error)}`);
  return result.digest;
}

function errorOf(result: DigestResult): ParseError {
  if (result.ok) throw new Error("Expected an error, got a digest");
  return result.error;
}

describe("mergeReports", () => {
  it("concatenates a test's attempts across reports, in report order", () => {
    const merged = mergeReports([
      report([test("adds", ["failed"]), test("removes", ["passed"])]),
      report([test("adds", ["passed"]), test("totals", ["skipped"])]),
    ]);
    expect(merged.tests.map((t) => [t.identity.name, t.attempts.map((a) => a.outcome)])).toEqual([
      ["adds", ["failed", "passed"]],
      ["removes", ["passed"]],
      ["totals", ["skipped"]],
    ]);
  });

  it("merges identities that differ only in spelling, keeping the normalized one", () => {
    const windows: TestCaseResult = {
      identity: { framework: "Vitest", file: "src\\cart.test.ts", suite: [" cart "], name: "adds" },
      attempts: [{ outcome: "failed" }],
    };
    const merged = mergeReports([report([windows]), report([test("adds", ["passed"])])]);
    expect(merged.tests).toEqual([
      {
        identity: { framework: "vitest", file: "src/cart.test.ts", suite: ["cart"], name: "adds" },
        attempts: [{ outcome: "failed" }, { outcome: "passed" }],
      },
    ]);
  });

  it("lists each failed file once, in report order", () => {
    const merged = mergeReports([report([], ["b.ts", "a.ts"]), report([], ["c.ts", "b.ts"])]);
    expect(merged.failedFiles).toEqual(["b.ts", "a.ts", "c.ts"]);
  });

  it("returns an empty report for no reports", () => {
    expect(mergeReports([])).toEqual({ tests: [], failedFiles: [] });
  });
});

describe("toDigest", () => {
  const run = { repository: "acme/shop", runId: "123", runAttempt: 2, job: "test" };

  it("describes the reports in schema v1, with each test's ID", () => {
    const digest = toDigest(
      [report([test("adds", ["failed", "passed"])], ["src/broken.test.ts"])],
      run,
    );
    const identity = {
      framework: "vitest",
      file: "src/cart.test.ts",
      suite: ["cart"],
      name: "adds",
    };
    expect(digest).toEqual({
      schemaVersion: 1,
      parserVersion: PARSER_VERSION,
      run,
      tests: [
        {
          id: testIdOf(identity),
          identity,
          attempts: [{ outcome: "failed" }, { outcome: "passed" }],
        },
      ],
      failedFiles: ["src/broken.test.ts"],
    });
  });

  it("has an empty run when none is given", () => {
    expect(toDigest([]).run).toEqual({});
  });

  it("carries the Playwright fixture through without failure output (ADR-0002)", () => {
    const text = readFileSync(
      new URL("../../../fixtures/reports/playwright/basic.json", import.meta.url),
      "utf8",
    );
    const parsed = parsePlaywrightJson(text, { repoRoot: "<repo>" });
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.error));
    const digest = toDigest([parsed.report]);
    expect(digest.tests).toHaveLength(11);
    expect(digest.tests.every((t) => t.id === testIdOf(t.identity))).toBe(true);
    expect(JSON.stringify(digest)).not.toContain("Object.is equality");
  });
});

describe("PARSER_VERSION", () => {
  it("is @unflake/core's package version", () => {
    const manifest = JSON.parse(
      readFileSync(new URL("../package.json", import.meta.url), "utf8"),
    ) as { version: string };
    expect(PARSER_VERSION).toBe(manifest.version);
  });
});

describe("readDigest", () => {
  const valid = toDigest([report([test("adds", ["failed", "passed"])], ["src/broken.test.ts"])], {
    repository: "acme/shop",
    commit: "abc123",
    ref: "refs/pull/7/merge",
    runId: "123",
    runAttempt: 1,
    job: "test",
    pullRequest: 7,
  });
  const text = (changes: Record<string, unknown> = {}) => JSON.stringify({ ...valid, ...changes });
  const [validTest] = valid.tests;
  const withTest = (changes: Record<string, unknown>) =>
    text({ tests: [{ ...validTest, ...changes }] });

  it("reads back what toDigest wrote", () => {
    expect(digestOf(readDigest(text()))).toEqual(valid);
  });

  it("ignores fields it doesn't know, so v1 can grow", () => {
    const digest = digestOf(
      readDigest(text({ uploadedBy: "cli", run: { ...valid.run, os: "linux" } })),
    );
    expect(digest).toEqual(valid);
  });

  it("accepts a digest with no run details, tests or failed files", () => {
    const empty = JSON.stringify({
      schemaVersion: 1,
      parserVersion: "0.1.0",
      run: {},
      tests: [],
      failedFiles: [],
    });
    expect(digestOf(readDigest(empty))).toEqual(JSON.parse(empty));
  });

  it("keeps a test without a file", () => {
    const identity = { framework: "go", suite: [], name: "TestTotal" };
    const digest = text({
      tests: [{ id: testIdOf(identity), identity, attempts: [{ outcome: "passed" }] }],
    });
    expect(digestOf(readDigest(digest)).tests[0]?.identity).toEqual(identity);
  });

  const identity = (changes: Record<string, unknown>) => {
    const changed = { ...validTest?.identity, ...changes };
    return withTest({ identity: changed, id: validTest?.id });
  };

  it.each<[string, string, ParseError]>([
    ["an object", "[]", { kind: "shape", path: "$", expected: "an object" }],
    [
      "another schema version",
      text({ schemaVersion: 2 }),
      { kind: "shape", path: "$.schemaVersion", expected: "1" },
    ],
    [
      "no parser version",
      text({ parserVersion: undefined }),
      { kind: "shape", path: "$.parserVersion", expected: "a string" },
    ],
    ["no run", text({ run: null }), { kind: "shape", path: "$.run", expected: "an object" }],
    [
      "a repository that isn't a string",
      text({ run: { repository: 7 } }),
      { kind: "shape", path: "$.run.repository", expected: "a string" },
    ],
    [
      "a run attempt of zero",
      text({ run: { runAttempt: 0 } }),
      { kind: "shape", path: "$.run.runAttempt", expected: "a positive integer" },
    ],
    [
      "a fractional pull request number",
      text({ run: { pullRequest: 1.5 } }),
      { kind: "shape", path: "$.run.pullRequest", expected: "a positive integer" },
    ],
    ["no tests", text({ tests: {} }), { kind: "shape", path: "$.tests", expected: "an array" }],
    [
      "an ID that isn't the identity's",
      withTest({ id: "0".repeat(32) }),
      { kind: "shape", path: "$.tests[0].id", expected: "the ID of its identity" },
    ],
    [
      "an identity that isn't normalized",
      identity({ framework: "Vitest" }),
      {
        kind: "shape",
        path: "$.tests[0].identity",
        expected: "a normalized identity (ADR-0005)",
      },
    ],
    [
      "a suite that isn't an array of strings",
      identity({ suite: ["cart", 1] }),
      { kind: "shape", path: "$.tests[0].identity.suite[1]", expected: "a string" },
    ],
    [
      "a file that isn't a string",
      identity({ file: null }),
      { kind: "shape", path: "$.tests[0].identity.file", expected: "a string" },
    ],
    [
      "a test listed twice",
      text({ tests: [validTest, validTest] }),
      { kind: "shape", path: "$.tests[1].id", expected: "an ID not already in the digest" },
    ],
    [
      "a test with no attempts",
      withTest({ attempts: [] }),
      { kind: "shape", path: "$.tests[0].attempts", expected: "a non-empty array" },
    ],
    [
      "an unknown outcome",
      withTest({ attempts: [{ outcome: "flaky" }] }),
      {
        kind: "shape",
        path: "$.tests[0].attempts[0].outcome",
        expected: 'one of "passed", "failed", "errored", "skipped"',
      },
    ],
    [
      "a negative duration",
      withTest({ attempts: [{ outcome: "passed", durationMs: -1 }] }),
      {
        kind: "shape",
        path: "$.tests[0].attempts[0].durationMs",
        expected: "a non-negative number",
      },
    ],
    [
      "a failed file that isn't a string",
      text({ failedFiles: [3] }),
      { kind: "shape", path: "$.failedFiles[0]", expected: "a string" },
    ],
  ])("rejects %s", (_label, input, expected) => {
    expect(errorOf(readDigest(input))).toEqual(expected);
  });

  it("rejects text that isn't JSON without quoting it", () => {
    expect(errorOf(readDigest("secret-token"))).toEqual({
      kind: "syntax",
      message: "not valid JSON",
    });
  });
});
