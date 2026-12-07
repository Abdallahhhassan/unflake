import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readDigest } from "@unflake/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DIGEST_FILE, run, runMetadata } from "../src/run.js";

let root = "";
let workspace = "";
let temp = "";

const spec = (title: string, ...statuses: string[]) => ({
  title,
  file: "a.spec.ts",
  tests: [
    {
      projectName: "",
      expectedStatus: "passed",
      results: statuses.map((status) => ({ status, duration: 1 })),
    },
  ],
});

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "unflake-action-"));
  workspace = join(root, "workspace");
  temp = join(root, "temp");
  await mkdir(join(workspace, "reports"), { recursive: true });
  await mkdir(join(workspace, ".github"));
  await mkdir(temp);
  const report = {
    config: { rootDir: workspace },
    suites: [
      {
        title: "a.spec.ts",
        file: "a.spec.ts",
        specs: [
          spec("passes", "passed"),
          // A test name can be anything, including a workflow command.
          spec("::add-mask::flakes", "failed", "passed"),
          spec("breaks", "failed", "failed"),
          spec("passes too", "passed"),
        ],
      },
    ],
    errors: [],
  };
  await writeFile(join(workspace, "reports", "e2e.json"), JSON.stringify(report));
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

beforeEach(async () => {
  await rm(join(workspace, ".github", "unflake-quarantine.json"), { force: true });
  await rm(join(workspace, "reports", "broken.json"), { force: true });
});

async function action(inputs: Record<string, string>, env: Record<string, string> = {}) {
  const summaryFile = join(temp, `summary-${Math.random()}.md`);
  const outputFile = join(temp, `output-${Math.random()}.txt`);
  await writeFile(summaryFile, "");
  await writeFile(outputFile, "");
  const out: string[] = [];
  const code = await run({
    env: {
      ...Object.fromEntries(
        Object.entries(inputs).map(([k, v]) => [`INPUT_${k.toUpperCase()}`, v]),
      ),
      GITHUB_WORKSPACE: workspace,
      RUNNER_TEMP: temp,
      GITHUB_STEP_SUMMARY: summaryFile,
      GITHUB_OUTPUT: outputFile,
      ...env,
    },
    cwd: workspace,
    today: "2027-01-15",
    token: "tok",
    stdout: (text) => out.push(text),
  });
  return {
    code,
    stdout: out.join(""),
    summary: await readFile(summaryFile, "utf8"),
    outputs: await readFile(outputFile, "utf8"),
  };
}

async function idOf(name: string): Promise<string> {
  await action({ reports: "reports/*.json" });
  const result = readDigest(await readFile(join(temp, DIGEST_FILE), "utf8"));
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  const test = result.digest.tests.find((t) => t.identity.name === name);
  if (test === undefined) throw new Error(name);
  return test.id;
}

const quarantine = async (entries: object[]) =>
  writeFile(
    join(workspace, ".github", "unflake-quarantine.json"),
    JSON.stringify({ tests: entries }),
  );

