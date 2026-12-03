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
  const prefix = `${unify(repoRoot).replace(/\/+$/, "")}/`;
  const file = unify(path);
  if (!file.startsWith(prefix) || file.length === prefix.length) return undefined;
  return file.slice(prefix.length);
}

/** Whether `path` is absolute on POSIX (`/a`) or Windows (`C:\a`, `C:/a`, `\\server\a`). */
export const isAbsolutePath = (path: string): boolean => /^(?:[A-Za-z]:)?[\\/]/.test(path);

function unify(path: string): string {
  const slashed = path.replaceAll("\\", "/");
  return /^[a-z]:/.test(slashed) ? slashed.charAt(0).toUpperCase() + slashed.slice(1) : slashed;
}
