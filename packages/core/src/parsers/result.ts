import type { TestReport } from "../model.js";

/** Why a report could not be parsed. Parsers return it instead of throwing. */
export type ParseError =
  /** The text isn't well-formed, e.g. truncated. `message` comes from the underlying parser. */
  | { readonly kind: "syntax"; readonly message: string }
  /**
   * The text is well-formed but isn't the expected report format. `path` points at the first
   * value that doesn't fit, e.g. `$.testResults[0].status`.
   */
  | { readonly kind: "shape"; readonly path: string; readonly expected: string }
  /** A test file lies outside the repository root, so it has no repository-relative path. */
  | { readonly kind: "outside-repo"; readonly file: string };

export type ParseResult =
  | { readonly ok: true; readonly report: TestReport }
  | { readonly ok: false; readonly error: ParseError };
