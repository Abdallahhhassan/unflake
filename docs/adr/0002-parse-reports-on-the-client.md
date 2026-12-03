# 0002. Parse test reports on the client; ingest normalized digests

- **Status:** Accepted
- **Date:** 2026-12-03

## Context

- Test reports come in many dialects: JUnit XML as written by different frameworks, Vitest and
  Playwright JSON, Maven Surefire extensions. Large suites produce multi-megabyte files.
- The hosted backend targets Cloudflare Workers. On the free plan a Worker gets **10 ms of CPU per
  request**. Parsing XML for thousands of tests would blow through that, and on any plan it would
  make us pay compute for every customer run.
- Raw reports contain failure messages and stack traces: absolute paths, values from assertions,
  and sometimes secrets. Our first fixture
  ([`fixtures/README.md`](../../fixtures/README.md)) shows Vitest's JSON stack traces are dominated
  by `node_modules` paths.
- The CLI must be useful offline, with no account (a product principle). It needs the parsers on
  the client anyway.

## Decision

1. All parsing and normalization lives in `@unflake/core` and runs **in the customer's CI** (via the
   Action or CLI) or on a developer's machine.
2. The server accepts only a **normalized, versioned digest**:
   - run metadata,
   - test identities,
   - per-attempt outcomes and durations,
   - `schemaVersion` and `parserVersion`.
3. Failure messages are **excluded by default**. They will be opt-in and truncated, behind a
   separate decision once the dashboard needs them.

## Consequences

- Server CPU per upload is small and predictable, which keeps us on free or cheap tiers.
- Less sensitive data leaves customer infrastructure.
- One implementation of each parser powers the CLI, the Action and tests.
- Parser fixes reach users only through Action and CLI releases, so old clients keep old behavior.
  The digest carries `parserVersion` so the server can flag or reject known-bad versions.
- Information a parser drops can't be recovered later. Scores can be recomputed from stored
  digests, but not from raw reports. This raises the bar for parser tests: we rely on real-world
  fixtures plus property tests.

## Alternatives considered

- **Upload raw reports and parse on the server.** The client becomes trivial, but server cost scales
  with report size, the free-tier CPU limit makes it impractical, and we would hold more sensitive
  data.
- **Upload raw reports to storage and parse in a background job.** Same privacy and cost problems,
  plus more infrastructure to run.
