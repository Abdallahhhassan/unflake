#!/usr/bin/env node
/**
 * Regenerates test-report fixtures by running the sample suites in fixtures/sources with the
 * real test framework, then scrubbing anything that identifies the machine that ran them.
 *
 * Usage: pnpm fixtures:generate [framework ...]
 *   e.g. `pnpm fixtures:generate playwright` regenerates only the Playwright fixtures.
 *
 * The sample suites fail on purpose, so a non-zero exit from the framework is expected.
 * A missing report, or machine details surviving the scrub, is an error.
 *
 * The pytest fixtures also need Python 3.10 or later on the PATH (or in $PYTHON). pytest itself is
 * installed into node_modules/.cache, at the versions fixtures/sources/pytest-requirements.txt pins.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { hostname, userInfo } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const suites = [
  {
    framework: "vitest",
    package: "vitest",
    source: "fixtures/sources/vitest-basic",
    outDir: "fixtures/reports/vitest",
    reports: { junit: "basic.junit.xml", json: "basic.json" },
    provenance: "provenance.json",
    run: runVitest,
  },
  {
    framework: "playwright",
    package: "@playwright/test",
    source: "fixtures/sources/playwright-basic",
    outDir: "fixtures/reports/playwright",
    reports: { json: "basic.json" },
    provenance: "basic.provenance.json",
    run: runPlaywright,
  },
  {
    framework: "playwright",
    package: "@playwright/test",
    source: "fixtures/sources/playwright-load-error",
    outDir: "fixtures/reports/playwright",
    reports: { json: "load-error.json" },
    provenance: "load-error.provenance.json",
    run: runPlaywright,
  },
  {
    framework: "pytest",
    source: "fixtures/sources/pytest-basic",
    outDir: "fixtures/reports/pytest",
    reports: { junit: "basic.junit.xml" },
    provenance: "basic.provenance.json",
    run: runPytest,
  },
  {
    framework: "pytest",
    source: "fixtures/sources/pytest-load-error",
    outDir: "fixtures/reports/pytest",
    reports: { junit: "load-error.junit.xml" },
    provenance: "load-error.provenance.json",
    run: runPytest,
  },
];

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Replaces `path` written as is, with forward slashes, or JSON-escaped. */
function replacePath(text, path, replacement) {
  let out = text;
  for (const form of [path.replaceAll("\\", "\\\\"), path, path.replaceAll("\\", "/")]) {
    out = out.replace(new RegExp(escapeRegExp(form), "gi"), replacement);
  }
  return out;
}

/** Removes absolute paths, the hostname and the username from report text. */
function scrub(text, file) {
  // XML can't hold a bare <repo>.
  const repo = file.endsWith(".xml") ? "&lt;repo&gt;" : "<repo>";
  let out = text.replace(/\r\n/g, "\n");
  out = replacePath(out, process.execPath, "node");
  out = replacePath(out, repoRoot, repo);
  return out.replace(/hostname="[^"]*"/g, 'hostname="fixture-host"');
}

/** Fails loudly if anything machine-identifying survived the scrub. */
function assertClean(text, file) {
  const secrets = [hostname(), userInfo().username].filter((value) => value.length >= 3);
  for (const value of secrets) {
    if (new RegExp(escapeRegExp(value), "i").test(text)) {
      throw new Error(`${file} still contains machine-identifying text; extend scrub().`);
    }
  }
}

function packageVersion(name) {
  const manifest = join(repoRoot, "node_modules", name, "package.json");
  return JSON.parse(readFileSync(manifest, "utf8")).version;
}

/** Runs a framework's CLI with this Node, from the repository root, without colors or CI mode. */
function runCli(bin, args, env = {}) {
  if (!existsSync(bin)) throw new Error(`${bin} is missing; run \`pnpm install\` first.`);
  const result = spawnSync(process.execPath, [bin, ...args], {
    cwd: repoRoot,
    stdio: "inherit",
    env: { ...process.env, CI: "", FORCE_COLOR: "0", ...env },
  });
  if (result.error) throw result.error;
  return result.status;
}

function runVitest(suite) {
  const outDir = join(repoRoot, suite.outDir);
  const junit = join(outDir, suite.reports.junit);
  const json = join(outDir, suite.reports.json);
  const exitCode = runCli(join(repoRoot, "node_modules", "vitest", "vitest.mjs"), [
    "run",
    "--root",
    join(repoRoot, suite.source),
    "--reporter=junit",
    "--reporter=json",
    `--outputFile.junit=${junit}`,
    `--outputFile.json=${json}`,
  ]);
  return { exitCode, files: [junit, json] };
}

