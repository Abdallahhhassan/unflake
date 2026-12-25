# Unflake

**Is this red build your fault, or is that test just flaky?**

Unflake reads your CI test reports. On every failed run, it tells you which failures are known
flaky tests and which ones your change caused, and shows the evidence. Teams can quarantine flaky
tests without hiding real failures.

> **Status: pre-alpha, not yet released.** The report parsers, the `unflake` CLI and the GitHub
> Action work, and this repository's own CI runs the Action. Run history and verdicts across runs
> (M3) are next. See the [roadmap](docs/ROADMAP.md).

## What works today

**Reading reports.** Unflake recognizes each format from its content:

| Format                   | Flaky evidence it reads                                                         |
| ------------------------ | ------------------------------------------------------------------------------- |
| JUnit XML, any framework | Failures, errors and skips per test case                                        |
| Vitest JUnit             | The same, with the suite path split back out of the test name                   |
| pytest JUnit             | Reruns by pytest-rerunfailures or flaky, files that fail to import              |
| Vitest JSON              | Retries: a test that passed after failing (`--retry`)                           |
| Playwright JSON          | Every attempt per project, `test.fail()`, `repeatEach`, files that fail to load |

Each test gets a stable ID, a hash of its framework, file, suite path and name
([ADR-0005](docs/adr/0005-test-identity.md)). A run becomes a versioned JSON digest
([ADR-0007](docs/adr/0007-digest-format.md)).

**The CLI** prints which tests failed, and which were flaky: they failed, then passed, in the same
run.

```console
$ unflake analyze "test-results/**/*.json"
Read 1 report: 11 tests, 3 passed, 4 failed, 3 flaky, 1 skipped.

Failed (4)
  e2e/checkout.spec.ts
    desktop > checkout > rejects an expired coupon  [failed]
    desktop > payments > refunds to an expired card  [failed, failed, failed]
    ...

Flaky: failed, then passed, in this run (3)
  e2e/checkout.spec.ts
    desktop > payments > charges the card under load  [failed, passed]
    mobile > receipt > fits a narrow screen  [failed, passed, failed, passed]
    ...
```

`--json` prints the digest instead. The exit code is 0 when nothing failed (flaky alone counts as
0), 1 when a test failed, and 2 when a report couldn't be read. Until the first release, run it
from a clone: `pnpm install && pnpm build`, then `node packages/cli/dist/main.js analyze …`.

**The GitHub Action** writes a job summary of failed, quarantined and flaky tests, with each
test's ID. It can also keep quarantined tests from failing the job:

```yaml
- id: test
  run: npm test
  continue-on-error: true # only if you quarantine; Unflake then decides
- uses: ./packages/action # from a checkout of this repository until v0 is released
  if: ${{ !cancelled() }}
  with:
    reports: |
      test-results/unit.json
      test-results/e2e.json
    test-outcome: ${{ steps.test.outcome }}
```

```jsonc
// .github/unflake-quarantine.json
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

The Action follows a few rules, set out with the full decision table in
[ADR-0008](docs/adr/0008-github-action.md):

- It never fails a job whose tests passed.
- It turns a failed job green only when every report was read, every failure is quarantined, and
  at least one test failed. A coverage failure, for example, stays red.
- Quarantine entries expire.
- If Unflake itself breaks, the job ends as the test step did.

This repository [dogfoods it](.github/workflows/ci.yml): every CI run's summary has an Unflake
section.

## Why

A flaky test passes and fails on the same code. Each one teaches people to click **Re-run** and
stop trusting red builds, until a real regression gets re-run onto `main`. Unflake turns
"is it me?" into a question with an evidence-backed answer.

## Principles

- **Explainable.** Every verdict cites its evidence.
- **Never hide a real failure.** Quarantined tests still run, and quarantine expires.
- **Fail open.** If Unflake is down, your build result is unchanged.
- **Zero-secret setup.** CI authenticates with GitHub OIDC.
- **Privacy by default.** No source code is collected.
- **Useful offline.** The CLI works on local report files with no account.

## Repository layout

| Path                                 | Contents                                                      | Status       |
| ------------------------------------ | ------------------------------------------------------------- | ------------ |
| [`packages/core`](packages/core)     | Pure domain logic: parsers, test identity, digest, quarantine | Built (M1)   |
| [`packages/cli`](packages/cli)       | `unflake analyze` for local report files                      | Built (M1)   |
| [`packages/action`](packages/action) | GitHub Action: job summary, quarantine gate, fails open       | Built (M2)   |
| `apps/api`                           | Cloudflare Workers + Durable Objects backend                  | M3           |
| `apps/web`                           | Dashboard                                                     | M3           |
| [`fixtures/`](fixtures)              | Real test reports with provenance, used as parser inputs      | 3 frameworks |
| [`docs/`](docs)                      | Product, architecture, ADRs, roadmap                          | Ongoing      |

## Development

Requirements: Node 24 (see `.node-version`) and Corepack, which ships with Node.

```bash
corepack enable
pnpm install
pnpm check      # Biome lint/format, strict type checks, tests with coverage
```

Other scripts:

- `pnpm format` auto-fixes lint and formatting.
- `pnpm build` builds the packages.
- `pnpm fixtures:generate` regenerates the report fixtures. The pytest ones need Python 3.10+.

**Windows:** keep the clone in a short path such as `C:\dev\unflake`. Deep paths exceed the
260-character limit inside `node_modules` unless long paths are enabled.

## Documentation

- [Product](docs/PRODUCT.md): problem, users, principles, non-goals
- [Architecture](docs/ARCHITECTURE.md) and [ADRs](docs/adr/README.md)
- [Roadmap](docs/ROADMAP.md)
- [Contributing](CONTRIBUTING.md); for AI coding assistants, [AGENTS.md](AGENTS.md)
- [Security policy](SECURITY.md)

## License

Everything in this repository is currently [MIT](LICENSE)-licensed. The hosted backend
(`apps/api`) is planned to be AGPL-3.0 when it lands. That decision will be recorded in its own
ADR.
