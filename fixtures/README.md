# Test-report fixtures

Real reports produced by real test frameworks. They are the input data for the parsers in
`packages/core`, so parser behavior is tested against what frameworks actually emit, not what we
assume they emit.

## Layout

```
fixtures/
├─ sources/<framework>-<scenario>/   # sample suite that produces a report (generator input)
└─ reports/<framework>/              # generated reports + provenance (never hand-edited)
```

## Rules

1. **Generated, never hand-written.** Run `pnpm fixtures:generate`, or
   `pnpm fixtures:generate playwright` for one framework's fixtures. Commit the source, the
   reports and their provenance together.
2. **Provenance is automatic.** The generator records the framework version, Node version, exit
   code and timestamp (for pytest, also the Python and plugin versions) next to each report: in `provenance.json`, or in
   `<scenario>.provenance.json` where one directory holds several scenarios.
3. **Scrubbed.** The repository path becomes `<repo>` (escaped in XML), the path of the Node binary becomes `node`
   and the hostname becomes `fixture-host`. The generator refuses to write a report that still
   contains this machine's hostname or username.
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

### `reports/playwright/*.json` (Playwright 1.65.2)

`basic.json` is generated from
[`sources/playwright-basic`](sources/playwright-basic/sample.spec.ts). No test opens a browser.
It has ten tests in a `desktop` project:

- a pass, an assertion failure, a skip and a thrown `TypeError`,
- an **expected failure** (`test.fail()`) that fails, so Playwright counts it as passing,
- a **timeout**,
- a **retry flake**: fails on attempt 1, passes on attempt 2,
- a flake that **times out twice** before passing on attempt 3,
- a test that **fails all three** of its attempts,
- a test that also runs in a `mobile` project, twice there (`repeatEach: 2`), and **flakes only
  on mobile**.

`load-error.json` is generated from
[`sources/playwright-load-error`](sources/playwright-load-error/broken.spec.ts), where one test
file throws while Playwright loads it.

What the JSON report records:

| Behavior                         | Playwright JSON                                                                                                                                     |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Retry flake                      | **Visible**: one `results` entry per attempt, each with its own `status`, `retry` and `duration`; the test's `status` is `"flaky"`                  |
| Timeout                          | `status: "timedOut"`. Assertion failures and thrown errors are both `"failed"`                                                                      |
| Expected failure (`test.fail()`) | `expectedStatus: "failed"`: a failed attempt is the expected end, and a pass is unexpected                                                          |
| Projects                         | One `tests` entry per project the spec ran in, with its `projectName`; each `repeatEach` repeat is one more entry for the same project              |
| Suite path                       | Nested `suites`, one per describe block, under one suite per file                                                                                   |
| File                             | Relative to `config.rootDir`, an absolute path (scrubbed to `<repo>`)                                                                               |
| A file that fails to load        | The whole run stops before any test starts: `suites` is empty, and the error is in the top-level `errors`, located in the file by its absolute path |
| Failure output                   | Messages with ANSI color codes even with `FORCE_COLOR=0`, code snippets, stack traces, absolute paths                                               |

**What this means:**

- Unlike Vitest's, Playwright's report needs no reconstruction. The
  [Playwright JSON adapter](../packages/core/src/parsers/playwright-json.ts) keeps every attempt
  with its own duration. An attempt that ended as expected is a pass, so a `test.fail()` test that
  fails passes. A timeout is an error rather than an assertion failure, and interrupted attempts
  don't count, as in Playwright's own verdict. The adapter's outcome matches that verdict on
  every test in the fixture.
- The project leads the suite path (`["mobile", "receipt"]`), so a test that flakes in one browser
  has its own history. The default unnamed project adds nothing, so renaming a project, or naming
  the first one, starts fresh histories.
- Because a file that fails to load leaves no tests at all, the adapter reports it in
  `failedFiles`. An error with no location, or one outside the repository, can't be pinned on a
  file and is left out; the run still fails in CI.

### `reports/pytest/*.junit.xml` (pytest 9.2.0, pytest-rerunfailures 16.7)

pytest has no JSON reporter of its own, so these are its `--junitxml` reports. The versions are
pinned in [`sources/pytest-requirements.txt`](sources/pytest-requirements.txt). The generator
installs them into `node_modules/.cache`, and needs Python 3.10 or later on the `PATH`.

`basic.junit.xml` is generated from
[`sources/pytest-basic`](sources/pytest-basic/tests/test_checkout.py). It covers passes, failures,
skips, expected failures, parameters, classes, `unittest`, subtests, fixtures that raise in setup or
teardown, and four tests with reruns. `load-error.junit.xml` is generated from
[`sources/pytest-load-error`](sources/pytest-load-error/tests/test_broken.py), where one of two test
files raises as pytest imports it.

What the report records:

| Behavior                             | pytest JUnit                                                                                                                       |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| Failed attempt that was rerun        | **Disguised**: one more `<testcase>` for the test, with no `<failure>`, exactly like a pass                                        |
| Last attempt                         | The last `<testcase>` for the test, with its real result                                                                           |
| Test fails, then its teardown raises | Two `<testcase>` elements for one attempt: a `<failure>`, then an `<error>`                                                        |
| Setup or teardown raises             | `<error>`, with a message that starts with `failed on setup` or `failed on teardown`                                               |
| Expected failure (`xfail`)           | `<skipped type="pytest.xfail">`. An unexpected pass is a `<failure>` if `strict`                                                   |
| Failed subtests                      | One `<failure>` each, all in their test's `<testcase>`                                                                             |
| File, module and classes             | Joined with dots in `classname`: `tests.test_checkout.TestPayments`. Only `junit_family=xunit1` adds `file`, relative to `rootdir` |
| A file that fails to import          | A `<testcase>` named after the module, with `<error message="collection failure">`. By default no test runs at all                 |

**What this means:**

- Counting `<testcase>` elements, as a generic JUnit reader does, turns a flaky test into several
  passes. The [pytest adapter](../packages/core/src/parsers/pytest-junit.ts) relies on the fact that
  only a failed attempt is rerun: of several testcases for one test, a clean one that isn't the last
  was a failure.
- Not every setup leaves that trace. We tried these by hand, without a fixture:

  | Setup                                                           | Failed attempts                    |
  | --------------------------------------------------------------- | ---------------------------------- |
  | pytest-rerunfailures 16.7 on pytest 9.2, also with pytest-xdist | Extra testcases, as in the fixture |
  | flaky on pytest 8.4                                             | Extra testcases                    |
  | pytest-rerunfailures 14.0 on pytest 7.4                         | None: a flake looks like one pass  |
  | pytest-retry on pytest 8.4                                      | None                               |

- Running a test twice on purpose, with `--keep-duplicates`, looks like a rerun too, so a test that
  passed twice would be reported as flaky.
- `classname` starts at pytest's `rootdir`. In a repository with several pytest projects, give each
  its own `--junit-prefix`, or two tests with the same module and name share an ID.
- The adapter puts a file that fails to import in `failedFiles`, so it can't be quarantined like a
  test.
