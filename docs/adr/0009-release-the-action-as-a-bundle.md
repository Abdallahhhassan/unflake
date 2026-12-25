# 0009. Release the Action as a bundle, on tags rather than on `main`

- **Status:** Proposed
- **Date:** 2026-12-25

## Context

[ADR-0008](0008-github-action.md) left distribution open. For `uses: <owner>/unflake@v0`, the
runner downloads the repository at that ref and runs the file that `action.yml` names. It doesn't
install or build anything, so that file has to contain every dependency.

Two more facts matter:

- The entry point fails open by importing the rest of the Action dynamically inside a `try`
  (ADR-0008). Bundling must not turn that into code that runs before the `try`.
- Whoever can move a release tag can run code in every workflow that uses it.

## Decision

**One file.** `pnpm build` bundles the Action into `dist/index.mjs` with Rolldown. The build fails
if an import can't be resolved or if anything but a Node built-in stays outside the bundle. The
code isn't minified, so people can read what runs in their CI. `THIRD_PARTY_LICENSES.txt`, next to
it, has the license of each bundled package. This repository's CI runs the same bundle.

**Released on tags.** `main` never contains generated code. A release is a commit of its own with
four files (`action.yml`, the bundle, the third-party licenses and `LICENSE`) and no parent. Its
message names the commit it was built from. It gets a permanent tag, `v0.1.0`, and the major tag,
`v0`, moves to it. A version must be higher than every earlier one with the same major, so `v0`
never moves back.

**By hand, from `main`.** Someone starts the "Release Action" workflow with a version. It has two
jobs:

1. `build` installs dependencies, runs every check and builds. Its token can only read.
2. `release` commits, tags and pushes. Its token can write, so it runs nothing but Git and
   `release.mjs`, which has no dependencies.

## Consequences

- Other repositories can use the Action without a checkout or a build, and download about 100 KB.
- Anyone can check a release: check out the commit its message names, run `pnpm build`, and compare
  `packages/action/dist` with the release.
- Workflows that use `@v0` get fixes automatically. A commit SHA is safer, because tags can move;
  the README should show both once there's a release.
- Pull requests, Dependabot's included, never contain or conflict on generated code.
- Tests run the bundle by itself, outside the repository, including with setup code that throws.
- The GitHub Marketplace expects `action.yml` at the root of the repository. That can wait until we
  want a listing (roadmap M5).

## Alternatives considered

- **Commit `dist/` to `main`.** It's common and needs no release job. But every change would carry
  a generated diff that nobody reviews, and Dependabot's pull requests would fail until someone
  rebuilt it.
- **Make the release a child of its source commit.** The history would then show the source, but
  the commit would delete every workflow file, and GitHub restricts what a workflow's token may do
  to those. Naming the commit in the message says the same thing.
- **esbuild or `@vercel/ncc`.** Either would work. Rolldown is already installed, because Vitest
  depends on it through Vite, so using it adds no package to the lockfile.
- **A Docker action.** It starts more slowly and runs only on Linux.
- **Release on every merge.** Users of `@v0` would get every change at once, with nobody deciding
  that it's ready.
