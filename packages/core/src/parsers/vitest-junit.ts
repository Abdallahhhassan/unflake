import type { TestIdentity } from "../model.js";
import { parseJunit } from "./junit.js";
import { isAbsolutePath, relativeToRepo, withoutTrailingSlashes } from "./repo-path.js";
import { type ParseResult, reject } from "./result.js";

export interface VitestJunitOptions {
  /** Absolute path of the repository root. */
  readonly repoRoot: string;
  /**
   * Absolute path of Vitest's `root`, where its config usually lives. Vitest writes file paths
   * relative to it. Defaults to `repoRoot`.
   */
  readonly vitestRoot?: string;
  /** Vitest's `ancestorSeparator` reporter option. Defaults to Vitest's own, `" > "`. */
  readonly ancestorSeparator?: string;
}

/** The suite and classname Vitest gives errors that happened outside any test. */
const UNHANDLED_ERRORS = "vitest unhandled errors";

/**
 * Parses a report from Vitest's `junit` reporter (checked against Vitest 5.1.2), so that each
 * test gets the same identity, and so the same ID, as in Vitest's JSON report:
 *
 * - the suite path is split back out of `name`, where Vitest joins it with `ancestorSeparator`.
 *   A title that itself contains the separator is split too: JUnit can't tell them apart;
 * - the file comes from the `file` attribute, or else from `classname` (Vitest's default),
 *   relative to `vitestRoot`.
 *
 * Vitest also writes testcases that aren't tests. A failing `beforeAll` or `afterAll` becomes a
 * failed testcase named after its suite, and a file that failed to load one named after the
 * file; both are kept as failures. An unhandled error becomes an errored testcase named
 * `<title>: <message>`; only the title is kept, since the message is failure output (ADR-0002).
 *
 * Retry flakes are invisible here: JUnit records only a test's final result. Prefer the JSON
 * reporter (see `fixtures/README.md`).
 */
export function parseVitestJunit(text: string, options: VitestJunitOptions): ParseResult {
  const separator = options.ancestorSeparator ?? " > ";
  const vitestRoot = withoutTrailingSlashes(options.vitestRoot ?? options.repoRoot);

  // Vitest's paths are relative to its root, so they're resolved from there rather than
  // taken as repository-relative.
  const fileOf = (path: string | undefined): string | undefined => {
    if (path === undefined || path === "") return undefined;
    const absolute = isAbsolutePath(path) ? path : `${vitestRoot}/${path}`;
    return (
      relativeToRepo(options.repoRoot, absolute) ?? reject({ kind: "outside-repo", file: absolute })
    );
  };

  return parseJunit(text, ({ element, name }): TestIdentity => {
    const classname = element.attributes.get("classname");
    const fileAttribute = element.attributes.get("file");

    if (classname === UNHANDLED_ERRORS) {
      const identity = { framework: "vitest", suite: [UNHANDLED_ERRORS], name: titleOf(name) };
      const file = fileOf(fileAttribute);
      return file === undefined ? identity : { ...identity, file };
    }

    const cut = name.lastIndexOf(separator);
    const identity = {
      framework: "vitest",
      suite: cut === -1 ? [] : name.slice(0, cut).split(separator),
      name: cut === -1 ? name : name.slice(cut + separator.length),
    };
    const file = fileOf(fileAttribute ?? classname);
    return file === undefined ? identity : { ...identity, file };
  });
}

/** `Unhandled Rejection: <message>` → `Unhandled Rejection`. */
const titleOf = (name: string): string => name.replace(/: [\s\S]*$/, "");
