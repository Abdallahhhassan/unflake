import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readDigest } from "@unflake/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Io, run } from "../src/cli.js";

// The fixtures stand for a repository at `<repo>`. The tests copy them into a temporary directory
// with that placeholder replaced by a made-up absolute root, which `--repo-root` then names.
const root = "/work/repo";
const fixture = (path: string) =>
  readFile(new URL(`../../../fixtures/reports/${path}`, import.meta.url), "utf8");

let dir = "";

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "unflake-cli-"));
  const copy = async (from: string, to: string) =>
    writeFile(join(dir, to), (await fixture(from)).replaceAll("<repo>", root));
  await mkdir(join(dir, "nested"));
  await copy("vitest/basic.json", "vitest.json");
  await copy("playwright/basic.json", "playwright.json");
  await copy("playwright/load-error.json", "nested/load-error.json");
  await copy("vitest/provenance.json", "provenance.json");
  await writeFile(join(dir, "broken.json"), '{"config": {"rootDir": 3}}');
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function cli(...args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const io: Io = {
    cwd: dir,
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
  };
  const code = await run(args, io);
  return { code, stdout: out.join(""), stderr: err.join("") };
}

describe("unflake analyze", () => {
  it("summarizes the failed and flaky tests in the reports it's given", async () => {
    const { code, stdout, stderr } = await cli(
      "analyze",
      "vitest.json",
      "playwright.json",
      "--repo-root",
      root,
    );
    expect(stderr).toBe("");
    expect(stdout).toMatch(/^Read 2 reports: 19 tests, 4 passed, 7 failed, 6 flaky, 2 skipped\./);
    // Both `repeatEach` repeats of the mobile test share an identity, so their attempts merge.
    expect(stdout).toContain(
      "Flaky: failed, then passed, in this run (6)\n" +
        "  fixtures/sources/playwright-basic/sample.spec.ts\n" +
        "    desktop > payments > charges the card under load  [failed, passed]\n" +
        "    desktop > payments > settles after two timeouts  [errored, errored, passed]\n" +
        "    mobile > receipt > fits a narrow screen  [failed, passed, failed, passed]\n",
    );
    expect(code).toBe(1);
  });

  it("expands globs, skips files that aren't reports, and reports files that failed to load", async () => {
    const { code, stdout, stderr } = await cli("analyze", "**/*.json", "--repo-root", root);
    expect(stderr).toBe(
      "unflake: couldn't read broken.json as playwright-json: expected a string at $.config.rootDir\n" +
        "unflake: skipped provenance.json: not a test report Unflake can read\n",
    );
    expect(stdout).toContain(
      "Failed outside any test (1)\n  fixtures/sources/playwright-load-error/broken.spec.ts\n",
    );
    expect(code).toBe(2);
  });

  it("exits 2 when one of several patterns matches nothing, after summarizing the rest", async () => {
    const { code, stdout, stderr } = await cli(
      "analyze",
      "playwright.json",
      "out/*.xml",
      "--repo-root",
      root,
    );
    expect(stderr).toBe("unflake: no files match out/*.xml\n");
    expect(stdout).toMatch(/^Read 1 report: 11 tests/);
    expect(code).toBe(2);
  });

  it("prints the digest with --json", async () => {
    const { code, stdout } = await cli("analyze", "playwright.json", "--json", "--repo-root", root);
    const result = readDigest(stdout);
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    expect(result.digest.tests).toHaveLength(11);
    expect(result.digest.run).toEqual({});
    expect(code).toBe(1);
  });

  it("reads every report in the format --format names", async () => {
    const { code, stderr } = await cli(
      "analyze",
      "vitest.json",
      "--format",
      "playwright-json",
      "--repo-root",
      root,
    );
    expect(stderr).toBe(
      "unflake: couldn't read vitest.json as playwright-json: expected an object at $.config\n",
    );
    expect(code).toBe(2);
  });

  it("exits 0 when no test failed, even if some were flaky", async () => {
    const report = JSON.stringify({
      config: { rootDir: `${root}/e2e` },
      suites: [
        {
          title: "a.spec.ts",
          file: "a.spec.ts",
          specs: [
            {
              title: "flakes",
              file: "a.spec.ts",
              tests: [
                {
                  projectName: "",
                  expectedStatus: "passed",
                  results: [
                    { status: "failed", duration: 1 },
                    { status: "passed", duration: 1 },
                  ],
                },
              ],
            },
          ],
        },
      ],
      errors: [],
    });
    await writeFile(join(dir, "flaky-only.json"), report);
    const { code, stdout } = await cli("analyze", "flaky-only.json", "--repo-root", root);
    expect(stdout).toContain("Flaky: failed, then passed, in this run (1)");
    expect(code).toBe(0);
  });

  it("defaults the repository root to the nearest Git root, here none", async () => {
    const { code, stderr } = await cli("analyze", "playwright.json");
    expect(stderr).toMatch(/is outside the repository; set --repo-root\n$/);
    expect(code).toBe(2);
  });

  it("finds the Git root above the working directory", async () => {
    await mkdir(join(dir, "git-repo", ".git"), { recursive: true });
    await mkdir(join(dir, "git-repo", "packages"));
    const text = (await fixture("playwright/load-error.json")).replaceAll(
      "<repo>",
      join(dir, "git-repo").replaceAll("\\", "\\\\"),
    );
    await writeFile(join(dir, "git-repo", "packages", "report.json"), text);
    const out: string[] = [];
    const io: Io = {
      cwd: join(dir, "git-repo", "packages"),
      stdout: (t) => out.push(t),
      stderr: () => {},
    };
    expect(await run(["analyze", "report.json"], io)).toBe(1);
    expect(out.join("")).toContain("fixtures/sources/playwright-load-error/broken.spec.ts");
  });
});

describe("unflake usage", () => {
  it.each([[[]], [["--help"]], [["-h"]], [["analyze", "--help"]]])(
    "prints help for %j",
    async (args) => {
      const { code, stdout } = await cli(...args);
      expect(stdout).toMatch(/^Usage: unflake analyze <report-or-glob>\.\.\. \[options\]/);
      expect(code).toBe(args.length === 0 ? 2 : 0);
    },
  );

  it("prints the version", async () => {
    const { code, stdout } = await cli("--version");
    expect(stdout).toMatch(/^unflake \d+\.\d+\.\d+ \(parser \d+\.\d+\.\d+\)\n$/);
    expect(code).toBe(0);
  });

  it.each<[string, string[], RegExp]>([
    ["an unknown command", ["report", "a.json"], /^unflake: unknown command "report"/],
    ["no reports", ["analyze"], /^unflake: name at least one report or glob/],
    [
      "an unknown option",
      ["analyze", "a.json", "--verbose"],
      /^unflake: Unknown option '--verbose'/,
    ],
    [
      "an unknown format",
      ["analyze", "a.json", "--format", "tap"],
      /^unflake: unknown format "tap"/,
    ],
    ["no matching files", ["analyze", "*.trx"], /^unflake: no files match \*\.trx/],
    [
      "no file being a report",
      ["analyze", "provenance.json"],
      /\nunflake: none of the files is a test report Unflake can read\n$/,
    ],
  ])("exits 2 on %s", async (_label, args, message) => {
    const { code, stderr } = await cli(...args);
    expect(stderr).toMatch(message);
    expect(code).toBe(2);
  });
});
