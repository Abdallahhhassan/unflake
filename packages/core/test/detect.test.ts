import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { ReportFormat } from "../src/index.js";
import { detectFormat, parseReport, summarize } from "../src/index.js";

const fixture = (path: string) =>
  readFileSync(new URL(`../../../fixtures/reports/${path}`, import.meta.url), "utf8");

describe("detectFormat", () => {
  it.each<[string, ReportFormat]>([
    ["vitest/basic.json", "vitest-json"],
    ["vitest/basic.junit.xml", "vitest-junit"],
    ["playwright/basic.json", "playwright-json"],
    ["playwright/load-error.json", "playwright-json"],
    ["pytest/basic.junit.xml", "pytest-junit"],
    ["pytest/load-error.junit.xml", "pytest-junit"],
  ])("recognizes the %s fixture as %s", (path, expected) => {
    expect(detectFormat(fixture(path))).toBe(expected);
  });

  it.each<[string, string, ReportFormat | undefined]>([
    [
      "JUnit XML from another framework",
      '<?xml version="1.0"?><testsuites name="pytest">',
      "junit",
    ],
    [
      "JUnit XML with a lone testsuite",
      "<testsuite name='a'><testcase name='b'/></testsuite>",
      "junit",
    ],
    // Biome rewrites a \u escape as the character itself, which would be invisible here.
    [
      "a byte-order mark and whitespace",
      `${String.fromCodePoint(0xfeff)}\n  <testsuites name="vitest tests">`,
      "vitest-junit",
    ],
    [
      "Vitest's name on a later element only",
      '<testsuites><testsuite name="vitest tests">',
      "junit",
    ],
    ["an unclosed root tag", '<testsuites name="vitest tests"', "junit"],
    [
      "pytest 7, whose root has no name",
      '<?xml version="1.0" encoding="utf-8"?><testsuites><testsuite name="pytest" errors="0">',
      "pytest-junit",
    ],
    [
      "pytest with a suite name of its own",
      '<testsuites name="pytest tests"><testsuite name="backend">',
      "pytest-junit",
    ],
    [
      "a suite that only mentions pytest",
      '<testsuites><testsuite name="pytest-like" hostname="pytest">',
      "junit",
    ],
    ["an unclosed suite tag", '<testsuites><testsuite name="pytest"', "junit"],
    ["Vitest JSON", '{"numTotalTestSuites":1,"testResults":[]}', "vitest-json"],
    ["Playwright JSON", '{\n  "config": {\n    "rootDir": "/repo"', "playwright-json"],
    ["some other JSON", '{"tests": []}', undefined],
    ["a JSON array", "[]", undefined],
    ["plain text", "PASS src/a.test.ts", undefined],
    ["an empty file", "", undefined],
  ])("%s → %s", (_label, text, expected) => {
    expect(detectFormat(text)).toBe(expected);
  });

  it("looks only at the start of the text", () => {
    const late = `${" ".repeat(10_000)}<testsuites name="vitest tests">`;
    expect(detectFormat(late)).toBeUndefined();
  });
});

describe("parseReport", () => {
  it.each<[string, ReportFormat, number]>([
    ["vitest/basic.json", "vitest-json", 8],
    ["vitest/basic.junit.xml", "vitest-junit", 8],
    ["vitest/basic.junit.xml", "junit", 8],
    ["playwright/basic.json", "playwright-json", 11],
  ])("parses %s as %s", (path, format, total) => {
    const result = parseReport(fixture(path), format, { repoRoot: "<repo>" });
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    expect(summarize(result.report.tests).total).toBe(total);
  });

  it("passes Vitest's root on to the Vitest JUnit dialect", () => {
    const options = { repoRoot: "<repo>", vitestRoot: "<repo>/fixtures/sources/vitest-basic" };
    const result = parseReport(fixture("vitest/basic.junit.xml"), "vitest-junit", options);
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    expect(result.report.tests[0]?.identity.file).toBe(
      "fixtures/sources/vitest-basic/sample.test.ts",
    );
  });

  it("reports a parse error from the chosen parser", () => {
    expect(parseReport("{}", "playwright-json", { repoRoot: "/repo" })).toEqual({
      ok: false,
      error: { kind: "shape", path: "$.config", expected: "an object" },
    });
  });
});
