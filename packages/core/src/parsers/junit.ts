import type { Attempt, AttemptOutcome, TestIdentity, TestReport } from "../model.js";
import { isAbsolutePath, relativeToRepo } from "./repo-path.js";
import { type ParseResult, parsed, reject, unexpected } from "./result.js";
import { parseXmlDocument, type XmlElement } from "./xml.js";

export interface JunitXmlOptions {
  /** Absolute path of the repository root, to make absolute `file` attributes relative. */
  readonly repoRoot: string;
  /**
   * Framework name for test identities, since JUnit XML doesn't say which tool wrote it.
   * Default `junit`.
   */
  readonly framework?: string;
}

/**
 * Parses JUnit XML as most tools write it. Each `<testcase>` becomes one test with one attempt:
 *
 * - identity: `classname` is the suite, `name` the name, and `file` (if present) the file;
 * - outcome: `<error>` → errored, else `<failure>` → failed, else `<skipped>` → skipped, else
 *   passed;
 * - duration: `time`, in seconds. A value that isn't a plain non-negative number is dropped
 *   rather than failing the report: dozens of tools write JUnit, and durations aren't needed to
 *   classify a test.
 *
 * Testcases with the same identity are kept apart, not merged into one test's attempts: in
 * generic JUnit they may be distinct tests. Retries are visible only through a dialect that
 * knows how its tool records them. Failure text is never read (ADR-0002).
 */
export function parseJunitXml(text: string, options: JunitXmlOptions): ParseResult {
  const framework = options.framework ?? "junit";
  return parseJunit(text, ({ element, name }) => {
    const classname = element.attributes.get("classname") ?? "";
    const identity = { framework, suite: classname === "" ? [] : [classname], name };
    const file = repoFile(element.attributes.get("file"), options.repoRoot);
    return file === undefined ? identity : { ...identity, file };
  });
}

/** A `<testcase>` handed to a dialect. */
export interface Testcase {
  readonly element: XmlElement;
  /** The `name` attribute, which every testcase must have. */
  readonly name: string;
  /** What the element itself says about how the test went. */
  readonly attempt: Attempt;
  /** Path of the `<testsuite>` the testcase is directly in, such as `/testsuites/testsuite[2]`. */
  readonly suite: string;
}

/**
 * Parses a JUnit report in which every testcase is one test with one attempt, letting the dialect
 * decide its identity. Everything else (structure, outcomes, durations, errors) is the same.
 */
export function parseJunit(
  text: string,
  identify: (testcase: Testcase) => TestIdentity,
): ParseResult {
  return parseTestcases(text, (testcases) => ({
    tests: testcases.map((testcase) => ({
      identity: identify(testcase),
      attempts: [testcase.attempt],
    })),
    failedFiles: [],
  }));
}

/** Parses a JUnit report, letting the dialect decide what its testcases, in order, mean. */
export function parseTestcases(
  text: string,
  read: (testcases: readonly Testcase[]) => TestReport,
): ParseResult {
  const xml = parseXmlDocument(text);
  if (!xml.ok) return xml;
  return parsed(() => read(testcasesIn(xml.root)));
}

/**
 * A `file` attribute as a repository-relative path. A relative path is taken to be relative to
 * the repository root already; an absolute one must lie inside it.
 */
export function repoFile(file: string | undefined, repoRoot: string): string | undefined {
  if (file === undefined || file.trim() === "") return undefined;
  if (!isAbsolutePath(file)) return file;
  return relativeToRepo(repoRoot, file) ?? reject({ kind: "outside-repo", file });
}

function testcasesIn(root: XmlElement): Testcase[] {
  if (root.name !== "testsuites" && root.name !== "testsuite") {
    unexpected(`/${root.name}`, "a <testsuites> or <testsuite> root element");
  }
  const testcases: Testcase[] = [];
  collect(root, `/${root.name}`, testcases);
  return testcases;
}

/** Adds the testcases in `suite`, and in suites nested in it, to `testcases` in document order. */
function collect(suite: XmlElement, path: string, testcases: Testcase[]): void {
  const seen = new Map<string, number>();
  for (const child of suite.children) {
    // Paths count same-named siblings from 1, as XPath does: /testsuites/testsuite[2].
    const index = (seen.get(child.name) ?? 0) + 1;
    seen.set(child.name, index);
    const childPath = `${path}/${child.name}[${index}]`;
    if (child.name === "testsuite") collect(child, childPath, testcases);
    else if (child.name === "testcase") testcases.push(readTestcase(child, childPath, path));
  }
}

function readTestcase(element: XmlElement, path: string, suite: string): Testcase {
  const name = element.attributes.get("name") ?? unexpected(`${path}/@name`, "an attribute");
  const outcome = outcomeOfTestcase(element);
  const durationMs = millisecondsOf(element.attributes.get("time"));
  const attempt = durationMs === undefined ? { outcome } : { outcome, durationMs };
  return { element, name, attempt, suite };
}

function outcomeOfTestcase(testcase: XmlElement): AttemptOutcome {
  const children = new Set(testcase.children.map((child) => child.name));
  if (children.has("error")) return "errored";
  if (children.has("failure")) return "failed";
  if (children.has("skipped")) return "skipped";
  return "passed";
}

/** `time` in seconds as milliseconds, rounded to the microsecond; `undefined` if unreadable. */
function millisecondsOf(time: string | undefined): number | undefined {
  if (time === undefined || !/^\d+(\.\d+)?([eE][-+]?\d+)?$/.test(time.trim())) return undefined;
  return Math.round(Number(time) * 1e6) / 1e3;
}
