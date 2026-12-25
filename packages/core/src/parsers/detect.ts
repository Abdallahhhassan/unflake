import { assertNever } from "../assert.js";
import { parseJunitXml } from "./junit.js";
import { parsePlaywrightJson } from "./playwright-json.js";
import { parsePytestJunit } from "./pytest-junit.js";
import type { ParseResult } from "./result.js";
import { parseVitestJson } from "./vitest-json.js";
import { parseVitestJunit } from "./vitest-junit.js";

/** The report formats Unflake reads. */
export const REPORT_FORMATS = [
  "junit",
  "vitest-junit",
  "vitest-json",
  "playwright-json",
  "pytest-junit",
] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];

export interface ReportOptions {
  /** Absolute path of the repository root. */
  readonly repoRoot: string;
  /** Vitest's `root`, for the Vitest JUnit dialect. Defaults to `repoRoot`. */
  readonly vitestRoot?: string;
}

/** How far into a report detection looks. Every format announces itself well before this. */
const HEAD = 4096;
const BYTE_ORDER_MARK = String.fromCodePoint(0xfeff);

/**
 * Recognizes a report's format from its first few kilobytes, without parsing it:
 *
 * - XML is JUnit. It's Vitest's dialect when the `<testsuites>` root is named `vitest tests`, as
 *   Vitest 5 names it, and pytest's when the root is named `pytest tests`, as pytest 8.4 and 9
 *   name it, or the first `<testsuite>` is named `pytest`, pytest's default in every version.
 * - JSON whose first key is `config` is Playwright's; `numTotalTestSuites`, Vitest's.
 *
 * Returns `undefined` for anything else. A caller that knows better can pass a format to
 * {@link parseReport} directly.
 */
export function detectFormat(text: string): ReportFormat | undefined {
  const start = text.slice(0, HEAD);
  const head = (start.startsWith(BYTE_ORDER_MARK) ? start.slice(1) : start).trimStart();
  if (head.startsWith("<")) {
    const root = firstTag(head, "<testsuites");
    if (root.includes('name="vitest tests"')) return "vitest-junit";
    if (root.includes('name="pytest tests"')) return "pytest-junit";
    // pytest writes the name first, so a `>` in a later attribute doesn't matter.
    if (firstTag(head, "<testsuite ").startsWith('<testsuite name="pytest"')) return "pytest-junit";
    return "junit";
  }
  if (/^\{\s*"config"\s*:/.test(head)) return "playwright-json";
  if (/^\{\s*"numTotalTestSuites"\s*:/.test(head)) return "vitest-json";
  return undefined;
}

/**
 * The first tag that starts with `opening`, up to its first `>`, or an empty string. String
 * search, so no regex can backtrack.
 */
function firstTag(head: string, opening: string): string {
  const start = head.indexOf(opening);
  if (start === -1) return "";
  const end = head.indexOf(">", start);
  return end === -1 ? "" : head.slice(start, end);
}

/** Parses a report in a known format. */
export function parseReport(
  text: string,
  format: ReportFormat,
  options: ReportOptions,
): ParseResult {
  switch (format) {
    case "junit":
      return parseJunitXml(text, { repoRoot: options.repoRoot });
    case "vitest-junit":
      return parseVitestJunit(text, options);
    case "vitest-json":
      return parseVitestJson(text, { repoRoot: options.repoRoot });
    case "playwright-json":
      return parsePlaywrightJson(text, { repoRoot: options.repoRoot });
    case "pytest-junit":
      return parsePytestJunit(text, { repoRoot: options.repoRoot });
    default:
      return assertNever(format);
  }
}
