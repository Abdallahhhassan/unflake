import { describe, expect, it } from "vitest";
import { isAbsolutePath, relativeToRepo, resolvePath } from "../src/parsers/repo-path.js";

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

describe("resolvePath", () => {
  it.each<[string, string, string, string]>([
    ["a file in the directory", "/repo/e2e", "cart.spec.ts", "/repo/e2e/cart.spec.ts"],
    ["a file in a subdirectory", "/repo/e2e", "shop/cart.spec.ts", "/repo/e2e/shop/cart.spec.ts"],
    ["a file beside the directory", "/repo/e2e", "../tests/a.spec.ts", "/repo/tests/a.spec.ts"],
    [
      "`.` segments and doubled slashes",
      "/repo/e2e",
      "./shop//./a.spec.ts",
      "/repo/e2e/shop/a.spec.ts",
    ],
    ["a directory with a trailing slash", "/repo/e2e/", "a.spec.ts", "/repo/e2e/a.spec.ts"],
    ["backslashes", "C:\\work\\repo", "e2e\\a.spec.ts", "C:/work/repo/e2e/a.spec.ts"],
    ["`..` past the filesystem root", "/repo", "../../../a.spec.ts", "/a.spec.ts"],
    ["`..` past a drive root", "C:/repo", "../../a.spec.ts", "C:/a.spec.ts"],
    ["the filesystem root as the directory", "/", "a.spec.ts", "/a.spec.ts"],
    ["an empty path", "/repo/e2e", "", "/repo/e2e"],
    [
      "an absolute POSIX path, kept as is",
      "/repo/e2e",
      "/elsewhere/a.spec.ts",
      "/elsewhere/a.spec.ts",
    ],
    ["an absolute Windows path, kept as is", "/repo", "C:\\a\\..\\b.ts", "C:\\a\\..\\b.ts"],
  ])("%s", (_label, directory, path, expected) => {
    expect(resolvePath(directory, path)).toBe(expected);
  });
});

describe("relativeToRepo on hostile roots", () => {
  // CodeQL js/polynomial-redos: trimming trailing slashes with /\/+$/ takes quadratic time on a
  // long run of slashes that isn't at the end. 50,000 took seconds; linear trimming takes far
  // under a millisecond.
  it("handles a root with a long run of slashes in linear time", () => {
    const root = `/${"/".repeat(50_000)}x`;
    const start = performance.now();
    expect(relativeToRepo(root, "/repo/a.test.ts")).toBeUndefined();
    expect(performance.now() - start).toBeLessThan(500);
  });

  it.each([
    ["one trailing slash", "/repo/"],
    ["several trailing slashes", "/repo///"],
    ["a trailing backslash", "C:\\repo\\"],
    ["mixed trailing separators", "C:\\repo\\/\\"],
  ])("ignores %s on the root", (_label, root) => {
    expect(relativeToRepo(root, root.startsWith("C:") ? "C:/repo/a.ts" : "/repo/a.ts")).toBe(
      "a.ts",
    );
  });
});
