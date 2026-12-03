#!/usr/bin/env node
/**
 * Regenerates test-report fixtures by running the sample suites in fixtures/sources with the
 * real test framework, then scrubbing anything that identifies the machine that ran them.
 *
 * Usage: pnpm fixtures:generate
 *
 * The sample suites fail on purpose, so a non-zero exit from the framework is expected.
 * A missing report, or machine details surviving the scrub, is an error.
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
    source: "fixtures/sources/vitest-basic",
    outDir: "fixtures/reports/vitest",
    reports: { junit: "basic.junit.xml", json: "basic.json" },
  },
];

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Removes absolute paths, the hostname and the username from report text. */
function scrub(text) {
  const forward = repoRoot.replaceAll("\\", "/");
  const jsonEscaped = repoRoot.replaceAll("\\", "\\\\");
  let out = text.replace(/\r\n/g, "\n");
  for (const root of [jsonEscaped, repoRoot, forward]) {
    out = out.replace(new RegExp(escapeRegExp(root), "gi"), "<repo>");
  }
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

function frameworkVersion(name) {
  const manifest = join(repoRoot, "node_modules", name, "package.json");
  return JSON.parse(readFileSync(manifest, "utf8")).version;
}

function runVitest(suite) {
  const bin = join(repoRoot, "node_modules", "vitest", "vitest.mjs");
  if (!existsSync(bin)) throw new Error("vitest is not installed; run `pnpm install` first.");

  const outDir = join(repoRoot, suite.outDir);
  const junit = join(outDir, suite.reports.junit);
  const json = join(outDir, suite.reports.json);

  const result = spawnSync(
    process.execPath,
    [
      bin,
      "run",
      "--root",
      join(repoRoot, suite.source),
      "--reporter=junit",
      "--reporter=json",
      `--outputFile.junit=${junit}`,
      `--outputFile.json=${json}`,
    ],
    { cwd: repoRoot, stdio: "inherit", env: { ...process.env, CI: "", FORCE_COLOR: "0" } },
  );
  if (result.error) throw result.error;
  return { exitCode: result.status, files: [junit, json] };
}

for (const suite of suites) {
  mkdirSync(join(repoRoot, suite.outDir), { recursive: true });
  const { exitCode, files } = runVitest(suite);

  for (const file of files) {
    if (!existsSync(file)) throw new Error(`Expected report was not written: ${file}`);
    const cleaned = scrub(readFileSync(file, "utf8"));
    assertClean(cleaned, file);
    writeFileSync(file, cleaned);
  }

  const provenance = {
    generator: "scripts/generate-fixtures.mjs",
    source: suite.source,
    framework: suite.framework,
    frameworkVersion: frameworkVersion(suite.framework),
    node: process.version,
    frameworkExitCode: exitCode,
    generatedAt: new Date().toISOString(),
    reports: files.map((file) => relative(repoRoot, file).replaceAll("\\", "/")),
  };
  writeFileSync(
    join(repoRoot, suite.outDir, "provenance.json"),
    `${JSON.stringify(provenance, null, 2)}\n`,
  );
  console.log(`\n✔ ${suite.framework}: wrote ${provenance.reports.join(", ")}`);
}
