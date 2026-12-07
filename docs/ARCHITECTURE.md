# Architecture

This describes the **target** design. The _Status_ column says what exists today. The ADRs in
[`docs/adr/`](adr/README.md) record _why_. When reality diverges, update both.

## Overview

```
  Customer's GitHub Actions job                          Cloudflare
 ┌──────────────────────────────┐            ┌───────────────────────────────────────────┐
 │ tests -> junit.xml / json    │            │  Worker (Hono)                            │
 │                              │  digest +  │   - verify OIDC JWT (GitHub JWKS)         │
 │ unflake/action               │  OIDC JWT  │   - size limits, rate limits              │
 │  - parse reports LOCALLY     │ ─────────► │   - route to the repo's Durable Object    │
 │  - normalize + identify      │            │                                           │
 │  - small gzipped digest      │ ◄───────── │  Durable Object (one per repo)            │
 │  - write job summary         │  verdicts  │   - single writer: events, aggregates     │
 │  - apply quarantine (opt-in) │            │   - SQLite: tests, failure events, runs   │
 └──────────────────────────────┘            │                                           │
                                             │  R2:  digests/{repo}/{date}/{run}.json.gz │
  GitHub                                     │  D1:  users, orgs, installations, plans   │
 ┌──────────────────────────────┐  webhooks  │                                           │
 │ Unflake GitHub App           │ ─────────► │  Worker: webhook handler (HMAC verified)  │
 │  - check runs / PR comment   │ ◄───────── │  Static assets: dashboard                 │
 └──────────────────────────────┘  REST API  └───────────────────────────────────────────┘
```

## Components

| Component         | Responsibility                                                                                               | Runs on                    | Status                                                                                              |
| ----------------- | ------------------------------------------------------------------------------------------------------------ | -------------------------- | --------------------------------------------------------------------------------------------------- |
| `packages/core`   | Normalized model, report parsers, test identity, flake evidence, scoring, verdicts. **Pure functions only.** | Anywhere                   | Model, test identity, Vitest JSON, Playwright JSON and JUnit XML parsers built; more dialects in M1 |
| `packages/cli`    | Read report files, call core, print a summary or upload                                                      | Developer machines, any CI | `unflake analyze` built: summary or digest; upload in M6                                            |
| `packages/action` | Parse, summarize, upload with OIDC, apply quarantine, **fail open**                                          | GitHub Actions runners     | M2                                                                                                  |
| `apps/api`        | Auth, routing, GitHub App webhooks, REST API, one Durable Object per repo                                    | Cloudflare Workers         | M3                                                                                                  |
| `apps/web`        | Dashboard: flaky-test leaderboard, per-test timeline, quarantine                                             | Worker static assets       | M3                                                                                                  |

## Flow: a pull request run fails

1. Tests run in the customer's job and write reports.
2. The Action parses them with `core` into a normalized digest. Failure output is excluded by
   default ([ADR-0002](adr/0002-parse-reports-on-the-client.md)).
3. The Action uploads the digest with a GitHub OIDC token
   ([ADR-0003](adr/0003-authenticate-uploads-with-github-oidc.md)).
4. The Worker verifies the token, enforces size and rate limits, and forwards the digest to the
   repository's Durable Object ([ADR-0004](adr/0004-durable-object-per-repository.md)).
5. The Durable Object does the following:
   - records failure and flake events,
   - updates aggregates,
   - stores the digest in R2,
   - returns a verdict for each failure: `FLAKY`, `BROKEN_ON_MAIN`, `NEW_FAILURE` or `UNKNOWN`,
     with the evidence behind it.
6. The Action writes the verdicts to the job summary. The GitHub App posts a check run and
   updates one sticky comment.
7. **If anything in steps 3–6 fails,** the Action logs a warning and exits with the test step's
   original result. Unflake never turns a green build red.

**Idempotency:** each upload is keyed by `(repository_id, run_id, run_attempt, job)`, so the Action
can retry safely.

## Data

| Store                            | Holds                                                    | Why there                                                                       |
| -------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------- |
| R2                               | Raw digests, one object per run                          | Replayable source of truth; scores can be recomputed when the algorithm changes |
| Durable Object SQLite (per repo) | Tests, failure events, aggregates, quarantine list       | Single writer, data next to compute, tenant isolation                           |
| D1                               | Users, organizations, installations, repositories, plans | Low churn, relational, cross-repo queries                                       |

## Constraints that shape the design

These are free-tier limits, checked 2026-12-02. Re-check them before relying on a number.

| Limit                            | Value                                                          | Shapes                                                        |
| -------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------- |
| Workers CPU per request (free)   | 10 ms                                                          | Parse on the client (ADR-0002); keep the Worker a thin router |
| Workers requests (free)          | 100,000 / day                                                  | One upload per job, never per test                            |
| D1 rows written (free, enforced) | 100,000 / day                                                  | D1 only for low-churn data (ADR-0004)                         |
| D1 database size (free)          | 500 MB                                                         | Same                                                          |
| Durable Objects (free)           | SQLite-backed only; 5 GB total                                 | Per-repo state with bounded retention                         |
| R2 (free)                        | 10 GB-month, 1M writes and 10M reads per month, no egress fees | Compact, gzipped digests                                      |

## Quality attributes

- **Correctness:** parsers are tested against real fixtures, and scoring invariants are enforced
  with property-based tests.
- **Security:** OIDC uploads, HMAC-verified webhooks, least-privilege GitHub App permissions,
  minimal data. See [`SECURITY.md`](../SECURITY.md).
- **Reliability:** idempotent ingest, and the Action fails open.
- **Privacy:** no source code is collected; failure output is opt-in and truncated; retention
  follows the plan.
- **Portability:** storage sits behind ports. Cloudflare is an adapter, never a dependency of
  `core`.
