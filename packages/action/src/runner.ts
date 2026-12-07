// The little of the GitHub Actions runner protocol the Action needs: workflow commands on stdout,
// and files named by environment variables for outputs and the job summary. Unflake implements it
// rather than depend on @actions/core (docs/adr/0008-github-action.md).

/** Escapes a workflow command's message so that it stays one line. */
export const escapeData = (text: string): string =>
  text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");

/** Escapes a workflow command's property value, where `:` and `,` are separators too. */
export const escapeProperty = (text: string): string =>
  escapeData(text).replaceAll(":", "%3A").replaceAll(",", "%2C");

export type Level = "notice" | "warning" | "error";

/** A workflow command that adds an annotation with `message`. */
export const annotation = (level: Level, message: string, title = "Unflake"): string =>
  `::${level} title=${escapeProperty(title)}::${escapeData(message)}\n`;

/**
 * Wraps text that may contain workflow commands, such as test names from a report, so that the
 * runner prints it and doesn't execute it. `token` must be unguessable to whoever wrote the text.
 */
export const verbatim = (text: string, token: string): string =>
  `::stop-commands::${token}\n${text.endsWith("\n") ? text : `${text}\n`}::${token}::\n`;

/** A collapsible group in the log. */
export const group = (title: string, body: string): string =>
  `::group::${escapeData(title)}\n${body}::endgroup::\n`;

/**
 * Lines for `$GITHUB_OUTPUT`. The heredoc form takes any value; `token` is the delimiter, so it
 * mustn't occur in a value.
 */
export function outputLines(outputs: Readonly<Record<string, string>>, token: string): string {
  const delimiter = `ghadelimiter_${token}`;
  return Object.entries(outputs)
    .map(([name, value]) => {
      if (value.includes(delimiter)) throw new Error(`output ${name} contains its delimiter`);
      return `${name}<<${delimiter}\n${value}\n${delimiter}\n`;
    })
    .join("");
}
