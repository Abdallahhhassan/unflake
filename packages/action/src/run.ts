import { appendFile, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  describeError,
  describeProblem,
  isLostReport,
  loadReports,
  renderSummary as renderLog,
} from "@unflake/cli";
import {
  type IsoDate,
  NO_QUARANTINE,
  type Quarantine,
  type RunMetadata,
  readQuarantine,
  toDigest,
  triage,
} from "@unflake/core";
import { type Analysis, decide, STEP_OUTCOMES, type StepOutcome } from "./decide.js";
import { annotation, group, outputLines, verbatim } from "./runner.js";
import { renderSummary } from "./summary.js";

/** What the Action reads from and writes to. `main.ts` passes the real process. */
export interface Runtime {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly cwd: string;
  /** Today in UTC, for quarantine expiry. */
  readonly today: IsoDate;
  /** Unguessable, new for every run: it fences untrusted text in the log and outputs. */
  readonly token: string;
  readonly stdout: (text: string) => void;
}

export const DEFAULT_QUARANTINE_FILE = ".github/unflake-quarantine.json";
export const DIGEST_FILE = "unflake-digest.json";

/** Runs the Action and returns its exit code. It throws for nothing: it fails open instead. */
export async function run(runtime: Runtime): Promise<number> {
  const given = input(runtime.env, "test-outcome");
  const outcome = STEP_OUTCOMES.find((value) => value === given);
  if (given !== "" && outcome === undefined) {
    runtime.stdout(
      annotation(
        "warning",
        `test-outcome "${given}" isn't one of ${STEP_OUTCOMES.join(", ")}, so it's ignored.`,
      ),
    );
  }
  try {
    return await analyze(runtime, outcome);
  } catch (error) {
    const decision = decide(outcome, { read: false });
    runtime.stdout(
      annotation("warning", `Unflake failed, so it changes nothing: ${firstLine(error)}`),
    );
    return decision.exitCode;
  }
}

async function analyze(runtime: Runtime, outcome: StepOutcome | undefined): Promise<number> {
  const { env, cwd, stdout } = runtime;
  const patterns = input(env, "reports")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  if (patterns.length === 0) throw new Error("the reports input names no files");

  const loaded = await loadReports(patterns, { cwd, repoRoot: env.GITHUB_WORKSPACE || cwd });
  const problems = [
    ...loaded.unmatched.map((pattern) => `no files match ${pattern}`),
    ...loaded.problems.map(describeProblem),
  ];
  const quarantine = await loadQuarantine(runtime, problems);

  const digest = toDigest(loaded.reports, runMetadata(env));
  const sorted = triage(digest, quarantine, runtime.today);
  const analysis: Analysis =
    loaded.reports.length === 0
      ? { read: false }
      : {
          read: true,
          // A line that matches nothing is a report that's missing, perhaps because its tests
          // never ran, and those can't be known to be quarantined.
          complete: loaded.unmatched.length === 0 && !loaded.problems.some(isLostReport),
          uncovered: sorted.failed.length + sorted.failedFiles.length,
          quarantined: sorted.quarantined.length,
        };
  const decision = decide(outcome, analysis);

  for (const problem of problems) stdout(annotation("warning", problem));
  if (loaded.reports.length > 0) {
    const text = renderLog(digest, loaded.reports.length);
    stdout(group("Unflake: failed and flaky tests", verbatim(text, runtime.token)));
  }
  stdout(
    decision.level === "info"
      ? `Unflake: ${decision.reason}\n`
      : annotation(decision.level, decision.reason),
  );

  const digestPath = join(env.RUNNER_TEMP || cwd, DIGEST_FILE);
  await writeFile(digestPath, `${JSON.stringify(digest)}\n`);
  if (env.GITHUB_STEP_SUMMARY) {
    const summary = renderSummary({
      digest,
      triage: sorted,
      reportCount: loaded.reports.length,
      decision,
      problems,
    });
    await appendFile(env.GITHUB_STEP_SUMMARY, summary);
  }
  if (env.GITHUB_OUTPUT) {
    const outputs = {
      failed: String(sorted.failed.length + sorted.failedFiles.length),
      quarantined: String(sorted.quarantined.length),
      flaky: String(sorted.flaky.length),
      "digest-path": digestPath,
    };
    await appendFile(env.GITHUB_OUTPUT, outputLines(outputs, runtime.token));
  }
  return decision.exitCode;
}

/** The quarantine list, or none. A missing default file is normal; anything else is a problem. */
async function loadQuarantine(runtime: Runtime, problems: string[]): Promise<Quarantine> {
  const given = input(runtime.env, "quarantine-file");
  const name = given || DEFAULT_QUARANTINE_FILE;
  let text: string;
  try {
    text = await readFile(resolve(runtime.cwd, name), "utf8");
  } catch (error) {
    if (given === "" && errorCode(error) === "ENOENT") return NO_QUARANTINE;
    problems.push(
      `couldn't open the quarantine file ${name} (${errorCode(error)}), so no test is quarantined`,
    );
    return NO_QUARANTINE;
  }
  const result = readQuarantine(text);
  if (result.ok) return result.quarantine;
  problems.push(
    `couldn't read the quarantine file ${name}: ${describeError(result.error)}, so no test is quarantined`,
  );
  return NO_QUARANTINE;
}

/** An action input as the runner passes it: `INPUT_` and the name in capitals. */
const input = (env: Runtime["env"], name: string): string =>
  env[`INPUT_${name.replaceAll(" ", "_").toUpperCase()}`]?.trim() ?? "";

/** What the runner's default environment variables say about this run. */
export function runMetadata(env: Runtime["env"]): RunMetadata {
  const pullRequest = /^refs\/pull\/(\d+)\//.exec(env.GITHUB_REF ?? "")?.[1];
  const runAttempt = Number(env.GITHUB_RUN_ATTEMPT);
  return {
    ...(env.GITHUB_REPOSITORY ? { repository: env.GITHUB_REPOSITORY } : {}),
    ...(env.GITHUB_SHA ? { commit: env.GITHUB_SHA } : {}),
    ...(env.GITHUB_REF ? { ref: env.GITHUB_REF } : {}),
    ...(env.GITHUB_RUN_ID ? { runId: env.GITHUB_RUN_ID } : {}),
    ...(Number.isSafeInteger(runAttempt) && runAttempt >= 1 ? { runAttempt } : {}),
    ...(env.GITHUB_JOB ? { job: env.GITHUB_JOB } : {}),
    ...(pullRequest === undefined ? {} : { pullRequest: Number(pullRequest) }),
  };
}

const errorCode = (error: unknown): string =>
  error instanceof Error && "code" in error && typeof error.code === "string"
    ? error.code
    : "unknown error";

const firstLine = (error: unknown): string =>
  (error instanceof Error ? error.message : String(error)).split("\n", 1)[0] ?? "";
