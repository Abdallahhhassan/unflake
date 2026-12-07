/**
 * Turns an absolute path from a test report into a path relative to the repository root, as
 * test identities need. Returns `undefined` when the path is not inside the root.
 *
 * Both paths are compared in one spelling: `\` becomes `/` and a Windows drive letter becomes
 * upper case, because frameworks and CI runners disagree on both (Vitest writes `C:/work/...`
 * where a runner's workspace may be `c:\work\...`). Nothing else is case-folded, since other
 * path segments may be case-sensitive.
 */
export function relativeToRepo(repoRoot: string, path: string): string | undefined {
  const prefix = `${withoutTrailingSlashes(unify(repoRoot))}/`;
  const file = unify(path);
  if (!file.startsWith(prefix) || file.length === prefix.length) return undefined;
  return file.slice(prefix.length);
}

/**
 * `path` resolved against the absolute `directory`, with `/` separators: `.` segments and empty
 * ones are dropped, and `..` removes the segment before it, but never the root. An absolute
 * `path` is returned unchanged.
 *
 * Reports give paths relative to a directory of their own, such as Playwright's `rootDir`, and a
 * project's tests can sit beside it (`../tests/a.spec.ts`). Test identities keep `..` as written
 * (ADR-0005), so it has to be resolved here.
 */
export function resolvePath(directory: string, path: string): string {
  if (isAbsolutePath(path)) return path;
  const segments = withoutTrailingSlashes(directory).split(/[\\/]/);
  for (const segment of path.split(/[\\/]/)) {
    if (segment === "" || segment === ".") continue;
    if (segment !== "..") segments.push(segment);
    else if (segments.length > 1) segments.pop();
  }
  return segments.length === 1 ? `${segments[0]}/` : segments.join("/");
}

/** Whether `path` is absolute on POSIX (`/a`) or Windows (`C:\a`, `C:/a`, `\\server\a`). */
export const isAbsolutePath = (path: string): boolean => /^(?:[A-Za-z]:)?[\\/]/.test(path);

/**
 * `path` without trailing `/` or `\`. A loop rather than a regex: `/[\\/]+$/` backtracks
 * quadratically on a long run of slashes that isn't at the end (CodeQL js/polynomial-redos).
 */
export function withoutTrailingSlashes(path: string): string {
  let end = path.length;
  while (end > 0 && (path.charAt(end - 1) === "/" || path.charAt(end - 1) === "\\")) end -= 1;
  return path.slice(0, end);
}

function unify(path: string): string {
  const slashed = path.replaceAll("\\", "/");
  return /^[a-z]:/.test(slashed) ? slashed.charAt(0).toUpperCase() + slashed.slice(1) : slashed;
}
