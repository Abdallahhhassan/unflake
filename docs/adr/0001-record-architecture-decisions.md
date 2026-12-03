# 0001. Record architecture decisions

- **Status:** Accepted
- **Date:** 2026-12-03

## Context

Unflake makes choices that are expensive to reverse: where parsing happens, how uploads are
authenticated, how per-repository state is stored. Six months from now, the code will show _what_
was decided but not _why_. Neither a future contributor nor an AI coding assistant can tell a
deliberate trade-off from an accident.

## Decision

We record each significant decision as a short Markdown ADR in `docs/adr/`, numbered in order and
using [`template.md`](template.md). ADRs are reviewed in pull requests like code. An accepted ADR is
never rewritten; a new ADR supersedes it.

## Consequences

- The reasoning behind the design is versioned next to the code it explains.
- Agents and contributors are told (in `AGENTS.md`) to read the ADRs before structural changes, and
  to write one for changes of the kinds listed in the ADR README.
- There is a small writing cost per decision. That's intended: if a decision isn't worth a page, it
  probably doesn't need an ADR.

## Alternatives considered

- **Design docs in a wiki.** They drift away from the code and aren't reviewed with it.
- **Commit messages only.** Hard to find, and there's no place to weigh alternatives.
