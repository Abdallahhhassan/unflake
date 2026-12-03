# 0004. One Durable Object per repository as the single writer

- **Status:** Proposed. To be validated with a spike at the start of M3.
- **Date:** 2026-12-03

## Context

- A repository's uploads arrive concurrently: matrix jobs, parallel workflows, re-runs. Updating
  per-test statistics from concurrent requests against a shared database needs transactions or
  locks to avoid lost updates.
- Verdicts need the repository's recent history quickly, while the Action is still running.
- On the Workers Free plan, D1 allows 100,000 rows written per day and 500 MB per database. Since
  September 2026 those limits are enforced: queries fail once they're exceeded. Writing a row per
  test per run would exhaust that with a single mid-sized customer.
- Durable Objects are available on the free plan with SQLite-backed storage. Each object processes
  its requests one at a time and has its own private database.

## Decision

- Each repository maps to exactly one Durable Object (`idFromName(repository_id)`). It is the
  **only writer** for that repository's test history, aggregates and quarantine list.
- Writes scale with **failures, not passes**:
  - failure and flake events are written immediately;
  - pass counts are folded into per-test daily aggregates in batches.
- Every raw digest is stored in R2. Aggregates are a projection that can be rebuilt from R2 when
  the scoring algorithm changes.
- D1 holds only low-churn relational data: users, organizations, installations, repositories and
  plans.
- Storage is accessed through a port (an interface in our code). The Durable Object implementation
  is one adapter, so a self-hosted Node + Postgres adapter remains possible.

## Consequences

- There are no races or distributed locks. Correctness follows from serial processing.
- Each tenant is isolated in its own database, and the data sits next to the compute that uses it.
- One very hot repository is limited by a single object's throughput. Mitigation: batch per run,
  then measure.
- Cross-repository views (organization dashboards) need a rollup path, such as periodic summaries
  into D1. They aren't free.
- This ties us to a Cloudflare-specific primitive, mitigated by the storage port.

**The spike must measure:**

- CPU and wall time per ingest on the free plan,
- rows written per run against the daily budget,
- storage used by a repository with 10,000 tests over 90 days.

## Alternatives considered

- **D1 only, with transactions.** Simpler at first, but write amplification hits the free-tier
  limit quickly, and every query crosses tenants.
- **Queue plus a batch writer.** Smooths writes, but adds latency to verdicts and infrastructure
  to run.
