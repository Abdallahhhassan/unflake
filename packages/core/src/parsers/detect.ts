import { assertNever } from "../assert.js";
import { parseJunitXml } from "./junit.js";
import { parsePlaywrightJson } from "./playwright-json.js";
import type { ParseResult } from "./result.js";
import { parseVitestJson } from "./vitest-json.js";
import { parseVitestJunit } from "./vitest-junit.js";

/** The report formats Unflake reads. */
export const REPORT_FORMATS = ["junit", "vitest-junit", "vitest-json", "playwright-json"] as const;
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
 * - XML is JUnit; Vitest's dialect when the `<testsuites>` root is named `vitest tests`, as
 *   Vitest 5 names it.
 * - JSON whose first key is `config` is Playwright's; `numTotalTestSuites`, Vitest's.
 *
 * Returns `undefined` for anything else. A caller that knows better can pass a format to
 * {@link parseReport} directly.
 */
export function detectFormat(text: string): ReportFormat | undefined {
  const start = text.slice(0, HEAD);
  const head = (start.startsWith(BYTE_ORDER_MARK) ? start.slice(1) : start).trimStart();
  if (head.startsWith("<")) return isVitestRoot(head) ? "vitest-junit" : "junit";
  if (/^\{\s*"config"\s*:/.test(head)) return "playwright-json";
  if (/^\{\s*"numTotalTestSuites"\s*:/.test(head)) return "vitest-json";
  return undefined;
}

/** Whether the first `<testsuites>` tag is Vitest's. String search, so no regex can backtrack. */
function isVitestRoot(head: string): boolean {
  const start = head.indexOf("<testsuites");
  if (start === -1) return false;
  const end = head.indexOf(">", start);
  if (end === -1) return false;
  const tag = head.slice(start, end);
  return tag.includes('name="vitest tests"');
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
    default:
      return assertNever(format);
  }
}
