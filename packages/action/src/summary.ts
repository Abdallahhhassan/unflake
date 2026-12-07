import {
  type Digest,
  type DigestTest,
  type QuarantineEntry,
  summarize,
  type Triage,
} from "@unflake/core";
import type { Decision } from "./decide.js";

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** Rows per table. A job summary is capped at 1 MiB, and nobody reads row 500. */
export const MAX_ROWS = 50;

export interface SummaryInput {
  readonly digest: Digest;
  readonly triage: Triage;
  readonly reportCount: number;
  readonly decision: Decision;
  /** Problems with reports or the quarantine file, already free of report contents. */
  readonly problems: readonly string[];
}

/** The job summary, in GitHub-flavored Markdown. Every value from a report is escaped. */
export function renderSummary({
  digest,
  triage,
  reportCount,
  decision,
  problems,
}: SummaryInput): string {
  const counts = summarize(digest.tests);
  const parts = [
    "## Unflake",
    "",
    `${plural(counts.total, "test")} in ${plural(reportCount, "report")}: ` +
      `**${triage.failed.length} failed**, ${triage.quarantined.length} quarantined, ` +
      `${counts.flaky} flaky, ${counts.passed} passed, ${counts.skipped} skipped.`,
    "",
    `**${decision.exitCode === 0 ? "Pass" : "Fail"}:** ${escapeMarkdown(decision.reason)}`,
  ];

  if (problems.length > 0) {
    parts.push("", "> [!WARNING]", ...problems.map((problem) => `> ${escapeMarkdown(problem)}  `));
  }
  if (triage.failed.length > 0) {
    parts.push(
      "",
      `### Failed (${triage.failed.length})`,
      "",
      ...table(
        ["Test", "Attempts", "ID"],
        triage.failed.map((test) => [title(test), attempts(test), code(test.id)]),
      ),
    );
  }
  if (triage.failedFiles.length > 0) {
    parts.push(
      "",
      `### Failed outside any test (${triage.failedFiles.length})`,
      "",
      "Nothing in these files ran, so quarantine can't cover them.",
      "",
      ...list(triage.failedFiles.map(escapeMarkdown)),
    );
  }
  if (triage.quarantined.length > 0) {
    parts.push(
      "",
      `### Quarantined (${triage.quarantined.length})`,
      "",
      ...table(
        ["Test", "Attempts", "Reason", "Until"],
        triage.quarantined.map(({ test, entry }) => [
          title(test),
          attempts(test),
          escapeMarkdown(entry.reason),
          entry.expires,
        ]),
      ),
    );
  }
  if (triage.flaky.length > 0) {
    parts.push(
      "",
      `### Flaky: failed, then passed, in this run (${triage.flaky.length})`,
      "",
      ...table(
        ["Test", "Attempts", "ID"],
        triage.flaky.map((test) => [title(test), attempts(test), code(test.id)]),
      ),
    );
  }
  if (triage.expired.length > 0) {
    parts.push(
      "",
      `### Expired quarantine entries (${triage.expired.length})`,
      "",
      "These cover nothing any more. Fix the test, or extend the entry with a new reason.",
      "",
      ...table(
        ["ID", "Name", "Reason", "Expired after"],
        triage.expired.map((entry: QuarantineEntry) => [
          code(entry.id),
          escapeMarkdown(entry.name ?? ""),
          escapeMarkdown(entry.reason),
          entry.expires,
        ]),
      ),
    );
  }
  if (triage.failed.length > 0) {
    parts.push(
      "",
      "<sub>To quarantine a test, add its ID to `.github/unflake-quarantine.json` with a " +
        "reason and an expiry date.</sub>",
    );
  }
  return `${parts.join("\n")}\n`;
}

function table(header: readonly string[], rows: readonly (readonly string[])[]): string[] {
  const shown = rows.slice(0, MAX_ROWS);
  const lines = [
    `| ${header.join(" | ")} |`,
    `| ${header.map(() => "---").join(" | ")} |`,
    ...shown.map((row) => `| ${row.join(" | ")} |`),
  ];
  if (rows.length > shown.length) lines.push("", `…and ${rows.length - shown.length} more.`);
  return lines;
}

function list(items: readonly string[]): string[] {
  const shown = items.slice(0, MAX_ROWS).map((item) => `- ${item}`);
  if (items.length > MAX_ROWS) shown.push("", `…and ${items.length - MAX_ROWS} more.`);
  return shown;
}

const title = ({ identity }: DigestTest): string => {
  const path = [...identity.suite, identity.name].map(escapeMarkdown).join(" › ");
  return identity.file === undefined
    ? path
    : `${path}<br><sub>${escapeMarkdown(identity.file)}</sub>`;
};

const attempts = ({ attempts }: DigestTest): string =>
  attempts.map((attempt) => attempt.outcome).join(", ");

/** Test IDs are 32 hex digits, so a code span needs no escaping. */
const code = (id: string): string => `\`${id}\``;

/**
 * Text from a report, as Markdown that shows it literally: every ASCII punctuation character is
 * backslash-escaped (CommonMark allows that for all of them), which also defuses `|` in tables and
 * HTML tags, and line breaks become spaces.
 */
export const escapeMarkdown = (text: string): string =>
  text.replace(/\r\n|\r|\n/g, " ").replace(/[!-/:-@[-`{-~]/g, "\\$&");
