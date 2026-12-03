# 0005. Identify a test by a hash of its normalized identity

- **Status:** Accepted
- **Date:** 2026-12-03

## Context

- Every score and verdict is built from a test's history across runs, so history needs a key: the
  same test must get the same key on every run, machine, operating system and report format.
- Reports describe the same test differently:
  - Windows runners write `src\cart\total.test.ts`; Linux runners write `src/cart/total.test.ts`.
  - XML attribute normalization turns tabs and newlines in a name into spaces, while JSON keeps them.
  - Unicode can arrive composed (`é`) or decomposed (`e` plus a combining accent).
  - Framework names vary in case (`Vitest`, `vitest`).
- The key is stored in every digest ([ADR-0002](0002-parse-reports-on-the-client.md)) and in each
  repository's history ([ADR-0004](0004-durable-object-per-repository.md)). Changing it later
  orphans all stored history, which makes this decision hard to reverse.
- `@unflake/core` may not use platform APIs, so neither `node:crypto` nor Web Crypto is available
  there. Web Crypto's `digest` is also async, which would make every parser async.

## Decision

1. **Normalize** the identity (`framework`, `file`, `suite`, `name`) with these rules (scheme v1):
   - All text is Unicode NFC.
   - `framework`: lowercase; whitespace runs collapsed to one space; trimmed.
   - `file`: `\` becomes `/`; each segment trimmed; empty and `.` segments dropped; a leading `/`
     kept. A file that normalizes to nothing counts as "no file". `..` is not resolved, and case
     is kept, because paths are case-sensitive on Linux.
   - `suite`: each segment has whitespace runs collapsed and is trimmed; empty segments dropped.
   - `name`: whitespace runs collapsed and trimmed. Case and parameters (`test_total[2-3]`) are kept.
2. **Encode** the normalized identity as the JSON array
   `["unflake/test-id/v1", framework, file or null, suite, name]`. JSON keeps segment boundaries, so
   suite `["a > b"]` and suite `["a", "b"]` stay different tests.
3. **Hash** that key's UTF-8 bytes with SHA-256 and keep the first 32 hex characters (128 bits).
   That string is the `TestId`.
4. **Implement SHA-256 in core** (`src/sha256.ts`), tested against the FIPS 180-4 example vectors
   and, by property test, against `node:crypto` for arbitrary strings, including unpaired surrogates.
5. **Pin scheme v1** with golden IDs in the tests. Any change to a rule or to the key layout
   needs a new scheme version (`v2`) and a migration plan, not an updated golden value.

## Consequences

- The same test matches across operating systems, and across JUnit and JSON reports of one
  framework, provided the adapters agree on the suite split and give repository-relative paths.
  Both are now explicit adapter duties; the Vitest JUnit dialect (suite path joined into the name)
  is the first test of this.
- Two tests whose names differ only in whitespace or Unicode form share one ID. This is rare, and
  the alternative would split one real test's history in two.
- Each parameterized case is its own test, because each case can flake on its own. Names with
  volatile parts (memory addresses, timestamps, random seeds) get a new ID every run; scheme v1
  doesn't handle them.
- A renamed or moved test starts a fresh history. Rename tracking is later work.
- With 128 bits, the chance of any collision among a million tests is about 1.5 × 10⁻²⁷. Because
  the hash is cryptographic, a contributor can't craft a test name that collides with another test
  to hide its flakes.
- We maintain about 100 lines of SHA-256 and UTF-8 encoding. They serve identity, not security,
  and a property test compares them with `node:crypto` on every CI run.

## Alternatives considered

- **Use the canonical key itself as the ID.** It's readable, but its length is unbounded (long
  parameterized names), and it would be repeated in every stored row.
- **Web Crypto (`crypto.subtle.digest`).** It's async, and core may not use platform APIs.
- **Let callers pass in a hash function.** Core would stay free of SHA code, but every consumer
  (CLI, Action, server) would have to pass the same function. A mismatch would silently split
  history.
- **A library such as `@noble/hashes`.** It's well reviewed, but it adds a dependency to a package
  we publish, for code we can verify completely against `node:crypto`.
- **A 64-bit non-cryptographic hash (FNV-1a).** It's simpler, but collisions are easy to craft and
  the safety margin is smaller.
