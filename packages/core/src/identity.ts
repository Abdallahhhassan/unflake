import type { TestIdentity } from "./model.js";
import { sha256Hex } from "./sha256.js";

declare const testIdBrand: unique symbol;

/**
 * A test's stable ID: 32 lowercase hex characters (128 bits of SHA-256).
 *
 * The same test gets the same ID across runs, machines, operating systems and report formats,
 * so history can be keyed by it. {@link testIdOf} makes one; {@link isTestId} checks text that
 * claims to be one.
 */
export type TestId = string & { readonly [testIdBrand]: true };

/** Whether `value` has the shape of a test ID. It can't say whether any test has that ID. */
export const isTestId = (value: string): value is TestId => /^[0-9a-f]{32}$/.test(value);

/**
 * Prefix hashed into every ID. Changing any normalization rule or the key layout changes IDs and
 * orphans stored history, so it needs a new scheme version. See docs/adr/0005-test-identity.md.
 */
const SCHEME = "unflake/test-id/v1";

/** NFC, every whitespace run (tabs, newlines, Unicode spaces) as one space, then trimmed. */
const normalizeText = (text: string): string => text.normalize("NFC").replace(/\s+/g, " ").trim();

/**
 * Forward slashes only; each segment trimmed; empty and `.` segments dropped. A leading `/`
 * survives, so an absolute path stays absolute; making paths repository-relative is the report
 * adapter's job. Returns `undefined` when nothing is left, so "no file" has one representation.
 *
 * Segments are trimmed one by one, not just the whole path: otherwise `". \"` would keep a
 * `". "` segment that a second pass drops, and normalizing would not be idempotent.
 */
function normalizeFile(file: string): string | undefined {
  const unified = file.normalize("NFC").trim().replaceAll("\\", "/");
  const segments = unified
    .split("/")
    .map((segment) => segment.trim())
    .filter((segment) => segment !== "" && segment !== ".");
  if (segments.length === 0) return undefined;
  return (unified.startsWith("/") ? "/" : "") + segments.join("/");
}

/**
 * Puts an identity into the canonical form its ID is computed from.
 *
 * - `framework`: lowercase, whitespace normalized.
 * - `file`: see {@link normalizeFile}; dropped when empty.
 * - `suite`: each segment whitespace normalized; empty segments dropped.
 * - `name`: whitespace normalized. Case is kept, and so are parameters such as `[1-2]`,
 *   because each parameterized case can flake on its own.
 *
 * Idempotent: normalizing a normalized identity changes nothing.
 */
export function normalizeIdentity(identity: TestIdentity): TestIdentity {
  const file = identity.file === undefined ? undefined : normalizeFile(identity.file);
  return {
    framework: normalizeText(identity.framework.toLowerCase()),
    ...(file === undefined ? {} : { file }),
    suite: identity.suite.map(normalizeText).filter((segment) => segment !== ""),
    name: normalizeText(identity.name),
  };
}

/**
 * Computes a test's stable ID from its normalized identity.
 *
 * The hashed key is a JSON array, so segment boundaries survive: suite `["a > b"]` and suite
 * `["a", "b"]` are different tests.
 */
export function testIdOf(identity: TestIdentity): TestId {
  const { framework, file, suite, name } = normalizeIdentity(identity);
  const key = JSON.stringify([SCHEME, framework, file ?? null, suite, name]);
  return sha256Hex(key).slice(0, 32) as TestId;
}
