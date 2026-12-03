# Contributing

Thanks for helping. This file covers the workflow; [`AGENTS.md`](AGENTS.md) has the coding rules,
which apply to humans and AI assistants alike.

## Setup

You need Node 24 (see `.node-version`) and Corepack, which ships with Node.

```bash
corepack enable
pnpm install
pnpm check
```

**Windows:** clone into a short path such as `C:\dev\unflake`. Deeply nested folders exceed
Windows' 260-character path limit inside `node_modules`, unless long paths are enabled.

## Workflow

1. Start from an issue, or open one for anything bigger than a typo.
2. Branch from `main` (e.g. `feat/vitest-json-adapter`).
3. Keep the PR small and single-purpose. Fill in the PR template.
4. `pnpm check` must pass locally and in CI.
5. PRs are squash-merged. The PR title becomes the commit message, so write it as a
   [Conventional Commit](https://www.conventionalcommits.org/):
   `feat(core): ...`, `fix(cli): ...`, `docs(adr): ...`, `test(fixtures): ...`, `chore: ...`.

## Tests

- **Behavior:** example-based, table-driven tests.
- **Invariants:** fast-check properties.
- **Parsers:** real report fixtures. See [`fixtures/README.md`](fixtures/README.md).
- `packages/core` keeps coverage at or above 90%. That's a floor, not a goal; test behavior,
  not lines.

## Architecture decisions

Significant decisions get an ADR. See [`docs/adr/README.md`](docs/adr/README.md).
