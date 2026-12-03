# Test-report fixtures

Real reports produced by real test frameworks. They are the input data for the parsers in
`packages/core`, so parser behavior is tested against what frameworks actually emit, not what we
assume they emit.

## Layout

```
fixtures/
├─ sources/<framework>-<scenario>/   # sample suite that produces a report (generator input)
└─ reports/<framework>/              # generated reports + provenance.json (never hand-edited)
```

## Rules

1. **Generated, never hand-written.** Run `pnpm fixtures:generate`. Commit the source, the reports
   and `provenance.json` together.
2. **Provenance is automatic.** The generator records the framework version, Node version, exit
   code and timestamp next to each report.
3. **Scrubbed.** The repository path becomes `<repo>` and the hostname becomes `fixture-host`. The
   generator refuses to write a report that still contains this machine's hostname or username.
4. **Reports from users** (e.g. attached to a bug) must be minimized and anonymized first, with
   provenance written by hand in the PR.
5. **Every parser bug gets a fixture** that reproduces it.

## Current fixtures

### `reports/vitest/basic.*` (Vitest 5.1.2)

Generated from [`sources/vitest-basic`](sources/vitest-basic/sample.test.ts). It has eight tests:

- a pass,
- an assertion failure,
- a skip,
- a thrown `TypeError`,
- a **retry flake**: fails on attempt 1, passes on attempt 2,
- a flake that **fails twice** before passing on attempt 3,
- a flake whose one failed attempt has **two soft-assertion failures**, then passes,
- a test that **fails all three** of its attempts.

What the two report formats record, which drives the M1 parser design:

| Behavior                                                    | JUnit (`basic.junit.xml`)                                                                                                                              | JSON (`basic.json`)                                                                                               |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| Retry flake                                                 | **Invisible**: a plain passing `<testcase>`                                                                                                            | **Visible**: `status: "passed"` with a non-empty `failureMessages`                                                |
| Several failures before the end                             | Invisible if the test then passes; a test that never passes gets one `<failure>` per error                                                             | One `failureMessages` entry per error, not per attempt                                                            |
| Thrown error vs. assertion failure                          | Both are `<failure>`, `errors="0"`; only the `type` attribute differs                                                                                  | Both `status: "failed"`                                                                                           |
| Suite path                                                  | Joined into `name`: `checkout > applies a percentage coupon`; ambiguous if a title has `>` next to a space                                             | Structured `ancestorTitles` array                                                                                 |
| File                                                        | `classname`, relative to the Vitest root                                                                                                               | Absolute path in the file result's `name` (scrubbed to `<repo>`)                                                  |
| Failure output                                              | Message plus a short stack                                                                                                                             | Full stack traces including `node_modules` paths                                                                  |
| Errors outside tests (from Vitest's source, no fixture yet) | A failed hook or a file that can't load becomes a `<testcase>` named after the suite or file; unhandled errors go in a `vitest unhandled errors` suite | A failed hook or a file that can't load fails the file; unhandled errors are left out, and `success` ignores them |

**What this means:**

- For Vitest, prefer the JSON reporter. With JUnit only, flakes can be detected from cross-run
  history (M3) but not from retries.
- Failure output is noisy and path-heavy. That's one more reason ADR-0002 keeps it out of digests
  by default.
- `failureMessages` is **not** one entry per failed attempt. Vitest keeps every attempt's
  errors, and one attempt can add several (soft assertions, `AggregateError`). The fixture shows
  it: `settles after two timeouts` (two failed attempts) and `reconciles the ledger` (one failed
  attempt with two soft assertions) both leave two messages. A pass with messages means "failed
  at least once, then passed"; the number of failed attempts isn't recorded.
- `duration` spans all of a test's attempts, including retries and retry delays. The
  [Vitest JSON adapter](../packages/core/src/parsers/vitest-json.ts) keeps it only for tests with
  one known attempt.
- Per Vitest's source (no fixture yet), a test file that fails outside any test, because it fails
  to load or a `beforeAll` hook throws, has `status: "failed"` with no failed test in it. The
  adapter reports it in `failedFiles`.
- The [Vitest JUnit dialect](../packages/core/src/parsers/vitest-junit.ts) splits the suite path
  back out of `name` and resolves `classname` against Vitest's root, so each test gets the same ID
  as from the JSON report (tested on this fixture). It needs Vitest's root when that isn't the
  repository root.
- A run that fails only on an unhandled error looks clean in the JSON report. The Action still
  exits with the test step's own result, but Unflake can't attribute that failure from JSON.
