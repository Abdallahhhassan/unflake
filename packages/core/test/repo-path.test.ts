import { describe, expect, it } from "vitest";
import { isAbsolutePath, relativeToRepo } from "../src/parsers/repo-path.js";

describe("relativeToRepo", () => {
  it.each<[string, string, string, string | undefined]>([
    ["a file inside the root", "/repo", "/repo/src/a.test.ts", "src/a.test.ts"],
    ["a root with a trailing slash", "/repo/", "/repo/src/a.test.ts", "src/a.test.ts"],
    ["the filesystem root", "/", "/src/a.test.ts", "src/a.test.ts"],
    ["a Windows root with backslashes", "C:\\work\\repo", "C:/work/repo/a.test.ts", "a.test.ts"],
    [
      "a lower-case drive letter in the root",
      "c:\\work\\repo",
      "C:/work/repo/a.test.ts",
      "a.test.ts",
    ],
    [
      "a Windows path in the report",
      "C:/work/repo",
      "c:\\work\\repo\\src\\a.test.ts",
      "src/a.test.ts",
    ],
    ["a sibling that shares a prefix", "/repo", "/repository/a.test.ts", undefined],
    ["the root itself", "/repo", "/repo", undefined],
    ["the root with a trailing slash", "/repo", "/repo/", undefined],
    ["a file outside the root", "/repo", "/elsewhere/a.test.ts", undefined],
    ["a relative path", "/repo", "src/a.test.ts", undefined],
    // Only the drive letter is case-folded: other path segments may be case-sensitive.
    ["a different case outside the drive letter", "/Repo", "/repo/a.test.ts", undefined],
  ])("%s", (_label, repoRoot, path, expected) => {
    expect(relativeToRepo(repoRoot, path)).toBe(expected);
  });
});

describe("isAbsolutePath", () => {
  it.each<[string, boolean]>([
    ["/home/runner/work/repo/a.test.ts", true],
    ["C:\\work\\repo\\a.test.ts", true],
    ["c:/work/repo/a.test.ts", true],
    ["\\\\server\\share\\a.test.ts", true],
    ["src/a.test.ts", false],
    ["./a.test.ts", false],
    ["a.test.ts", false],
    // Relative to the current directory of drive C, not absolute.
    ["C:a.test.ts", false],
    ["", false],
  ])("%s → %s", (path, expected) => {
    expect(isAbsolutePath(path)).toBe(expected);
  });
});