function runPlaywright(suite) {
  const json = join(repoRoot, suite.outDir, suite.reports.json);
  const exitCode = runCli(
    join(repoRoot, "node_modules", "@playwright", "test", "cli.js"),
    ["test", "--config", `${suite.source}/playwright.config.ts`, "--reporter=list,json"],
    { PLAYWRIGHT_JSON_OUTPUT_FILE: json },
  );
  return { exitCode, files: [json] };
}

const PYTEST_REQUIREMENTS = join(repoRoot, "fixtures/sources/pytest-requirements.txt");

let pytestEnvironment;

/** The Python of a virtual environment that has exactly the pinned pytest packages. */
function pytestPython() {
  pytestEnvironment ??= createPytestEnvironment();
  return pytestEnvironment;
}

function createPytestEnvironment() {
  const directory = join(repoRoot, "node_modules/.cache/unflake-fixtures/pytest");
  const python = join(
    directory,
    process.platform === "win32" ? "Scripts/python.exe" : "bin/python",
  );
  const systemPython = process.env.PYTHON ?? (process.platform === "win32" ? "python" : "python3");
  if (!existsSync(python)) python3(systemPython, ["-m", "venv", directory]);
  python3(python, [
    "-m",
    "pip",
    "install",
    "--quiet",
    "--disable-pip-version-check",
    "--requirement",
    PYTEST_REQUIREMENTS,
  ]);
  return python;
}

/** Runs Python and returns its output. Any failure is an error. */
function python3(python, args) {
  const result = spawnSync(python, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${python} ${args.join(" ")} exited ${result.status}`);
  return result.stdout.trim();
}

function runPytest(suite) {
  const python = pytestPython();
  const junit = join(repoRoot, suite.outDir, suite.reports.junit);
  // From the suite's own directory, as a Python project runs its tests.
  const result = spawnSync(
    python,
    ["-m", "pytest", "-p", "no:cacheprovider", "--color=no", `--junitxml=${junit}`],
    {
      cwd: join(repoRoot, suite.source),
      stdio: "inherit",
      // UTC, because pytest writes the local time zone into the report.
      env: {
        ...process.env,
        CI: "",
        PYTEST_ADDOPTS: "",
        PYTHONDONTWRITEBYTECODE: "1",
        TZ: "UTC",
      },
    },
  );
  if (result.error) throw result.error;
  const pins = readFileSync(PYTEST_REQUIREMENTS, "utf8").matchAll(/^([\w-]+)==(\S+)$/gm);
  const { pytest, ...plugins } = Object.fromEntries([...pins].map(([, name, pin]) => [name, pin]));
  return {
    exitCode: result.status,
    files: [junit],
    versions: { frameworkVersion: pytest, plugins, python: python3(python, ["--version"]) },
  };
}

const only = process.argv.slice(2);
const selected = only.length === 0 ? suites : suites.filter((s) => only.includes(s.framework));
if (selected.length === 0) {
  const known = [...new Set(suites.map((suite) => suite.framework))].join(", ");
  throw new Error(`No fixtures for ${only.join(", ")}. Known frameworks: ${known}.`);
}

for (const suite of selected) {
  mkdirSync(join(repoRoot, suite.outDir), { recursive: true });
  const { exitCode, files, versions } = suite.run(suite);

  for (const file of files) {
    if (!existsSync(file)) throw new Error(`Expected report was not written: ${file}`);
    const cleaned = scrub(readFileSync(file, "utf8"), file);
    assertClean(cleaned, file);
    writeFileSync(file, cleaned);
  }

  const provenance = {
    generator: "scripts/generate-fixtures.mjs",
    source: suite.source,
    framework: suite.framework,
    ...(versions ?? { frameworkVersion: packageVersion(suite.package) }),
    node: process.version,
    frameworkExitCode: exitCode,
    generatedAt: new Date().toISOString(),
    reports: files.map((file) => relative(repoRoot, file).replaceAll("\\", "/")),
  };
  writeFileSync(
    join(repoRoot, suite.outDir, suite.provenance),
    `${JSON.stringify(provenance, null, 2)}\n`,
  );
  console.log(`\n✔ ${suite.source}: wrote ${provenance.reports.join(", ")}`);
}
