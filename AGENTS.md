# AGENTS.md

Instructions for AI coding assistants, and for humans, working in this repository.
Claude Code loads this file through `CLAUDE.md`.

## The project in one paragraph

Unflake tells developers whether a failed CI run was caused by their change or by a known flaky
test, and shows the evidence. It's a TypeScript pnpm monorepo. Domain logic is pure and lives in
`packages/core`; I/O lives in apps and adapters. Read
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) and the ADRs in [`docs/adr/`](docs/adr/README.md)
before changing structure.

## Commands

| Task                             | Command                                          |
| -------------------------------- | ------------------------------------------------ |
| Everything CI runs               | `pnpm check`                                     |
| Lint and format check / auto-fix | `pnpm lint` / `pnpm format`                      |
| Type check                       | `pnpm typecheck`                                 |
| Tests (all / one package)        | `pnpm test` / `pnpm --filter @unflake/core test` |
| Regenerate report fixtures       | `pnpm fixtures:generate`                         |

## Rules

1. **A change isn't done until `pnpm check` passes.**
2. **`packages/core` is pure.** No I/O, no Node or DOM APIs, no reading the clock, no randomness.
   Its tsconfig loads no ambient types, so a violation fails to compile. Don't work around that:
   pass the data in.
3. **Every behavior change comes with tests.**
   - Use table-driven example tests for behavior and fast-check properties for invariants.
   - For a bug fix, write the failing test first.
4. **Parsers are tested against real fixtures.** Never hand-edit a file in `fixtures/reports/`;
   regenerate it. Follow [`fixtures/README.md`](fixtures/README.md).
5. **Strict TypeScript.** No `any`, no non-null `!`, no `@ts-ignore` or `@ts-expect-error`
   without a linked issue. If the types fight you, the model is probably wrong.
6. **Switch exhaustively** on unions and end with `assertNever`.
7. **Validate untrusted input at the boundaries;** trust the types inside.
8. **Imports use `.js` extensions** (NodeNext ESM), even for `.ts` sources.
9. **Never commit secrets** (`.dev.vars`, `.env*`, keys). Never log tokens or full test failure
   output.
10. **Write an ADR** for decisions that are hard to reverse: storage, auth, public interfaces, or
    significant dependencies. See [`docs/adr/README.md`](docs/adr/README.md).
11. **Keep changes small and single-purpose.** Use Conventional Commits, e.g.
    `feat(core): detect retry flakes in Vitest JSON`.
12. **Don't add a dependency casually.** Justify it in the PR, and prefer the platform's
    built-ins.

## Definition of done

- `pnpm check` is green.
- New behavior and its edge cases are tested.
- Docs, fixtures README or an ADR are updated when behavior or architecture changed.
- No `TODO` without a linked issue.
