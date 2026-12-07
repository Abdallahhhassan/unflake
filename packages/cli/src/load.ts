import { existsSync } from "node:fs";
import { glob, readFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import {
  detectFormat,
  type ParseError,
  parseReport,
  type ReportFormat,
  type TestReport,
} from "@unflake/core";
import { describeError } from "./render.js";

export interface LoadOptions {
  /** Directory the patterns are relative to. */
  readonly cwd: string;
  /** Absolute repository root, so test files become repository-relative. */
  readonly repoRoot: string;
  /** Read every file in this format instead of recognizing each one. */
  readonly format?: ReportFormat | undefined;
  /** Vitest's root, for Vitest JUnit reports, when it isn't the repository root. */
  readonly vitestRoot?: string | undefined;
}

/** Why a matched file added nothing. Only `unrecognized` is expected: a glob can be broad. */
export type LoadProblem =
  | { readonly kind: "unopenable"; readonly file: string; readonly code: string }
  | { readonly kind: "unrecognized"; readonly file: string }
  | {
      readonly kind: "unparsable";
      readonly file: string;
      readonly format: ReportFormat;
      readonly error: ParseError;
    };

export interface Loaded {
  /** Every file the patterns matched, relative to `cwd`, with forward slashes, sorted. */
  readonly files: readonly string[];
  /**
   * Patterns that matched no file. When each pattern names an expected report, an unmatched one
   * means tests that may not have run, which a gate must not mistake for tests that passed.
   */
  readonly unmatched: readonly string[];
  readonly reports: readonly TestReport[];
  readonly problems: readonly LoadProblem[];
}

/** Reads and parses every report the patterns match. It never throws for a bad report. */
export async function loadReports(
  patterns: readonly string[],
  options: LoadOptions,
): Promise<Loaded> {
  const { files, unmatched } = await expand(patterns, options.cwd);
  const reports: TestReport[] = [];
  const problems: LoadProblem[] = [];
  for (const file of files) {
    let text: string;
    try {
      text = await readFile(resolve(options.cwd, file), "utf8");
    } catch (error) {
      problems.push({ kind: "unopenable", file, code: errorCode(error) });
      continue;
    }
    const format = options.format ?? detectFormat(text);
    if (format === undefined) {
      problems.push({ kind: "unrecognized", file });
      continue;
    }
    const result = parseReport(text, format, {
      repoRoot: options.repoRoot,
      ...(options.vitestRoot === undefined ? {} : { vitestRoot: options.vitestRoot }),
    });
    if (result.ok) reports.push(result.report);
    else problems.push({ kind: "unparsable", file, format, error: result.error });
  }
  return { files, unmatched, reports, problems };
}

/** Whether a problem means a report was lost, rather than a file that was never a report. */
export const isLostReport = (problem: LoadProblem): boolean => problem.kind !== "unrecognized";

/** The problem in one line that names the file and quotes none of its contents. */
export function describeProblem(problem: LoadProblem): string {
  switch (problem.kind) {
    case "unopenable":
      return `couldn't open ${problem.file}: ${problem.code}`;
    case "unrecognized":
      return `skipped ${problem.file}: not a test report Unflake can read`;
    case "unparsable":
      return `couldn't read ${problem.file} as ${problem.format}: ${describeError(problem.error)}`;
    default:
      return assertNever(problem);
  }
}

/** The nearest directory at or above `cwd` with a `.git`, or `cwd` itself. */
export function findRepoRoot(cwd: string): string {
  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    if (existsSync(join(dir, ".git"))) return dir;
    if (dirname(dir) === dir) return resolve(cwd);
  }
}

/**
 * Everything but directories matching any of the patterns, each once, sorted so output doesn't
 * depend on the OS. Links are kept: a broken one is reported when it can't be read.
 */
async function expand(
  patterns: readonly string[],
  cwd: string,
): Promise<{ files: string[]; unmatched: string[] }> {
  const files = new Set<string>();
  const unmatched: string[] = [];
  for (const pattern of patterns) {
    let matched = false;
    for await (const entry of glob(pattern, { cwd, withFileTypes: true })) {
      if (entry.isDirectory()) continue;
      // Forward slashes on every OS, so messages and their order match across platforms.
      const path = relative(cwd, join(entry.parentPath, entry.name));
      files.add(path.split(sep).join("/"));
      matched = true;
    }
    if (!matched) unmatched.push(pattern);
  }
  return { files: [...files].sort(), unmatched };
}

const errorCode = (error: unknown): string =>
  error instanceof Error && "code" in error && typeof error.code === "string"
    ? error.code
    : "unknown error";

function assertNever(value: never): never {
  throw new Error(`Unhandled value: ${JSON.stringify(value)}`);
}
