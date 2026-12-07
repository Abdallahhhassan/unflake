import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { describeProblem, type LoadProblem, loadReports } from "../src/index.js";

let dir = "";

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "unflake-load-"));
  await mkdir(join(dir, "a", "b"), { recursive: true });
  await mkdir(join(dir, "dir.json"));
  const report = JSON.stringify({ config: { rootDir: dir }, suites: [], errors: [] });
  await writeFile(join(dir, "a", "b", "one.json"), report);
  await writeFile(join(dir, "a", "two.json"), report);
  await writeFile(join(dir, "a", "notes.json"), "{}");
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("loadReports", () => {
  it("matches files once each, sorted, with forward slashes, and skips directories", async () => {
    const loaded = await loadReports(["**/*.json", "a/*.json"], { cwd: dir, repoRoot: dir });
    expect(loaded.files).toEqual(["a/b/one.json", "a/notes.json", "a/two.json"]);
    expect(loaded.reports).toHaveLength(2);
    expect(loaded.problems).toEqual([{ kind: "unrecognized", file: "a/notes.json" }]);
  });

  it("reports a matched link it can't read, rather than failing", async () => {
    // A junction needs no privileges on Windows; elsewhere it's an ordinary symbolic link.
    const links = join(dir, "links");
    await mkdir(links);
    await symlink(join(dir, "a"), join(links, "folder.json"), "junction");
    const loaded = await loadReports(["links/*.json"], { cwd: dir, repoRoot: dir });
    expect(loaded.files).toEqual(["links/folder.json"]);
    expect(loaded.problems).toEqual([
      { kind: "unopenable", file: "links/folder.json", code: "EISDIR" },
    ]);
  });

  it("reads every file in the format it's given", async () => {
    const loaded = await loadReports(["a/notes.json"], {
      cwd: dir,
      repoRoot: dir,
      format: "vitest-json",
    });
    expect(loaded.problems).toEqual([
      {
        kind: "unparsable",
        file: "a/notes.json",
        format: "vitest-json",
        error: { kind: "shape", path: "$.testResults", expected: "an array" },
      },
    ]);
  });
});

describe("describeProblem", () => {
  it.each<[LoadProblem, string]>([
    [{ kind: "unopenable", file: "r.xml", code: "EACCES" }, "couldn't open r.xml: EACCES"],
    [
      { kind: "unrecognized", file: "r.json" },
      "skipped r.json: not a test report Unflake can read",
    ],
    [
      { kind: "unparsable", file: "r.xml", format: "junit", error: { kind: "doctype" } },
      "couldn't read r.xml as junit: it declares a DOCTYPE, which Unflake refuses for safety",
    ],
  ])("%j", (problem, expected) => {
    expect(describeProblem(problem)).toBe(expected);
  });
});