describe("the Action", () => {
  it("keeps a failed job red while a failure isn't quarantined, and reports why", async () => {
    const { code, stdout, summary, outputs } = await action({
      reports: "reports/*.json\n\n  reports/e2e.json  ",
      "test-outcome": "failure",
    });
    expect(code).toBe(1);
    expect(summary).toContain("4 tests in 1 report: **1 failed**, 0 quarantined, 1 flaky");
    expect(summary).toContain("### Failed (1)");
    expect(stdout).toContain("::error title=Unflake::1 failure not quarantined.\n");
    expect(outputs).toContain("failed<<ghadelimiter_tok\n1\n");
    expect(outputs).toContain("flaky<<ghadelimiter_tok\n1\n");
    expect(outputs).toContain(`digest-path<<ghadelimiter_tok\n${join(temp, DIGEST_FILE)}\n`);
  });

  it("prints test names only where the runner can't take them for commands", async () => {
    const { stdout } = await action({ reports: "reports/*.json" });
    const fenced = /::stop-commands::tok\n([\s\S]*?)::tok::\n/.exec(stdout)?.[1] ?? "";
    expect(fenced).toContain("breaks  [failed, failed]");
    expect(fenced).toContain("::add-mask::flakes  [failed, passed]");
    expect(stdout.replace(fenced, "")).not.toContain("add-mask");
  });

  it("turns a failed job green when every failure is quarantined", async () => {
    await quarantine([{ id: await idOf("breaks"), reason: "see #7", expires: "2027-01-15" }]);
    const { code, stdout, summary, outputs } = await action({
      reports: "reports/*.json",
      "test-outcome": "failure",
    });
    expect(code).toBe(0);
    expect(stdout).toContain("::notice title=Unflake::Every failure is quarantined (1)");
    expect(summary).toContain("### Quarantined (1)");
    expect(outputs).toContain("quarantined<<ghadelimiter_tok\n1\n");
  });

  it("doesn't once the entry has expired", async () => {
    await quarantine([{ id: await idOf("breaks"), reason: "see #7", expires: "2027-01-14" }]);
    const { code, summary } = await action({
      reports: "reports/*.json",
      "test-outcome": "failure",
    });
    expect(code).toBe(1);
    expect(summary).toContain("### Expired quarantine entries (1)");
  });

  it("doesn't when a report couldn't be read, since it may hold more failures", async () => {
    await quarantine([{ id: await idOf("breaks"), reason: "see #7", expires: "2027-01-15" }]);
    await writeFile(join(workspace, "reports", "broken.json"), '{"config": {"rootDir": 3}}');
    const { code, stdout } = await action({ reports: "reports/*.json", "test-outcome": "failure" });
    expect(code).toBe(1);
    expect(stdout).toContain(
      "::warning title=Unflake::couldn't read reports/broken.json as playwright-json",
    );
  });

  it("doesn't when a line of reports matches nothing, since those tests may not have run", async () => {
    await quarantine([{ id: await idOf("breaks"), reason: "see #7", expires: "2027-01-15" }]);
    const { code, stdout } = await action({
      reports: "reports/*.json\npackages/cli/test-results/*.json",
      "test-outcome": "failure",
    });
    expect(code).toBe(1);
    expect(stdout).toContain(
      "::warning title=Unflake::no files match packages/cli/test-results/*.json\n",
    );
  });

  it("never fails a job whose tests passed", async () => {
    const { code, stdout } = await action({ reports: "reports/*.json", "test-outcome": "success" });
    expect(code).toBe(0);
    expect(stdout).toContain("but the reports show 1 failure");
  });

  it("says a plain pass in the log, without an annotation", async () => {
    const green = join(workspace, "green");
    await mkdir(green, { recursive: true });
    const report = {
      config: { rootDir: workspace },
      suites: [{ title: "b.spec.ts", file: "b.spec.ts", specs: [spec("passes", "passed")] }],
      errors: [],
    };
    await writeFile(join(green, "ok.json"), JSON.stringify(report));
    const { code, stdout } = await action({ reports: "green/ok.json", "test-outcome": "success" });
    expect(code).toBe(0);
    expect(stdout).toMatch(/^Unflake: The test step passed\.\n$/m);
    expect(stdout).not.toMatch(/^::(notice|warning|error)/m);
  });

  it("without test-outcome, fails only on what the reports show", async () => {
    expect((await action({ reports: "reports/*.json" })).code).toBe(1);
    await quarantine([{ id: await idOf("breaks"), reason: "r", expires: "2027-01-15" }]);
    const { code, stdout } = await action({ reports: "reports/*.json" });
    expect(code).toBe(0);
    expect(stdout).toContain("test-outcome isn't set");
  });

  it("ignores a test-outcome it doesn't know, with a warning", async () => {
    const { stdout } = await action({ reports: "reports/*.json", "test-outcome": "passed" });
    expect(stdout).toMatch(/^::warning title=Unflake::test-outcome "passed" isn't one of/);
  });

  it.each([
    ["failure", 1],
    ["success", 0],
  ])("fails open when no report matches: %s → %i", async (outcome, expected) => {
    const { code, summary } = await action({ reports: "out/*.xml", "test-outcome": outcome });
    expect(code).toBe(expected);
    expect(summary).toContain("no files match out\\/\\*\\.xml");
  });

  it.each([
    ["failure", 1],
    ["success", 0],
    ["", 0],
  ])("fails open when Unflake itself fails: %j → %i", async (outcome, expected) => {
    const { code, stdout } = await action({ reports: "  \n", "test-outcome": outcome });
    expect(code).toBe(expected);
    expect(stdout).toContain(
      "::warning title=Unflake::Unflake failed, so it changes nothing: the reports input names no files\n",
    );
  });

  it("warns about a quarantine file it can't use, and quarantines nothing", async () => {
    const missing = await action({ reports: "reports/*.json", "quarantine-file": "q.json" });
    expect(missing.stdout).toContain(
      "couldn't open the quarantine file q.json (ENOENT), so no test is quarantined",
    );
    await quarantine([{ id: "nope", reason: "r", expires: "2027-01-15" }]);
    const invalid = await action({ reports: "reports/*.json", "test-outcome": "failure" });
    expect(invalid.code).toBe(1);
    expect(invalid.stdout).toContain(
      "couldn't read the quarantine file .github/unflake-quarantine.json: expected a test ID",
    );
  });

  it("writes the summary and outputs only where the runner asks", async () => {
    const { code } = await action(
      { reports: "reports/*.json" },
      { GITHUB_STEP_SUMMARY: "", GITHUB_OUTPUT: "", RUNNER_TEMP: "" },
    );
    expect(code).toBe(1);
    expect(await readFile(join(workspace, DIGEST_FILE), "utf8")).toContain('"schemaVersion":1');
    await rm(join(workspace, DIGEST_FILE));
  });
});

describe("runMetadata", () => {
  it("reads the run from the runner's variables", () => {
    expect(
      runMetadata({
        GITHUB_REPOSITORY: "octo/repo",
        GITHUB_SHA: "abc",
        GITHUB_REF: "refs/pull/13/merge",
        GITHUB_RUN_ID: "42",
        GITHUB_RUN_ATTEMPT: "2",
        GITHUB_JOB: "check",
      }),
    ).toEqual({
      repository: "octo/repo",
      commit: "abc",
      ref: "refs/pull/13/merge",
      runId: "42",
      runAttempt: 2,
      job: "check",
      pullRequest: 13,
    });
  });

  it("leaves out what it doesn't know", () => {
    expect(runMetadata({ GITHUB_REF: "refs/heads/main", GITHUB_RUN_ATTEMPT: "x" })).toEqual({
      ref: "refs/heads/main",
    });
  });
});
