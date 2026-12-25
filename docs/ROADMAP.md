# Roadmap

Each milestone ends in something usable. Estimates assume part-time work.

## M0: Foundations (done)

- [x] pnpm monorepo with a version catalog, Node 24, strict TypeScript 7
- [x] Biome (lint + format), Vitest with coverage thresholds, fast-check property tests
- [x] `packages/core` domain model: attempts, outcomes, run summary (100% covered)
- [x] `core` compiles without Node or DOM types, so I/O there is a compile error
- [x] CI workflow, Dependabot with a 7-day cooldown, PR and issue templates
- [x] ADRs 0001–0004, `ARCHITECTURE.md`, `PRODUCT.md`, `AGENTS.md`
- [x] First generated fixture (Vitest JUnit + JSON) with automatic provenance and scrubbing
- [x] First push: CI green on GitHub
- [x] Repository settings: a `main` ruleset (PRs required, CI check required, no force pushes or
      deletions), CodeQL default setup, secret scanning with push protection, private
      vulnerability reporting

## M1: Core engine and CLI (weeks 1–2)

- [x] `feat(core)`: stable test identity (hash of framework, file, suite path, name) with
      normalization rules and property tests ([ADR-0005](adr/0005-test-identity.md))
- [x] `docs(adr)`: choose an XML parser that runs in both Node and Workers
      ([ADR-0006](adr/0006-xml-parser.md))
- [x] `feat(core)`: Vitest JSON adapter that detects retry flakes from `failureMessages` on passed
      tests (see `fixtures/README.md`)
- [x] `feat(core)`: generic JUnit XML parser; Vitest JUnit dialect (suite path joined into the name, e.g. `checkout > applies coupon`)
- [x] `test(fixtures)`: Vitest case that fails twice before passing. Confirmed: `failureMessages`
      holds one entry per error, not per attempt
- [x] `test(fixtures)` + `feat(core)`: Playwright JSON: every attempt, per project, including
      `test.fail()`, `repeatEach` and files that fail to load
- [x] `test(fixtures)` + `feat(core)`: pytest JUnit, including reruns, which it writes as extra
      testcases that look like passes
- [ ] `test(fixtures)` + `feat(core)`: gotestsum and Maven Surefire (`flakyFailure` /
      `rerunFailure`), each fixture-first
- [x] `feat(core)`: digest format v1 (`schemaVersion`, `parserVersion`), validated by `readDigest`
      ([ADR-0007](adr/0007-digest-format.md))
- [x] `feat(cli)`: `unflake analyze <glob>`: detects each report's format, prints failed and
      flaky tests by file, or the digest with `--json`; exit codes 0/1/2
- [ ] `chore`: publish `@unflake/core` 0.1.0 (drop `private`, add Changesets)

## M2: GitHub Action (weeks 2–3)

- [x] Action parses reports, writes a job summary, honors a local quarantine file with expiring
      entries ([ADR-0008](adr/0008-github-action.md))
- [x] Fail-open behavior with tests: one pure decision table, property-tested; the entry point
      fails open even when Unflake's own code can't load
- [x] Dogfood: this repository's CI runs the Action on its own Vitest JSON reports and shows the
      job summary
- [x] Bundle the Action into one file, and a workflow that releases it as a tag
      ([ADR-0009](adr/0009-release-the-action-as-a-bundle.md))
- [ ] Release: run that workflow for 0.1.0, so other repositories can use `v0`

## M3: Hosted history (weeks 3–5)

- [ ] Spike: Durable Object ingest cost on the free plan (ADR-0004)
- [ ] Decide fork PR handling (ADR-0003)
- [ ] Worker + OIDC ingest, Durable Object per repo, R2 digests
- [ ] Scoring with a confidence bound, plus verdicts
- [ ] GitHub App: check runs and one sticky comment
- [ ] Dashboard v1: leaderboard, per-test timeline

## M4: Quarantine and alerts (weeks 5–7)

- [ ] Time-boxed, server-managed quarantine; tests leave quarantine automatically once fixed
- [ ] Auto-opened issues for new flakes; Slack and Discord webhooks; weekly digest

## M5: Monetization (weeks 7–9)

- [ ] Organizations, plans and quotas; merchant-of-record billing; landing page and docs;
      terms and privacy policy; GitHub Marketplace listing

## M6: Growth

- [ ] CLI uploads from other CI providers; cost-of-flakiness report; root-cause hints; an
      agent-facing API
