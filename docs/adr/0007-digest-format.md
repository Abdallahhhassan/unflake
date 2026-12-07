# 0007. Describe a run in a versioned JSON digest (v1)

- **Status:** Proposed
- **Date:** 2026-12-07

## Context

- [ADR-0002](0002-parse-reports-on-the-client.md) decided that reports are parsed in CI and only
  a normalized digest leaves it. It names the contents (run metadata, test identities, per-attempt
  outcomes and durations, `schemaVersion`, `parserVersion`) but not the format.
- The digest is the contract between every client (CLI, Action, and any old version of them still
  running in someone's CI) and the server. Digests are stored in R2 and replayed when scoring
  changes, so a v1 digest must stay readable for as long as it is stored. That makes the format
  hard to reverse.
- The CLI's `--json` output needs a stable shape too. Using the digest for it means one format to
  document, test and keep compatible.
- A job can produce several reports (shards, one per package, JSON and JUnit side by side), and a
  test's identity can be spelled more than one way before normalization (ADR-0005).
- `@unflake/core` can't read files or the clock, so it can't look up its own version or a
  timestamp at run time.

## Decision

1. **A digest is one JSON object** describing what one job's reports say about a run:

   | Field           | Type             | Meaning                                                            |
   | --------------- | ---------------- | ------------------------------------------------------------------ |
   | `schemaVersion` | `1`              | This format                                                        |
   | `parserVersion` | string           | Version of `@unflake/core` that parsed the reports                 |
   | `run`           | object           | Where the reports came from; every field optional (below)          |
   | `tests`         | array of tests   | One entry per test ID, in report order                             |
   | `failedFiles`   | array of strings | Repository-relative files that failed outside any test, no repeats |

   A test is `{ id, identity, attempts }`:
   - `id` is the test's ID (ADR-0005), and readers reject a digest whose `id` isn't the ID of its
     `identity`.
   - `identity` is the **normalized** identity: `framework`, optional `file`, `suite` (array of
     strings) and `name`.
   - `attempts` is a non-empty array of `{ outcome, durationMs? }`, with `outcome` one of
     `passed`, `failed`, `errored` or `skipped`, and `durationMs` a non-negative number.

   `run` may hold `repository` (`owner/name`), `commit`, `ref`, `runId`, `job` (strings),
   `runAttempt` and `pullRequest` (positive integers). The CLI may leave it empty; the server will
   require what it needs to key an upload.

2. **Reports are merged by test ID.** When the same test appears in several reports, its attempts
   are concatenated into one entry. Splitting one job's reports across shards therefore loses
   nothing. Passing the same run's results twice (say, JSON and JUnit) doubles their attempts, so
   clients should pass each result once.
3. **Failure output is not part of v1** (ADR-0002). Nothing in a digest comes from a failure
   message.
4. **Versioning.** Within v1, fields may be added, and readers ignore fields they don't know.
   Removing or changing the meaning of a field needs `schemaVersion: 2` and a reader that keeps
   accepting v1. `parserVersion` is `@unflake/core`'s package version, kept in code and checked
   against `package.json` by a test.
5. **Core owns the format:** `toDigest` builds a digest from parsed reports, and `readDigest`
   validates untrusted text against it, returning a typed digest or the first value that doesn't
   fit. The reader is the executable schema; this ADR is its description.

## Consequences

- The CLI, the Action and the server share one implementation and one set of tests.
- Readers stay simple: a v1 reader accepts any v1 digest, including ones with newer optional
  fields.
- A mistake in the format is expensive. Anything we get wrong in v1 stays readable forever, which
  is why v1 holds only what ADR-0002 lists.
- Digests repeat each test's identity next to its ID. That costs bytes, but lets the server show
  a test without a lookup and check each ID. Gzip removes most of the repetition (R2 stores digests
  compressed).
- Durations are kept as reported. A later version can round them if size matters.

## Alternatives considered

- **IDs only, identities stored once on the server.** Smaller, but the server couldn't verify IDs
  or show a test it hasn't seen before, and a client bug in hashing would go unnoticed.
- **One entry per report instead of per test.** Mirrors the inputs, but every reader would need to
  merge shards itself, and it would invite each to do it differently.
- **A binary format (CBOR, Protocol Buffers).** Smaller and faster, but adds a dependency on both
  sides and makes digests hard to read while debugging. Gzipped JSON is small enough at our sizes.
- **JSON Schema as the source of truth.** Useful for other-language clients, but checking it needs
  a validator dependency in core. It can be generated from the reader later if a client needs it.
