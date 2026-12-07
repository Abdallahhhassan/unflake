import type { Digest, DigestTest, ParseError } from "@unflake/core";
import { testIdOf } from "@unflake/core";
import { describe, expect, it } from "vitest";
import { describeError, renderSummary } from "../src/render.js";

const test = (
  file: string | undefined,
  suite: string[],
  name: string,
  outcomes: DigestTest["attempts"][number]["outcome"][],
): DigestTest => {
  const identity =
    file === undefined
      ? { framework: "vitest", suite, name }
      : { framework: "vitest", file, suite, name };
  const [first = "passed", ...rest] = outcomes;
  return {
    id: testIdOf(identity),
    identity,
    attempts: [{ outcome: first }, ...rest.map((outcome) => ({ outcome }))],
  };
};

const digest = (tests: DigestTest[], failedFiles: string[] = []): Digest => ({
  schemaVersion: 1,
  parserVersion: "0.0.0",
  run: {},
  tests,
  failedFiles,
});

describe("renderSummary", () => {
  it("lists failed tests, then flaky ones, grouped by file, then failed files", () => {
    const text = renderSummary(
      digest(
        [
          test("src/cart.test.ts", ["cart"], "adds", ["passed"]),
          test("src/cart.test.ts", ["cart"], "removes", ["failed"]),
          test("src/pay.test.ts", [], "charges", ["failed", "passed"]),
          test("src/cart.test.ts", ["cart", "totals"], "rounds", ["errored", "failed", "errored"]),
          test("src/pay.test.ts", ["refunds"], "settles", ["skipped"]),
        ],
        ["src/broken.test.ts"],
      ),
      2,
    );
    expect(text).toBe(
      [
        "Read 2 reports: 5 tests, 1 passed, 2 failed, 1 flaky, 1 skipped.",
        "",
        "Failed (2)",
        "  src/cart.test.ts",
        "    cart > removes  [failed]",
        "    cart > totals > rounds  [errored, failed, errored]",
        "",
        "Flaky: failed, then passed, in this run (1)",
        "  src/pay.test.ts",
        "    charges  [failed, passed]",
        "",
        "Failed outside any test (1)",
        "  src/broken.test.ts",
        "",
      ].join("\n"),
    );
  });

  it("says so when nothing failed or flaked", () => {
    expect(renderSummary(digest([test("a.test.ts", [], "a", ["passed"])]), 1)).toBe(
      "Read 1 report: 1 test, 1 passed, 0 failed, 0 flaky, 0 skipped.\n\nNo failed or flaky tests.\n",
    );
  });

  it("groups tests without a file together", () => {
    const text = renderSummary(digest([test(undefined, ["pkg"], "TestTotal", ["failed"])]), 1);
    expect(text).toContain("  (no file)\n    pkg > TestTotal  [failed]\n");
  });
});

describe("describeError", () => {
  it.each<[ParseError, string]>([
    [{ kind: "syntax", message: "not valid JSON" }, "not valid JSON"],
    [
      { kind: "syntax", message: "Missing end tag", line: 2, column: 14 },
      "Missing end tag (line 2, column 14)",
    ],
    [{ kind: "doctype" }, "it declares a DOCTYPE, which Unflake refuses for safety"],
    [{ kind: "shape", path: "$.config", expected: "an object" }, "expected an object at $.config"],
    [
      { kind: "outside-repo", file: "/elsewhere/a.test.ts" },
      "test file /elsewhere/a.test.ts is outside the repository; set --repo-root",
    ],
  ])("%j → %s", (error, expected) => {
    expect(describeError(error)).toBe(expected);
  });
});
