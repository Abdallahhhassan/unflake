import { existsSync } from "node:fs";
import { glob, readFile, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import {
  type Digest,
  detectFormat,
  outcomeOf,
  PARSER_VERSION,
  parseReport,
  REPORT_FORMATS,
  type ReportFormat,
  type TestReport,
  toDigest,
} from "@unflake/core";
import { describeError, renderSummary } from "./render.js";

/** Where the CLI reads and writes. `main.ts` passes the real process; tests pass their own. */
export interface Io {
  readonly cwd: string;
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
}

export const USAGE = `Usage: unflake analyze <report-or-glob>... [options]

Reads test reports and lists the tests that failed and the ones that were flaky:
failed, then passed, in the same run.

Reads JUnit XML from any framework, Vitest JSON and JUnit, and Playwright JSON,
recognizing each by its content.

Options:
  --json               Print the run's digest (docs/adr/0007) instead of a summary
  --format <format>    Read every report as ${REPORT_FORMATS.join(", ")}
  --repo-root <dir>    Repository root, so test files are repository-relative
                       (default: the nearest Git root, else the working directory)
  --vitest-root <dir>  Vitest's root, when it isn't the repository root (Vitest JUnit)
  -h, --help           Show this help
  -v, --version        Show the version

Exit codes: 0 no test failed, 1 a test or test file failed, 2 a report couldn't be
read or the command was wrong. Flaky tests alone exit 0.
`;

export const EXIT = { ok: 0, failed: 1, error: 2 } as const;

/** Runs the CLI with `args` (without `node` and the script) and returns its exit code. */
export async function run(args: readonly string[], io: Io): Promise<number> {
  let parsed: ReturnType<typeof parseCommand>;
  try {
    parsed = parseCommand(args);
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    // parseArgs reports unknown and malformed options as a TypeError with a usable message.
    io.stderr(`unflake: ${error.message.split("\n")[0]}\n\n${USAGE}`);
    return EXIT.error;
  }
  const { values, positionals } = parsed;

  if (values.version) {
    io.stdout(`unflake ${await cliVersion()} (parser ${PARSER_VERSION})\n`);
    return EXIT.ok;
  }
  const [command, ...patterns] = positionals;
  if (values.help) {
    io.stdout(USAGE);
    return EXIT.ok;
  }
  if (command === undefined) {
    io.stdout(USAGE);
    return EXIT.error;
  }
  if (command !== "analyze") {
    io.stderr(`unflake: unknown command "${command}"\n\n${USAGE}`);
    return EXIT.error;
  }
  if (patterns.length === 0) {
    io.stderr(`unflake: name at least one report or glob\n\n${USAGE}`);
    return EXIT.error;
  }
  const format = values.format;
  if (format !== undefined && !isFormat(format)) {
    io.stderr(`unflake: unknown format "${format}"; use one of ${REPORT_FORMATS.join(", ")}\n`);
    return EXIT.error;
  }

  const absolute = (path: string) => (isAbsolute(path) ? path : resolve(io.cwd, path));
  return analyze(patterns, io, {
    json: values.json === true,
    format,
    repoRoot: values["repo-root"] === undefined ? gitRoot(io.cwd) : absolute(values["repo-root"]),
    vitestRoot: values["vitest-root"] === undefined ? undefined : absolute(values["vitest-root"]),
  });
}

function parseCommand(args: readonly string[]) {
  return parseArgs({
    args: [...args],
    allowPositionals: true,
    strict: true,
    options: {
      json: { type: "boolean" },
      format: { type: "string" },
      "repo-root": { type: "string" },
      "vitest-root": { type: "string" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
    },
  });
}

const isFormat = (value: string): value is ReportFormat =>
  REPORT_FORMATS.some((format) => format === value);

interface AnalyzeOptions {
  readonly json: boolean;
  readonly format: ReportFormat | undefined;
  readonly repoRoot: string;
  readonly vitestRoot: string | undefined;
}

async function analyze(patterns: readonly string[], io: Io, options: AnalyzeOptions) {
  const files = await expand(patterns, io.cwd);
  if (files.length === 0) {
    io.stderr(`unflake: no files match ${patterns.join(", ")}\n`);
    return EXIT.error;
  }

  const reports: TestReport[] = [];
  let unreadable = 0;
  for (const file of files) {
    let text: string;
    try {
      text = await readFile(resolve(io.cwd, file), "utf8");
    } catch (error) {
      io.stderr(`unflake: couldn't open ${file}: ${(error as NodeJS.ErrnoException).code}\n`);
      unreadable += 1;
      continue;
    }
    const format = options.format ?? detectFormat(text);
    if (format === undefined) {
      io.stderr(`unflake: skipped ${file}: not a test report Unflake can read\n`);
      continue;
    }
    const result = parseReport(text, format, {
      repoRoot: options.repoRoot,
      ...(options.vitestRoot === undefined ? {} : { vitestRoot: options.vitestRoot }),
    });
    if (!result.ok) {
      io.stderr(`unflake: couldn't read ${file} as ${format}: ${describeError(result.error)}\n`);
      unreadable += 1;
      continue;
    }
    reports.push(result.report);
  }

  if (reports.length > 0) {
    const digest = toDigest(reports);
    io.stdout(
      options.json ? `${JSON.stringify(digest, null, 2)}\n` : renderSummary(digest, reports.length),
    );
    if (unreadable === 0) return hasFailures(digest) ? EXIT.failed : EXIT.ok;
  } else if (unreadable === 0) {
    io.stderr("unflake: none of the files is a test report Unflake can read\n");
  }
  return EXIT.error;
}

const hasFailures = (digest: Digest) =>
  digest.failedFiles.length > 0 ||
  digest.tests.some((test) => outcomeOf(test.attempts) === "failed");

/** Files matching any of the patterns, each once, sorted so output doesn't depend on the OS. */
async function expand(patterns: readonly string[], cwd: string): Promise<string[]> {
  const files = new Set<string>();
  for (const pattern of patterns) {
    for await (const path of glob(pattern, { cwd })) {
      // Forward slashes on every OS, so messages and their order match across platforms.
      if ((await stat(resolve(cwd, path))).isFile()) files.add(path.split(sep).join("/"));
    }
  }
  return [...files].sort();
}

/** The nearest directory at or above `cwd` with a `.git`, or `cwd` itself. */
function gitRoot(cwd: string): string {
  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    if (existsSync(join(dir, ".git"))) return dir;
    if (dirname(dir) === dir) return resolve(cwd);
  }
}

async function cliVersion(): Promise<string> {
  const manifest = await readFile(new URL("../package.json", import.meta.url), "utf8");
  return (JSON.parse(manifest) as { version: string }).version;
}
