import type { TestReport } from "../model.js";

/** Why a report could not be parsed. Parsers return it instead of throwing. */
export type ParseError =
  /**
   * The text isn't well-formed, e.g. truncated. `message` comes from the underlying parser; XML
   * errors also say where the problem is.
   */
  | {
      readonly kind: "syntax";
      readonly message: string;
      readonly line?: number;
      readonly column?: number;
    }
  /** The XML report declares a DOCTYPE, which is refused outright (ADR-0006). */
  | { readonly kind: "doctype" }
  /**
   * The text is well-formed but isn't the expected report format. `path` points at the first
   * value that doesn't fit: `$.testResults[0].status` in JSON, `/testsuites/testcase[2]/@name`
   * in XML.
   */
  | { readonly kind: "shape"; readonly path: string; readonly expected: string }
  /** A test file lies outside the repository root, so it has no repository-relative path. */
  | { readonly kind: "outside-repo"; readonly file: string };

export type ParseResult =
  | { readonly ok: true; readonly report: TestReport }
  | { readonly ok: false; readonly error: ParseError };

/**
 * Thrown inside a parser to abandon a report as soon as something doesn't fit. `parsed` turns it
 * back into a value, so it never escapes a parser.
 */
class ReportError extends Error {
  readonly detail: ParseError;
  constructor(detail: ParseError) {
    super(detail.kind);
    this.detail = detail;
  }
}

/** Abandons the report being parsed with `detail` as the reason. */
export function reject(detail: ParseError): never {
  throw new ReportError(detail);
}

/** Abandons the report because the value at `path` isn't `expected`. */
export function unexpected(path: string, expected: string): never {
  return reject({ kind: "shape", path, expected });
}

/** A value read from untrusted input, or why it couldn't be. */
export type Checked<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: ParseError };

/**
 * Runs `read` and returns its value, or the reason it called `reject`. Any other exception is a
 * bug, not bad input, so it propagates.
 */
export function checked<T>(read: () => T): Checked<T> {
  try {
    return { ok: true, value: read() };
  } catch (error) {
    if (error instanceof ReportError) return { ok: false, error: error.detail };
    throw error;
  }
}

/** {@link checked} for a parser: runs `read` and returns its report or the reason it rejected. */
export function parsed(read: () => TestReport): ParseResult {
  const result = checked(read);
  return result.ok ? { ok: true, report: result.value } : result;
}
