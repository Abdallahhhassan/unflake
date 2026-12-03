# Product

## Problem

A flaky test passes and fails on the same code. Each one teaches developers to click **Re-run**
and stop trusting red builds. Eventually a real regression gets re-run until it passes and lands
on `main`.

The costs:

- wasted CI minutes,
- context switches and "is this me?" investigations,
- slower merges,
- a test suite nobody trusts.

AI coding agents make this worse. They open more PRs and trigger more runs, and they can't tell
a flaky failure from their own bug.

## Who it's for

- **Teams of 5–100 engineers on GitHub Actions** whose suites are big enough to flake: hundreds of
  tests or more, including integration and end-to-end tests.
- **Open-source maintainers**, for free. Every PR comment is seen by every contributor.

## Core experience

On a failed pull request run, the developer sees:

```
3 tests failed

[FLAKY]          checkout > applies coupon under load
                 Flaked 9x in the last 200 runs on main (last: 2 days ago). Safe to retry.

[BROKEN ON MAIN] api > webhooks > retries on 503
                 Failing on main since a1b2c3d. Not caused by this PR.

[NEW FAILURE]    tax > rounds half-even for JPY
                 Never failed before. Likely caused by this PR.
```

## Principles

1. **Explainable.** Every verdict cites its evidence. No black-box score.
2. **Never hide a real failure.** Quarantine is opt-in, expires on its own and stays visible.
   Quarantined tests still run; they just don't block the merge.
3. **Fail open.** If Unflake is down, the build result is unchanged.
4. **Zero-secret setup.** CI authenticates with GitHub OIDC.
5. **Privacy by default.** No source code. Failure output is opt-in and truncated.
6. **Useful offline.** The CLI works on local report files with no account.

## Non-goals (for now)

- Running tests, or deciding which tests to run.
- General CI analytics: build times, cost dashboards beyond flakiness.
- CI providers other than GitHub Actions before M6.
- Automatically "fixing" flaky tests.
