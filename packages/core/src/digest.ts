import { normalizeIdentity, type TestId, testIdOf } from "./identity.js";
import type { Attempt, TestCaseResult, TestIdentity, TestReport } from "./model.js";
import {
  array,
  type JsonObject,
  nonNegative,
  object,
  oneOf,
  parseJson,
  positiveInteger,
  string,
} from "./parsers/json.js";
import { checked, type ParseError, unexpected } from "./parsers/result.js";

// The digest format, v1 (docs/adr/0007-digest-format.md): what one job's reports say about a run,
// as the CLI prints it and the Action will upload it.

/** Version of `@unflake/core`, recorded in every digest. A test keeps it equal to package.json. */
export const PARSER_VERSION = "0.0.0";

/** Where a digest's reports came from. Every field is optional; the CLI may know none. */
export interface RunMetadata {
  /** `owner/name`. */
  readonly repository?: string;
  readonly commit?: string;
  readonly ref?: string;
  readonly runId?: string;
  readonly runAttempt?: number;
  readonly job?: string;
  readonly pullRequest?: number;
}

/** A test in a digest: its ID, normalized identity and every attempt from every report. */
export interface DigestTest extends TestCaseResult {
  readonly id: TestId;
}

export interface Digest {
  readonly schemaVersion: 1;
  readonly parserVersion: string;
  readonly run: RunMetadata;
  /** One entry per test ID, in the order the tests first appear in the reports. */
  readonly tests: readonly DigestTest[];
  /** Files that failed outside any test, each once. */
  readonly failedFiles: readonly string[];
}

export type DigestResult =
  | { readonly ok: true; readonly digest: Digest }
  | { readonly ok: false; readonly error: ParseError };

/**
 * Combines one job's reports into one, so that each test appears once: a test found in several
 * reports (shards, packages) gets all its attempts, in report order, under its normalized
 * identity. Failed files are listed once each.
 */
export function mergeReports(reports: Iterable<TestReport>): TestReport {
  const { tests, failedFiles } = withIds(reports);
  return { tests: tests.map(({ identity, attempts }) => ({ identity, attempts })), failedFiles };
}

/** Builds the digest of one job's reports (ADR-0007). */
export function toDigest(reports: Iterable<TestReport>, run: RunMetadata = {}): Digest {
  const { tests, failedFiles } = withIds(reports);
  return { schemaVersion: 1, parserVersion: PARSER_VERSION, run, tests, failedFiles };
}

function withIds(reports: Iterable<TestReport>): {
  readonly tests: DigestTest[];
  readonly failedFiles: string[];
} {
  const byId = new Map<TestId, { identity: TestIdentity; attempts: Attempt[] }>();
  const failedFiles = new Set<string>();
  for (const report of reports) {
    for (const test of report.tests) {
      const id = testIdOf(test.identity);
      const entry = byId.get(id);
      if (entry === undefined) {
        byId.set(id, { identity: normalizeIdentity(test.identity), attempts: [...test.attempts] });
      } else {
        entry.attempts.push(...test.attempts);
      }
    }
    for (const file of report.failedFiles) failedFiles.add(file);
  }
  const tests = [...byId].map(([id, { identity, attempts }]): DigestTest => {
    const [first, ...rest] = attempts;
    // Every report test has at least one attempt, so every entry does too.
    if (first === undefined) throw new Error("a test without attempts reached the digest");
    return { id, identity, attempts: [first, ...rest] };
  });
  return { tests, failedFiles: [...failedFiles] };
}

/**
 * Reads a digest from untrusted text, such as an upload: the digest, or the first value that
 * doesn't fit v1. Fields v1 doesn't define are ignored, so newer clients can add some. Each test's
 * identity must be normalized and its ID must be that identity's, so a client can't file results
 * under another test.
 */
export function readDigest(text: string): DigestResult {
  const json = parseJson(text);
  if (!json.ok) return json;
  const result = checked(() => readValue(json.value));
  return result.ok ? { ok: true, digest: result.value } : result;
}

const OUTCOMES = ["passed", "failed", "errored", "skipped"] as const;

function readValue(json: unknown): Digest {
  const digest = object(json, "$");
  if (digest.schemaVersion !== 1) unexpected("$.schemaVersion", "1");
  const parserVersion = string(digest.parserVersion, "$.parserVersion");
  const run = readRun(object(digest.run, "$.run"));

  const seen = new Set<string>();
  const tests = array(digest.tests, "$.tests").map((value, index) => {
    const test = readTest(value, `$.tests[${index}]`);
    if (seen.has(test.id)) unexpected(`$.tests[${index}].id`, "an ID not already in the digest");
    seen.add(test.id);
    return test;
  });
  const failedFiles = array(digest.failedFiles, "$.failedFiles").map((file, index) =>
    string(file, `$.failedFiles[${index}]`),
  );
  return { schemaVersion: 1, parserVersion, run, tests, failedFiles };
}

function readRun(run: JsonObject): RunMetadata {
  const text = (key: "repository" | "commit" | "ref" | "runId" | "job") =>
    run[key] === undefined ? {} : { [key]: string(run[key], `$.run.${key}`) };
  const count = (key: "runAttempt" | "pullRequest") =>
    run[key] === undefined ? {} : { [key]: positiveInteger(run[key], `$.run.${key}`) };
  return {
    ...text("repository"),
    ...text("commit"),
    ...text("ref"),
    ...text("runId"),
    ...count("runAttempt"),
    ...text("job"),
    ...count("pullRequest"),
  };
}

function readTest(value: unknown, path: string): DigestTest {
  const test = object(value, path);
  const id = string(test.id, `${path}.id`);
  const identity = readIdentity(object(test.identity, `${path}.identity`), `${path}.identity`);
  if (JSON.stringify(normalizeIdentity(identity)) !== JSON.stringify(identity)) {
    unexpected(`${path}.identity`, "a normalized identity (ADR-0005)");
  }
  const expectedId = testIdOf(identity);
  if (id !== expectedId) unexpected(`${path}.id`, "the ID of its identity");

  const [first, ...rest] = array(test.attempts, `${path}.attempts`).map((attempt, index) =>
    readAttempt(attempt, `${path}.attempts[${index}]`),
  );
  if (first === undefined) return unexpected(`${path}.attempts`, "a non-empty array");
  return { id: expectedId, identity, attempts: [first, ...rest] };
}

function readIdentity(identity: JsonObject, path: string): TestIdentity {
  const framework = string(identity.framework, `${path}.framework`);
  const file = identity.file === undefined ? undefined : string(identity.file, `${path}.file`);
  const suite = array(identity.suite, `${path}.suite`).map((segment, index) =>
    string(segment, `${path}.suite[${index}]`),
  );
  const name = string(identity.name, `${path}.name`);
  return file === undefined ? { framework, suite, name } : { framework, file, suite, name };
}

function readAttempt(value: unknown, path: string): Attempt {
  const attempt = object(value, path);
  const outcome = oneOf(OUTCOMES, attempt.outcome, `${path}.outcome`);
  return attempt.durationMs === undefined
    ? { outcome }
    : { outcome, durationMs: nonNegative(attempt.durationMs, `${path}.durationMs`) };
}
