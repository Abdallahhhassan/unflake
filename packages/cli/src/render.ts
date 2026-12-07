import { type Digest, type DigestTest, outcomeOf, type ParseError, summarize } from "@unflake/core";

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** The human-readable summary `unflake analyze` prints. Plain ASCII, so any terminal shows it. */
export function renderSummary(digest: Digest, reportCount: number): string {
  const counts = summarize(digest.tests);
  const lines = [
    `Read ${plural(reportCount, "report")}: ${plural(counts.total, "test")}, ` +
      `${counts.passed} passed, ${counts.failed} failed, ${counts.flaky} flaky, ` +
      `${counts.skipped} skipped.`,
  ];

  const failed = digest.tests.filter((test) => outcomeOf(test.attempts) === "failed");
  const flaky = digest.tests.filter((test) => outcomeOf(test.attempts) === "flaky");
  if (failed.length > 0) lines.push("", `Failed (${failed.length})`, ...byFile(failed));
  if (flaky.length > 0) {
    lines.push("", `Flaky: failed, then passed, in this run (${flaky.length})`, ...byFile(flaky));
  }
  if (digest.failedFiles.length > 0) {
    lines.push(
      "",
      `Failed outside any test (${digest.failedFiles.length})`,
      ...digest.failedFiles.map((file) => `  ${file}`),
    );
  }
  if (failed.length === 0 && flaky.length === 0 && digest.failedFiles.length === 0) {
    lines.push("", "No failed or flaky tests.");
  }
  return `${lines.join("\n")}\n`;
}

/** Tests grouped under their file, files in the order they first appear. */
function byFile(tests: readonly DigestTest[]): string[] {
  const groups = new Map<string, DigestTest[]>();
  for (const test of tests) {
    const file = test.identity.file ?? "(no file)";
    groups.set(file, [...(groups.get(file) ?? []), test]);
  }
  return [...groups].flatMap(([file, group]) => [
    `  ${file}`,
    ...group.map(({ identity, attempts }) => {
      const title = [...identity.suite, identity.name].join(" > ");
      return `    ${title}  [${attempts.map((attempt) => attempt.outcome).join(", ")}]`;
    }),
  ]);
}

/** Why a report couldn't be read, in a sentence that quotes none of the report. */
export function describeError(error: ParseError): string {
  switch (error.kind) {
    case "syntax":
      return error.line === undefined || error.column === undefined
        ? error.message
        : `${error.message} (line ${error.line}, column ${error.column})`;
    case "doctype":
      return "it declares a DOCTYPE, which Unflake refuses for safety";
    case "shape":
      return `expected ${error.expected} at ${error.path}`;
    case "outside-repo":
      return `test file ${error.file} is outside the repository; set --repo-root`;
    default:
      return assertNever(error);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unhandled value: ${JSON.stringify(value)}`);
}
