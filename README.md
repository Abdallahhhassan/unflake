# Unflake

**Is this red build your fault, or is that test just flaky?**

Unflake reads your CI test reports. On every failed run, it tells you which failures are known
flaky tests and which ones your change caused, and shows the evidence. Teams can quarantine flaky
tests without hiding real failures.

> **Status: pre-alpha.** Milestone M0 (foundations) is complete. Report parsers and the CLI (M1)
> are next. See the [roadmap](docs/ROADMAP.md).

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

| Path                             | Contents                                                        | Status          |
| -------------------------------- | --------------------------------------------------------------- | --------------- |
| [`packages/core`](packages/core) | Pure domain logic: normalized results, outcomes, flake evidence | Model done (M0) |
| `packages/cli`                   | `unflake analyze` for local report files                        | M1              |
| `packages/action`                | GitHub Action                                                   | M2              |
| `apps/api`                       | Cloudflare Workers + Durable Objects backend                    | M3              |
| `apps/web`                       | Dashboard                                                       | M3              |
| [`fixtures/`](fixtures)          | Real test reports with provenance, used as parser inputs        | Started (M0)    |
| [`docs/`](docs)                  | Product, architecture, ADRs, roadmap                            | Ongoing         |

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
- `pnpm fixtures:generate` regenerates the report fixtures.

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
