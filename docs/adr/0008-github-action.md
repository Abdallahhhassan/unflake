# 0008. Gate the job in a GitHub Action that fails open, with a local quarantine file

- **Status:** Accepted
- **Date:** 2026-12-07

## Context

The GitHub Action is Unflake's first integration (roadmap M2). It runs after a job's tests, reads
their reports and writes a job summary. Teams also want it to keep a known-flaky test from
failing the build while someone fixes it. That makes the Action a gate: its exit code can turn a
red job green. Getting that wrong either hides real failures or fails builds that passed.

Some facts shape the design:

- A step that fails stops the job unless it sets `continue-on-error: true`. In that case
  `steps.<id>.outcome` is still `failure`, but `steps.<id>.conclusion` is `success`. For a later
  step to override a failure, the test step must continue on error and hand that step its
  outcome.
- A test step fails for reasons a report doesn't show: a coverage threshold, a crash before the
  report was written, a timeout. A report with no failed tests doesn't mean the step passed.
- A reference to a step ID that doesn't exist, such as `${{ steps.tset.outcome }}`, evaluates to
  an empty string. It doesn't raise an error.
- The architecture promises that Unflake never turns a green build red, and that the Action
  exits with the test step's own result if Unflake itself fails ([ARCHITECTURE.md]).
- Server-managed quarantine is planned for M4. Until then the list has to live in the
  repository, where changes are reviewed like code.

## Decision

**Inputs.**

| Input             | Required | Meaning                                                                                  |
| ----------------- | -------- | ---------------------------------------------------------------------------------------- |
| `reports`         | yes      | Report files or globs, one per line, relative to the workspace                           |
| `test-outcome`    | no       | `${{ steps.<test step id>.outcome }}`. Without it the Action only reports                |
| `quarantine-file` | no       | Path to the quarantine list. Default: `.github/unflake-quarantine.json`, read if present |

The Action finds each report's format from its content, as `unflake analyze` does. It writes the
job summary, a digest file ([ADR-0007](0007-digest-format.md)) and these outputs: `failed`,
`quarantined`, `flaky`, `digest-path`.

**Exit code.** One pure function decides it, from the test step's outcome and what the reports
say:

| `test-outcome`       | Reports read                                | Exit                                   |
| -------------------- | ------------------------------------------- | -------------------------------------- |
| `success`, `skipped` | anything                                    | 0: never turn green red                |
| `failure`            | not all read, or none                       | 1: fail open to the step's result      |
| `failure`            | a failure that no active entry covers       | 1                                      |
| `failure`            | no failures at all                          | 1: something else failed               |
| `failure`            | at least one failure, every one quarantined | **0**: the only way red turns green    |
| `cancelled`          | anything                                    | 1: the tests didn't finish             |
| empty or unknown     | a failure that no active entry covers       | 1: trust the reports                   |
| empty or unknown     | anything else                               | 0, with a warning that it only reports |

"Not all read" includes a line of `reports` that matches no file. List one line per expected
report: a runner that stops at the first failing package never writes the later reports, and
their tests mustn't count as quarantined just because they're missing.

A file that fails outside any test, such as a test file that doesn't load, is never covered:
nothing in it ran. Any error inside the Action, including one while loading its own code, leads
to the same exit code as an unreadable report.

**Quarantine file.** It's JSON, so reading it needs no new dependency:

```json
{
  "tests": [
    {
      "id": "043fb38dbe6819f370072c8955fea237",
      "name": "mobile > receipt > fits a narrow screen",
      "reason": "Fails on narrow viewports in CI, see #42",
      "expires": "2027-01-31"
    }
  ]
}
```

- `id` is the test ID ([ADR-0005](0005-test-identity.md)). The job summary prints the ID of every
  failed test, so people can copy it.
- `reason` and `expires` are required. An entry covers its test through the end of its
  `expires` day (UTC). After that the test fails the job again, and the summary lists the entry
  as expired. Quarantine can be extended, but it can't be forgotten.
- `name` is optional and only helps people read the file.
- Unknown keys are errors, because a misspelled `expires` mustn't go unnoticed. An unreadable
  file quarantines nothing and produces a warning. That errs towards a red build, never towards
  a hidden failure.

**Untrusted text.** Test names come from reports, and a pull request controls them. The Action
escapes them in the job summary so that they render as text, and it prints them to the log only
between `::stop-commands::` markers, so that a name can't issue a workflow command.

**Distribution.** For now the Action runs from a checkout of this repository after
`pnpm install && pnpm build` (`uses: ./packages/action`), which is how this repository
dogfoods it. Publishing it for other repositories needs a self-contained bundle and a release tag.
That's tracked on the roadmap and will get its own decision.

## Consequences

- To quarantine, a workflow must set `continue-on-error: true` on the test step and pass
  `test-outcome`. The README shows the exact steps.
- The decision table is a pure function, so it's tested exhaustively, including the property
  that a `success` outcome always exits 0.
- A mis-wired `test-outcome` can't hide a failure that the reports show. It can hide a failure
  the reports don't show, such as a coverage threshold, but only if the step also continues on
  error. The warning names that risk.
- Quarantine needs no server. When M4 moves it to the server, this file format can still be read
  or imported.

## Alternatives considered

- **Use `@actions/core` for inputs, outputs and the summary.** We'd rather not add a runtime
  dependency for this. The protocol is a few environment variables and files, and we use about
  60 lines of it.
- **Match quarantine entries by file and title.** That's easier to write by hand, but a renamed
  suite would silently fall out of quarantine, or worse, match another test. Test IDs are the
  identity the rest of Unflake uses.
- **Entries without an expiry date.** Permanent quarantine is how flaky suites rot. Requiring a
  date costs one line per entry.
- **YAML instead of JSON.** It's friendlier to edit, but it needs a parser dependency and has
  well-known ambiguities (`no` read as `false`, for example).
- **Report-only Action, no gate.** That's safer, but it doesn't meet the need that motivates
  quarantine. The gate is opt-in through `test-outcome`.

[ARCHITECTURE.md]: ../ARCHITECTURE.md
