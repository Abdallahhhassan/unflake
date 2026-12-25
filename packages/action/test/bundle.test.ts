import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { readDigest } from "@unflake/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Runs what users run: the bundle by itself, in a directory with no node_modules above it.
const packageRoot = fileURLToPath(new URL("..", import.meta.url));
const fixtures = fileURLToPath(new URL("../../../fixtures/reports/", import.meta.url));

let root = "";

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "unflake-bundle-"));
  await promisify(execFile)(process.execPath, [join(packageRoot, "build.mjs"), join(root, "dist")]);
  const work = join(root, "work");
  await mkdir(work);
  for (const report of ["vitest/basic.json", "vitest/basic.junit.xml", "playwright/basic.json"]) {
    // The fixtures say <repo> where the repository was, and a file outside it isn't readable.
    const text = await readFile(join(fixtures, report), "utf8");
    const here = text.replaceAll("<repo>", work.replaceAll("\\", "/"));
    await writeFile(join(work, report.replace("/", "-")), here);
  }
  await writeFile(
    join(root, "work", "green.xml"),
    '<testsuites><testsuite name="s"><testcase classname="a" name="passes"/></testsuite></testsuites>',
  );
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

interface Result {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

const action = (inputs: Record<string, string>, nodeArgs: string[] = []): Promise<Result> =>
  new Promise((resolve) => {
    const env: Record<string, string> = {
      RUNNER_TEMP: root,
      GITHUB_STEP_SUMMARY: join(root, "summary.md"),
    };
    for (const [name, value] of Object.entries(inputs)) env[`INPUT_${name.toUpperCase()}`] = value;
    const child = execFile(
      process.execPath,
      [...nodeArgs, join(root, "dist", "index.mjs")],
      { cwd: join(root, "work"), env },
      (_error, stdout, stderr) => resolve({ exitCode: child.exitCode, stdout, stderr }),
    );
  });

describe("the bundled Action", () => {
  it("reads every report format with nothing installed", async () => {
    const reports = "vitest-basic.json\nvitest-basic.junit.xml\nplaywright-basic.json";
    const result = await action({ reports, "test-outcome": "failure" });

    expect(result).toMatchObject({ exitCode: 1, stderr: "" });
    expect(result.stdout).not.toMatch(/Unflake failed|couldn't read/);
    expect(await readFile(join(root, "summary.md"), "utf8")).toContain("rejects an expired coupon");
    const digest = readDigest(await readFile(join(root, "unflake-digest.json"), "utf8"));
    expect(digest.ok).toBe(true);
  });

  it("passes when the tests passed", async () => {
    const result = await action({ reports: "green.xml", "test-outcome": "success" });
    expect(result).toMatchObject({ exitCode: 0, stderr: "" });
  });

  it.each([
    ["failure", 1],
    ["success", 0],
  ])("fails open when its own setup code throws: %s exits %i", async (outcome, exitCode) => {
    // The bundled XML parser calls Object.assign as it loads, before any of Unflake's own logic.
    const sabotage = 'data:text/javascript,Object.assign=()=>{throw new Error("sabotaged")}';
    const result = await action({ reports: "green.xml", "test-outcome": outcome }, [
      "--import",
      sabotage,
    ]);
    expect(result).toMatchObject({ exitCode, stderr: "" });
    expect(result.stdout).toBe(
      "::warning title=Unflake::Unflake failed, so it changes nothing: sabotaged\n",
    );
  });

  it("is the file action.yml runs", async () => {
    const manifest = await readFile(join(packageRoot, "action.yml"), "utf8");
    expect(manifest).toMatch(/^ {2}main: dist\/index\.mjs$/m);
  });

  it("carries the license of each package it bundles", async () => {
    const licenses = await readFile(join(root, "dist", "THIRD_PARTY_LICENSES.txt"), "utf8");
    expect(licenses.match(/^\S+ \d+\.\d+\.\d+ \(.+\)$/gm)).toEqual([
      expect.stringMatching(/^@rgrove\/parse-xml .* \(ISC\)$/),
    ]);
    expect(licenses).toContain("Permission to use, copy, modify");
  });
});
